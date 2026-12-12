import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import { PrismaService } from "../common/prisma.service.js";
import { ProvisioningService } from "../entitlements/provisioning.service.js";
import { CORE_MODULE_KEYS } from "../entitlements/entitlement-keys.js";
import { AuditService } from "../audit/audit.service.js";
import { MembershipStatus, Prisma, RoleSlug } from "@prisma/client";

export class CreateCompanyDto {
  name!: string;
  primaryActivity?: string;
  defaultCurrency?: string;
  settings?: Record<string, unknown>;
}

export class UpdateCompanyDto {
  name?: string;
  primaryActivity?: string;
  defaultCurrency?: string;
  settings?: Record<string, unknown>;
}

export interface AddMembershipDto {
  userId: string;
  role: RoleSlug;
  branchId?: string;
  portalAccess?: unknown;
  portalSubRoles?: unknown;
}

const ADMIN_ROLES: RoleSlug[] = [RoleSlug.ADMIN, RoleSlug.SUPER_ADMIN];

const ASSIGNABLE_ROLES: RoleSlug[] = [
  RoleSlug.SUPER_ADMIN,
  RoleSlug.ADMIN,
  RoleSlug.MANAGER,
  RoleSlug.GLOBAL_HR_MANAGER,
  RoleSlug.EMPLOYEE,
  RoleSlug.VIEWER,
];

const MEMBER_USER_SELECT = {
  id: true,
  email: true,
  name: true,
  nameAr: true,
} as const;

const COMPANY_INCLUDE = {
  branches: true,
  departments: true,
  memberships: true,
  subscription: true,
  companyModules: true,
} as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === "P2002";
}

@Injectable()
export class CompaniesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly provisioning: ProvisioningService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  private companyIdFor(name: string, ownerUserId: string): string {
    const slug =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 16)
        .replace(/-+$/g, "") || "company";
    return `${slug}-${ownerUserId.slice(0, 8)}`;
  }

  private async findCompanyInTenant(id: string, companyId: string) {
    const company = await this.prisma.company.findUnique({ where: { id } });
    if (!company || company.deletedAt || company.id !== companyId) {
      throw new NotFoundException("Company not found");
    }
    return company;
  }

  private async assertActiveMember(companyId: string, actorUserId: string) {
    const membership = await this.prisma.companyMembership.findFirst({
      where: { userId: actorUserId, companyId, status: MembershipStatus.ACTIVE },
    });
    if (!membership) {
      throw new ForbiddenException("Actor is not an active member of this company");
    }
    return membership;
  }

  private async assertCompanyAdmin(
    company: { ownerId: string | null },
    companyId: string,
    actorUserId: string,
  ) {
    const membership = await this.assertActiveMember(companyId, actorUserId);
    const isOwner = company.ownerId === actorUserId;
    if (!isOwner && !ADMIN_ROLES.includes(membership.role)) {
      throw new ForbiddenException("Only the company OWNER or an ADMIN can perform this operation");
    }
    return membership;
  }

  private assertSuperAdminGrant(actorMembership: { role: RoleSlug }, isOwner: boolean) {
    if (!isOwner && actorMembership.role !== RoleSlug.SUPER_ADMIN) {
      throw new ForbiddenException("Only the company OWNER or a SUPER_ADMIN can grant the SUPER_ADMIN role");
    }
  }

  private async assertNotRemovingLastAdmin(
    tx: Prisma.TransactionClient,
    companyId: string,
    target: { id: string; userId: string; role: RoleSlug; status: MembershipStatus },
    losingAdminRights: boolean,
  ) {
    if (!losingAdminRights) return;
    if (target.status !== MembershipStatus.ACTIVE) return;
    if (!ADMIN_ROLES.includes(target.role)) return;
    const adminCount = await tx.companyMembership.count({
      where: { companyId, status: MembershipStatus.ACTIVE, role: { in: ADMIN_ROLES } },
    });
    if (adminCount <= 1) {
      throw new BadRequestException("Cannot remove or demote the last administrator of this company");
    }
  }

  async create(data: CreateCompanyDto, ownerUserId: string) {
    const name = typeof data.name === "string" ? data.name.trim() : "";
    if (!name) {
      throw new BadRequestException("Company name is required");
    }
    const defaultCurrency = (data.defaultCurrency ?? "SAR").trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(defaultCurrency)) {
      throw new BadRequestException("defaultCurrency must be a 3-letter currency code");
    }
    if (data.settings !== undefined && !isPlainObject(data.settings)) {
      throw new BadRequestException("settings must be an object");
    }
    const primaryActivity = data.primaryActivity?.trim() || null;

    const existingMembership = await this.prisma.companyMembership.findUnique({
      where: { userId: ownerUserId },
      include: { company: true },
    });
    if (existingMembership) {
      const existingCompany = existingMembership.company;
      const isRetryOfOwnCreation =
        existingCompany &&
        !existingCompany.deletedAt &&
        existingCompany.ownerId === ownerUserId &&
        existingCompany.name === name;
      if (isRetryOfOwnCreation) {
        const company = await this.prisma.company.findUnique({
          where: { id: existingCompany.id },
          include: COMPANY_INCLUDE,
        });
        return company ?? existingCompany;
      }
      throw new ForbiddenException("User already belongs to a company");
    }

    const baseId = this.companyIdFor(name, ownerUserId);

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        let candidateId = baseId;
        const byCandidate =
          typeof tx.company?.findFirst === "function"
            ? await tx.company.findFirst({ where: { id: candidateId } })
            : null;
        if (byCandidate) {
          if (!byCandidate.deletedAt && byCandidate.ownerId === ownerUserId) {
            return { company: byCandidate, created: false };
          }
          candidateId = `${baseId}-2`;
          const bySecond =
            typeof tx.company?.findFirst === "function"
              ? await tx.company.findFirst({ where: { id: candidateId } })
              : null;
          if (bySecond && !bySecond.deletedAt && bySecond.ownerId === ownerUserId) {
            return { company: bySecond, created: false };
          }
          if (bySecond) {
            candidateId = `${baseId}-3`;
          }
        }

        const company = await tx.company.create({
          data: {
            id: candidateId,
            name,
            primaryActivity,
            defaultCurrency,
            settings: (data.settings ?? {}) as Prisma.InputJsonValue,
            ownerId: ownerUserId,
            status: "ACTIVE",
          },
          include: { branches: true, departments: true, subscription: true, companyModules: true },
        });

        await tx.companyMembership.create({
          data: {
            userId: ownerUserId,
            companyId: company.id,
            role: "ADMIN",
            joinedAt: new Date(),
            status: "ACTIVE",
          },
        });

        await this.provisioning?.provisionCompany(tx as any, company.id);

        if (
          typeof tx.moduleCatalog?.findMany === "function" &&
          typeof tx.companyModule?.upsert === "function"
        ) {
          const catalog = await tx.moduleCatalog.findMany({
            where: { key: { in: [...CORE_MODULE_KEYS] }, isActive: true },
            select: { key: true },
          });
          for (const module of catalog) {
            await tx.companyModule.upsert({
              where: { companyId_moduleKey: { companyId: company.id, moduleKey: module.key } },
              create: { companyId: company.id, moduleKey: module.key, isEnabled: true },
              update: {},
            });
          }
        }

        return { company, created: true };
      });

      if (result.created) {
        await this.audit?.record(result.company.id, ownerUserId, {
          action: "COMPANY_CREATED",
          resourceType: "Company",
          resourceId: result.company.id,
          after: {
            id: result.company.id,
            name: result.company.name,
            ownerId: ownerUserId,
            status: "ACTIVE",
            defaultCurrency,
          },
        });
      }

      return result.company;
    } catch (error) {
      if (isUniqueViolation(error)) {
        const raced = await this.prisma.company.findFirst({
          where: { id: baseId, ownerId: ownerUserId, deletedAt: null },
        });
        if (raced) {
          const company = await this.prisma.company.findUnique({
            where: { id: raced.id },
            include: COMPANY_INCLUDE,
          });
          return company ?? raced;
        }
        throw new ConflictException("Company already exists");
      }
      throw error;
    }
  }

  async findAll(companyId: string) {
    return this.prisma.company.findMany({
      where: { id: companyId, deletedAt: null },
      include: { _count: { select: { branches: true, departments: true, memberships: true } } },
    });
  }

  async findOne(id: string, companyId: string, actorUserId?: string) {
    const company = await this.prisma.company.findUnique({
      where: { id },
      include: COMPANY_INCLUDE,
    });
    if (!company || company.deletedAt || company.id !== companyId) {
      throw new NotFoundException("Company not found");
    }
    if (actorUserId) {
      await this.assertActiveMember(companyId, actorUserId);
    }
    return company;
  }

  async update(id: string, data: UpdateCompanyDto, companyId: string, actorUserId?: string) {
    const company = await this.findCompanyInTenant(id, companyId);
    if (actorUserId) {
      await this.assertCompanyAdmin(company, companyId, actorUserId);
    }
    if (data.name !== undefined && !data.name.trim()) {
      throw new BadRequestException("Company name cannot be empty");
    }
    if (data.settings !== undefined && !isPlainObject(data.settings)) {
      throw new BadRequestException("settings must be an object");
    }
    const defaultCurrency =
      data.defaultCurrency !== undefined ? data.defaultCurrency.trim().toUpperCase() : undefined;
    if (defaultCurrency !== undefined && !/^[A-Z]{3}$/.test(defaultCurrency)) {
      throw new BadRequestException("defaultCurrency must be a 3-letter currency code");
    }

    const updated = await this.prisma.company.update({
      where: { id },
      data: {
        ...(data.name !== undefined && { name: data.name.trim() }),
        ...(data.primaryActivity !== undefined && { primaryActivity: data.primaryActivity.trim() || null }),
        ...(defaultCurrency !== undefined && { defaultCurrency }),
        ...(data.settings !== undefined && { settings: data.settings as Prisma.InputJsonValue }),
      },
    });

    if (actorUserId) {
      await this.audit?.record(companyId, actorUserId, {
        action: "COMPANY_UPDATED",
        resourceType: "Company",
        resourceId: id,
        before: {
          name: company.name,
          primaryActivity: company.primaryActivity,
          defaultCurrency: company.defaultCurrency,
        },
        after: {
          name: updated.name,
          primaryActivity: updated.primaryActivity,
          defaultCurrency: updated.defaultCurrency,
        },
      });
    }
    return updated;
  }

  async remove(id: string, companyId: string, actorUserId?: string) {
    const company = await this.findCompanyInTenant(id, companyId);
    if (actorUserId) {
      await this.assertCompanyAdmin(company, companyId, actorUserId);
    }

    const updated = await this.prisma.company.update({
      where: { id },
      data: { deletedAt: new Date(), status: "ARCHIVED" },
    });

    if (actorUserId) {
      await this.audit?.record(companyId, actorUserId, {
        action: "COMPANY_DELETED",
        resourceType: "Company",
        resourceId: id,
        before: { status: company.status },
        after: { status: "ARCHIVED", deletedAt: updated.deletedAt },
      });
    }
    return updated;
  }

  async updateStatus(id: string, status: string, companyId: string, actorUserId?: string) {
    if (status !== "ACTIVE" && status !== "SUSPENDED") {
      throw new BadRequestException("Status must be ACTIVE or SUSPENDED");
    }
    const company = await this.findCompanyInTenant(id, companyId);
    if (actorUserId) {
      await this.assertCompanyAdmin(company, companyId, actorUserId);
    }

    const updated = await this.prisma.company.update({
      where: { id },
      data: { status: status as "ACTIVE" | "SUSPENDED" },
    });

    if (actorUserId) {
      await this.audit?.record(companyId, actorUserId, {
        action: "COMPANY_STATUS_UPDATED",
        resourceType: "Company",
        resourceId: id,
        before: { status: company.status },
        after: { status: updated.status },
      });
    }
    return updated;
  }

  async archive(id: string, companyId: string, actorUserId?: string) {
    const company = await this.findCompanyInTenant(id, companyId);
    if (actorUserId) {
      await this.assertCompanyAdmin(company, companyId, actorUserId);
    }

    const updated = await this.prisma.company.update({
      where: { id },
      data: { deletedAt: new Date(), status: "ARCHIVED" },
    });

    if (actorUserId) {
      await this.audit?.record(companyId, actorUserId, {
        action: "COMPANY_ARCHIVED",
        resourceType: "Company",
        resourceId: id,
        before: { status: company.status },
        after: { status: "ARCHIVED", deletedAt: updated.deletedAt },
      });
    }
    return updated;
  }

  async getSettings(id: string, companyId: string, actorUserId?: string) {
    const company = await this.findCompanyInTenant(id, companyId);
    if (actorUserId) {
      await this.assertActiveMember(companyId, actorUserId);
    }
    return isPlainObject(company.settings) ? company.settings : {};
  }

  async updateSettings(
    id: string,
    settings: Record<string, unknown>,
    companyId: string,
    actorUserId?: string,
  ) {
    if (!isPlainObject(settings)) {
      throw new BadRequestException("settings must be an object");
    }
    const company = await this.findCompanyInTenant(id, companyId);
    if (actorUserId) {
      await this.assertCompanyAdmin(company, companyId, actorUserId);
    }

    const current = isPlainObject(company.settings) ? company.settings : {};
    const merged = { ...current, ...settings };
    await this.prisma.company.update({
      where: { id },
      data: { settings: merged as Prisma.InputJsonValue },
    });

    if (actorUserId) {
      await this.audit?.record(companyId, actorUserId, {
        action: "COMPANY_SETTINGS_UPDATED",
        resourceType: "Company",
        resourceId: id,
        before: { settings: current },
        after: { settings: merged },
      });
    }
    return merged;
  }

  async getMemberships(companyId: string, actorUserId?: string) {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId, deletedAt: null },
      select: { id: true },
    });
    if (!company) {
      throw new NotFoundException("Company not found");
    }
    if (actorUserId) {
      await this.assertActiveMember(companyId, actorUserId);
    }

    return this.prisma.companyMembership.findMany({
      where: { companyId, status: "ACTIVE" },
      include: { user: { select: MEMBER_USER_SELECT } },
    });
  }

  async getMembership(companyId: string, actorCompanyId: string, actorUserId: string, userId: string) {
    if (companyId !== actorCompanyId) {
      throw new ForbiddenException("Cannot access memberships of another company");
    }
    await this.assertActiveMember(companyId, actorUserId);
    const membership = await this.prisma.companyMembership.findFirst({
      where: { companyId, userId },
      include: { user: { select: MEMBER_USER_SELECT } },
    });
    if (!membership) {
      throw new NotFoundException("Member not found in this company");
    }
    return membership;
  }

  async addMembership(
    companyId: string,
    actorCompanyId: string,
    actorUserId: string,
    data: AddMembershipDto,
  ) {
    if (companyId !== actorCompanyId) {
      throw new ForbiddenException("Cannot manage memberships of another company");
    }
    if (!ASSIGNABLE_ROLES.includes(data.role)) {
      throw new BadRequestException(`Invalid role: ${data.role}`);
    }
    const company = await this.findCompanyInTenant(companyId, actorCompanyId);
    const actorMembership = await this.assertCompanyAdmin(company, companyId, actorUserId);
    if (data.role === RoleSlug.SUPER_ADMIN) {
      this.assertSuperAdminGrant(actorMembership, company.ownerId === actorUserId);
    }

    const targetUserId = data.userId?.trim();
    if (!targetUserId) {
      throw new BadRequestException("userId is required");
    }
    const branchId = data.branchId?.trim() || null;
    if (branchId) {
      const branch = await this.prisma.branch.findFirst({
        where: { id: branchId, companyId, deletedAt: null },
      });
      if (!branch) {
        throw new BadRequestException("Branch not found in this company");
      }
    }

    const targetUser = await this.prisma.user.findUnique({ where: { id: targetUserId } });
    if (!targetUser || targetUser.deletedAt) {
      throw new NotFoundException("User not found");
    }

    const existing = await this.prisma.companyMembership.findUnique({
      where: { userId: targetUserId },
    });
    if (existing && existing.companyId !== companyId) {
      throw new ConflictException("User already belongs to another company");
    }
    if (existing && existing.status === MembershipStatus.ACTIVE) {
      throw new ConflictException("User is already an active member of this company");
    }

    if (existing) {
      const reactivated = await this.prisma.companyMembership.update({
        where: { id: existing.id },
        data: {
          role: data.role,
          status: MembershipStatus.ACTIVE,
          branchId: branchId ?? existing.branchId,
          invitedByUserId: actorUserId,
          joinedAt: new Date(),
          ...(data.portalAccess !== undefined && { portalAccess: data.portalAccess as any }),
          ...(data.portalSubRoles !== undefined && { portalSubRoles: data.portalSubRoles as any }),
        },
        include: { user: { select: MEMBER_USER_SELECT } },
      });
      await this.audit?.record(companyId, actorUserId, {
        action: "MEMBERSHIP_REACTIVATED",
        resourceType: "CompanyMembership",
        resourceId: reactivated.id,
        before: { userId: targetUserId, role: existing.role, status: existing.status },
        after: { userId: targetUserId, role: reactivated.role, status: reactivated.status },
      });
      return reactivated;
    }

    const created = await this.prisma.companyMembership.create({
      data: {
        userId: targetUserId,
        companyId,
        role: data.role,
        status: MembershipStatus.ACTIVE,
        branchId,
        portalAccess: (data.portalAccess ?? undefined) as any,
        portalSubRoles: (data.portalSubRoles ?? undefined) as any,
        invitedByUserId: actorUserId,
        joinedAt: new Date(),
      },
      include: { user: { select: MEMBER_USER_SELECT } },
    });
    await this.audit?.record(companyId, actorUserId, {
      action: "MEMBERSHIP_ADDED",
      resourceType: "CompanyMembership",
      resourceId: created.id,
      after: { userId: targetUserId, role: created.role, status: created.status },
    });
    return created;
  }

  async updateMembershipRole(
    companyId: string,
    actorCompanyId: string,
    actorUserId: string,
    userId: string,
    role: RoleSlug,
  ) {
    if (companyId !== actorCompanyId) {
      throw new ForbiddenException("Cannot manage memberships of another company");
    }
    if (!ASSIGNABLE_ROLES.includes(role)) {
      throw new BadRequestException(`Invalid role: ${role}`);
    }
    const company = await this.findCompanyInTenant(companyId, actorCompanyId);
    const actorMembership = await this.assertCompanyAdmin(company, companyId, actorUserId);
    if (role === RoleSlug.SUPER_ADMIN) {
      this.assertSuperAdminGrant(actorMembership, company.ownerId === actorUserId);
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const membership = await tx.companyMembership.findFirst({
        where: { companyId, userId },
      });
      if (!membership || membership.status === MembershipStatus.REMOVED) {
        throw new NotFoundException("Member not found in this company");
      }
      if (company.ownerId === userId && role !== RoleSlug.ADMIN) {
        throw new BadRequestException("Transfer company ownership before changing the owner's role");
      }
      await this.assertNotRemovingLastAdmin(
        tx,
        companyId,
        membership,
        !ADMIN_ROLES.includes(role),
      );
      if (membership.role === role) {
        return { membership, changed: false as const };
      }
      const updated = await tx.companyMembership.update({
        where: { id: membership.id },
        data: { role },
        include: { user: { select: MEMBER_USER_SELECT } },
      });
      return { membership: updated, changed: true as const, beforeRole: membership.role };
    });

    if (result.changed) {
      await this.audit?.record(companyId, actorUserId, {
        action: "MEMBERSHIP_ROLE_UPDATED",
        resourceType: "CompanyMembership",
        resourceId: userId,
        before: { role: result.beforeRole },
        after: { role },
      });
    }
    return result.membership;
  }

  async updateMembershipStatus(
    companyId: string,
    actorCompanyId: string,
    actorUserId: string,
    userId: string,
    status: MembershipStatus,
  ) {
    if (companyId !== actorCompanyId) {
      throw new ForbiddenException("Cannot manage memberships of another company");
    }
    if (
      status !== MembershipStatus.ACTIVE &&
      status !== MembershipStatus.SUSPENDED &&
      status !== MembershipStatus.REMOVED
    ) {
      throw new BadRequestException(`Invalid status: ${status}`);
    }
    if (userId === actorUserId && status !== MembershipStatus.ACTIVE) {
      throw new BadRequestException("You cannot suspend or remove your own membership");
    }
    const company = await this.findCompanyInTenant(companyId, actorCompanyId);
    await this.assertCompanyAdmin(company, companyId, actorUserId);

    const updated = await this.prisma.$transaction(async (tx) => {
      const membership = await tx.companyMembership.findFirst({
        where: { companyId, userId },
      });
      if (!membership) {
        throw new NotFoundException("Member not found in this company");
      }
      if (status !== MembershipStatus.ACTIVE) {
        if (company.ownerId === userId) {
          throw new BadRequestException("Transfer company ownership before removing the owner");
        }
        await this.assertNotRemovingLastAdmin(tx, companyId, membership, true);
      }
      return tx.companyMembership.update({
        where: { id: membership.id },
        data: { status },
        include: { user: { select: MEMBER_USER_SELECT } },
      });
    });

    await this.audit?.record(companyId, actorUserId, {
      action: "MEMBERSHIP_STATUS_UPDATED",
      resourceType: "CompanyMembership",
      resourceId: userId,
      after: { status },
    });
    return updated;
  }

  async removeMembership(
    companyId: string,
    actorCompanyId: string,
    actorUserId: string,
    userId: string,
  ) {
    if (companyId !== actorCompanyId) {
      throw new ForbiddenException("Cannot manage memberships of another company");
    }
    if (userId === actorUserId) {
      throw new BadRequestException("You cannot remove your own membership");
    }
    const company = await this.findCompanyInTenant(companyId, actorCompanyId);
    await this.assertCompanyAdmin(company, companyId, actorUserId);

    const updated = await this.prisma.$transaction(async (tx) => {
      const membership = await tx.companyMembership.findFirst({
        where: { companyId, userId },
      });
      if (!membership || membership.status === MembershipStatus.REMOVED) {
        throw new NotFoundException("Member not found in this company");
      }
      if (company.ownerId === userId) {
        throw new BadRequestException("Transfer company ownership before removing the owner");
      }
      await this.assertNotRemovingLastAdmin(tx, companyId, membership, true);
      return tx.companyMembership.update({
        where: { id: membership.id },
        data: { status: MembershipStatus.REMOVED },
        include: { user: { select: MEMBER_USER_SELECT } },
      });
    });

    await this.audit?.record(companyId, actorUserId, {
      action: "MEMBERSHIP_REMOVED",
      resourceType: "CompanyMembership",
      resourceId: userId,
      after: { status: MembershipStatus.REMOVED },
    });
    return updated;
  }

  async transferOwnership(
    companyId: string,
    actorCompanyId: string,
    actorUserId: string,
    newOwnerUserId: string,
  ) {
    if (companyId !== actorCompanyId) {
      throw new ForbiddenException("Cannot manage another company");
    }
    const targetUserId = newOwnerUserId?.trim();
    if (!targetUserId) {
      throw new BadRequestException("newOwnerUserId is required");
    }
    if (targetUserId === actorUserId) {
      throw new BadRequestException("You already own this company");
    }
    const company = await this.findCompanyInTenant(companyId, actorCompanyId);
    const actorMembership = await this.assertActiveMember(companyId, actorUserId);
    const actorIsOwner = company.ownerId === actorUserId;
    const canTransfer =
      actorIsOwner || (!company.ownerId && ADMIN_ROLES.includes(actorMembership.role));
    if (!canTransfer) {
      throw new ForbiddenException("Only the company owner can transfer ownership");
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const current = await tx.company.findUnique({ where: { id: companyId } });
      if (!current || current.deletedAt) {
        throw new NotFoundException("Company not found");
      }
      if (current.ownerId && current.ownerId !== actorUserId) {
        throw new ForbiddenException("Only the company owner can transfer ownership");
      }
      const target = await tx.companyMembership.findFirst({
        where: { companyId, userId: targetUserId, status: MembershipStatus.ACTIVE },
      });
      if (!target) {
        throw new BadRequestException("New owner must be an active member of this company");
      }
      await tx.company.update({
        where: { id: companyId },
        data: { ownerId: targetUserId },
      });
      const membership = await tx.companyMembership.update({
        where: { id: target.id },
        data: { role: RoleSlug.ADMIN },
        include: { user: { select: MEMBER_USER_SELECT } },
      });
      return { previousOwnerId: current.ownerId, membership };
    });

    await this.audit?.record(companyId, actorUserId, {
      action: "COMPANY_OWNERSHIP_TRANSFERRED",
      resourceType: "Company",
      resourceId: companyId,
      before: { ownerId: result.previousOwnerId },
      after: { ownerId: targetUserId },
    });

    return {
      companyId,
      ownerId: targetUserId,
      previousOwnerId: result.previousOwnerId,
      membership: result.membership,
    };
  }
}
