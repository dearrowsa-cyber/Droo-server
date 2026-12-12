import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import { PrismaService } from "../common/prisma.service.js";
import { AuditService } from "../audit/audit.service.js";
import { MembershipStatus } from "@prisma/client";

export class CreateBranchDto {
  companyId!: string;
  name!: string;
}

export class UpdateBranchDto {
  name?: string;
}

const MEMBER_USER_SELECT = {
  id: true,
  email: true,
  name: true,
  nameAr: true,
} as const;

function slugForBranch(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "branch"
  );
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === "P2002";
}

@Injectable()
export class BranchesService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  private async findActiveBranch(id: string, companyId: string) {
    const branch = await this.prisma.branch.findFirst({
      where: { id, companyId },
    });
    if (!branch || branch.deletedAt) {
      throw new NotFoundException("Branch not found");
    }
    return branch;
  }

  async create(data: CreateBranchDto, requestingUserCompanyId: string, actorUserId?: string) {
    if (data.companyId !== requestingUserCompanyId) {
      throw new ForbiddenException("Cannot create a branch in a company you are not a member of");
    }

    const name = typeof data.name === "string" ? data.name.trim() : "";
    if (!name) {
      throw new BadRequestException("Branch name is required");
    }

    const company = await this.prisma.company.findUnique({
      where: { id: data.companyId, deletedAt: null },
    });
    if (!company) {
      throw new NotFoundException("Company not found");
    }

    const existing = await this.prisma.branch.findFirst({
      where: { companyId: data.companyId, name },
    });
    if (existing && !existing.deletedAt) {
      throw new BadRequestException("Branch with this name already exists in the company");
    }

    if (!existing) {
      const branchCount =
        (await this.prisma.branch.count?.({ where: { companyId: data.companyId, deletedAt: null } })) ?? 0;
      const sub = await this.prisma.subscription?.findUnique?.({
        where: { companyId: data.companyId },
        include: { plan: true },
      });
      const maxBranches = (sub?.plan as { maxBranches?: number } | undefined)?.maxBranches;
      if (sub && typeof maxBranches === "number" && branchCount >= maxBranches) {
        throw new BadRequestException("Branch quota exceeded");
      }
    }

    if (existing?.deletedAt) {
      const revived = await this.prisma.branch.update({
        where: { id: existing.id },
        data: { deletedAt: null },
      });
      if (actorUserId) {
        await this.audit?.record(data.companyId, actorUserId, {
          action: "BRANCH_CREATED",
          resourceType: "Branch",
          resourceId: revived.id,
          after: { id: revived.id, companyId: data.companyId, name: revived.name, reactivated: true },
        });
      }
      return revived;
    }

    const baseId = `${data.companyId}-${slugForBranch(name)}`;
    let candidateId = baseId;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const branch = await this.prisma.branch.create({
          data: {
            id: candidateId,
            companyId: data.companyId,
            name,
          },
        });
        if (actorUserId) {
          await this.audit?.record(data.companyId, actorUserId, {
            action: "BRANCH_CREATED",
            resourceType: "Branch",
            resourceId: branch.id,
            after: { id: branch.id, companyId: data.companyId, name: branch.name },
          });
        }
        return branch;
      } catch (error) {
        if (isUniqueViolation(error) && attempt < 2) {
          candidateId = `${baseId}-${randomUUID().slice(0, 8)}`;
          continue;
        }
        if (isUniqueViolation(error)) {
          throw new ConflictException("Branch with this name already exists in the company");
        }
        throw error;
      }
    }
    throw new ConflictException("Branch with this name already exists in the company");
  }

  async findAll(companyId: string) {
    return this.prisma.branch.findMany({
      where: { companyId, deletedAt: null },
    });
  }

  async findOne(id: string, companyId: string) {
    const branch = await this.prisma.branch.findFirst({
      where: { id, companyId },
    });
    if (!branch || branch.deletedAt) {
      throw new NotFoundException("Branch not found");
    }
    return branch;
  }

  async update(id: string, data: UpdateBranchDto, companyId: string, actorUserId?: string) {
    const branch = await this.prisma.branch.findFirst({
      where: { id, companyId },
    });
    if (!branch || branch.deletedAt) {
      throw new NotFoundException("Branch not found");
    }

    let name: string | undefined;
    if (data.name !== undefined) {
      name = data.name.trim();
      if (!name) {
        throw new BadRequestException("Branch name cannot be empty");
      }
      if (name !== branch.name) {
        const duplicate = await this.prisma.branch.findFirst({
          where: { companyId, name, NOT: { id: branch.id } },
        });
        if (duplicate) {
          throw new BadRequestException("Branch with this name already exists in the company");
        }
      }
    }

    let updated;
    try {
      updated = await this.prisma.branch.update({
        where: { id },
        data: { ...(name !== undefined && { name }) },
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException("Branch with this name already exists in the company");
      }
      throw error;
    }

    if (actorUserId) {
      await this.audit?.record(companyId, actorUserId, {
        action: "BRANCH_UPDATED",
        resourceType: "Branch",
        resourceId: id,
        before: { name: branch.name },
        after: { name: updated.name },
      });
    }
    return updated;
  }

  private async softDeleteBranch(id: string, companyId: string, actorUserId: string | undefined, action: string) {
    const branch = await this.prisma.branch.findFirst({
      where: { id, companyId },
    });
    if (!branch || branch.deletedAt) {
      throw new NotFoundException("Branch not found");
    }

    const updated = await this.prisma.branch.update({
      where: { id },
      data: { deletedAt: new Date() },
    });

    if (actorUserId) {
      await this.audit?.record(companyId, actorUserId, {
        action,
        resourceType: "Branch",
        resourceId: id,
        before: { name: branch.name },
        after: { name: updated.name, deletedAt: updated.deletedAt },
      });
    }
    return updated;
  }

  async remove(id: string, companyId: string, actorUserId?: string) {
    return this.softDeleteBranch(id, companyId, actorUserId, "BRANCH_DELETED");
  }

  async archive(id: string, companyId: string, actorUserId?: string) {
    return this.softDeleteBranch(id, companyId, actorUserId, "BRANCH_ARCHIVED");
  }

  async reactivate(id: string, companyId: string, actorUserId?: string) {
    const branch = await this.prisma.branch.findFirst({
      where: { id, companyId },
    });
    if (!branch) {
      throw new NotFoundException("Branch not found");
    }
    if (!branch.deletedAt) {
      return branch;
    }

    const updated = await this.prisma.branch.update({
      where: { id },
      data: { deletedAt: null },
    });

    if (actorUserId) {
      await this.audit?.record(companyId, actorUserId, {
        action: "BRANCH_REACTIVATED",
        resourceType: "Branch",
        resourceId: id,
        before: { name: branch.name, deletedAt: branch.deletedAt },
        after: { name: updated.name, deletedAt: null },
      });
    }
    return updated;
  }

  async listMembers(branchId: string, companyId: string) {
    await this.findActiveBranch(branchId, companyId);
    return this.prisma.companyMembership.findMany({
      where: { companyId, branchId, status: MembershipStatus.ACTIVE },
      include: { user: { select: MEMBER_USER_SELECT } },
      orderBy: { joinedAt: "asc" },
    });
  }

  async assignMember(branchId: string, userId: string, companyId: string, actorUserId?: string) {
    await this.findActiveBranch(branchId, companyId);
    const membership = await this.prisma.companyMembership.findFirst({
      where: { companyId, userId, status: MembershipStatus.ACTIVE },
    });
    if (!membership) {
      throw new NotFoundException("User is not an active member of this company");
    }

    const updated = await this.prisma.companyMembership.update({
      where: { id: membership.id },
      data: { branchId },
      include: { user: { select: MEMBER_USER_SELECT } },
    });

    if (actorUserId) {
      await this.audit?.record(companyId, actorUserId, {
        action: "BRANCH_MEMBER_ASSIGNED",
        resourceType: "Branch",
        resourceId: branchId,
        before: { userId, branchId: membership.branchId },
        after: { userId, branchId },
      });
    }
    return updated;
  }

  async unassignMember(branchId: string, userId: string, companyId: string, actorUserId?: string) {
    await this.findActiveBranch(branchId, companyId);
    const membership = await this.prisma.companyMembership.findFirst({
      where: { companyId, userId },
    });
    if (!membership || membership.branchId !== branchId) {
      throw new NotFoundException("User is not assigned to this branch");
    }

    const updated = await this.prisma.companyMembership.update({
      where: { id: membership.id },
      data: { branchId: null },
      include: { user: { select: MEMBER_USER_SELECT } },
    });

    if (actorUserId) {
      await this.audit?.record(companyId, actorUserId, {
        action: "BRANCH_MEMBER_UNASSIGNED",
        resourceType: "Branch",
        resourceId: branchId,
        before: { userId, branchId },
        after: { userId, branchId: null },
      });
    }
    return updated;
  }
}
