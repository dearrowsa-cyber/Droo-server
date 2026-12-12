import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import * as bcrypt from "bcryptjs";
import { PrismaService } from "../common/prisma.service.js";
import { AuditService } from "../audit/audit.service.js";
import { RoleSlug, MembershipStatus } from "@prisma/client";

const ASSIGNABLE_ROLES: RoleSlug[] = [
  RoleSlug.SUPER_ADMIN,
  RoleSlug.ADMIN,
  RoleSlug.MANAGER,
  RoleSlug.GLOBAL_HR_MANAGER,
  RoleSlug.EMPLOYEE,
  RoleSlug.VIEWER,
];
const VALID_STATUSES: MembershipStatus[] = [MembershipStatus.ACTIVE, MembershipStatus.SUSPENDED, MembershipStatus.REMOVED];

const USER_SELECT = {
  id: true,
  email: true,
  name: true,
  nameAr: true,
  avatar: true,
  locale: true,
  country: true,
  onboardingStatus: true,
  isPlatformAdmin: true,
  createdAt: true,
  updatedAt: true,
} as const;

const OWN_PROFILE_SELECT = {
  id: true,
  email: true,
  name: true,
  nameAr: true,
  avatar: true,
  locale: true,
  country: true,
  onboardingStatus: true,
  isPlatformAdmin: true,
  platformRole: true,
  deletedAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

function mapMember(m: any) {
  return {
    id: m.user.id,
    userId: m.user.id,
    membershipId: m.id,
    email: m.user.email,
    name: m.user.name,
    nameAr: m.user.nameAr ?? "",
    avatarUrl: m.user.avatar ?? "",
    avatar: m.user.avatar ?? "",
    locale: m.user.locale ?? "en",
    country: m.user.country ?? null,
    onboardingStatus: m.user.onboardingStatus ?? null,
    isPlatformAdmin: m.user.isPlatformAdmin ?? false,
    role: m.role,
    status: m.status,
    branchId: m.branchId ?? null,
    workLocationId: m.workLocationId ?? null,
    portalAccess: m.portalAccess ?? null,
    portalSubRoles: m.portalSubRoles ?? null,
    customPermissions: m.customPermissions ?? [],
    invitedByUserId: m.invitedByUserId ?? null,
    joinedAt: m.joinedAt ? m.joinedAt.toISOString() : null,
    createdAt: m.user.createdAt ? m.user.createdAt.toISOString() : null,
    updatedAt: m.user.updatedAt ? m.user.updatedAt.toISOString() : null,
  };
}

function mapMembership(m: any) {
  return {
    id: m.id,
    membershipId: m.id,
    userId: m.userId,
    companyId: m.companyId,
    companyName: m.company?.name ?? null,
    role: m.role,
    status: m.status,
    branchId: m.branchId ?? null,
    workLocationId: m.workLocationId ?? null,
    portalAccess: m.portalAccess ?? null,
    portalSubRoles: m.portalSubRoles ?? null,
    customPermissions: m.customPermissions ?? [],
    invitedByUserId: m.invitedByUserId ?? null,
    joinedAt: m.joinedAt ? m.joinedAt.toISOString() : null,
    createdAt: m.createdAt ? m.createdAt.toISOString() : null,
    updatedAt: m.updatedAt ? m.updatedAt.toISOString() : null,
    user: m.user
      ? {
          id: m.user.id,
          email: m.user.email,
          name: m.user.name,
          nameAr: m.user.nameAr ?? "",
          avatar: m.user.avatar ?? "",
          locale: m.user.locale ?? "en",
          country: m.user.country ?? null,
          onboardingStatus: m.user.onboardingStatus ?? null,
          isPlatformAdmin: m.user.isPlatformAdmin ?? false,
          createdAt: m.user.createdAt ? m.user.createdAt.toISOString() : null,
        }
      : undefined,
  };
}

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  /** List members of the caller's company with their role + status.
   * Defaults to ACTIVE members only (existing contract); pass a status to
   * list SUSPENDED or REMOVED memberships for company administration. */
  async listCompanyUsers(companyId: string, status?: string) {
    let statusFilter: MembershipStatus = MembershipStatus.ACTIVE;
    if (status !== undefined && status !== "") {
      if (!VALID_STATUSES.includes(status as MembershipStatus)) {
        throw new BadRequestException(`Invalid status: ${status}`);
      }
      statusFilter = status as MembershipStatus;
    }
    const members = await this.prisma.companyMembership.findMany({
      where: { companyId, status: statusFilter, user: { deletedAt: null } },
      include: { user: { select: USER_SELECT } },
      orderBy: { createdAt: "asc" },
    });
    return members.map(mapMember);
  }

  async getCompanyUser(companyId: string, userId: string) {
    const member = await this.prisma.companyMembership.findFirst({
      where: { companyId, userId, status: MembershipStatus.ACTIVE, user: { deletedAt: null } },
      include: { user: { select: USER_SELECT } },
    });
    if (!member) throw new NotFoundException("User not found in this company");
    return mapMember(member);
  }

  /** Memberships of one user inside the caller's company (any status). */
  async listCompanyMemberships(companyId: string, userId: string) {
    const member = await this.prisma.companyMembership.findFirst({
      where: { companyId, userId },
      include: {
        user: { select: USER_SELECT },
        company: { select: { id: true, name: true } },
      },
    });
    if (!member) throw new NotFoundException("User not found in this company");
    return [mapMembership(member)];
  }

  /** The authenticated user's own memberships (at most one today: userId is unique). */
  async listOwnMemberships(userId: string) {
    const members = await this.prisma.companyMembership.findMany({
      where: { userId },
      include: { company: { select: { id: true, name: true } } },
      orderBy: { createdAt: "asc" },
    });
    return members.map(mapMembership);
  }

  /** Safe own-profile retrieval (never selects passwordHash/secrets). */
  async getOwnProfile(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: OWN_PROFILE_SELECT,
    });
    if (!user || user.deletedAt) throw new NotFoundException("User not found");
    const membership = await this.prisma.companyMembership.findUnique({
      where: { userId },
      include: { company: { select: { id: true, name: true } } },
    });
    return {
      id: user!.id,
      email: user!.email,
      name: user!.name,
      nameAr: user!.nameAr ?? "",
      avatar: user!.avatar ?? "",
      avatarUrl: user!.avatar ?? "",
      locale: user!.locale ?? "en",
      country: user!.country ?? null,
      onboardingStatus: user!.onboardingStatus ?? null,
      isPlatformAdmin: user!.isPlatformAdmin ?? false,
      platformRole: user!.platformRole ?? null,
      createdAt: user!.createdAt ? user!.createdAt.toISOString() : null,
      updatedAt: user!.updatedAt ? user!.updatedAt.toISOString() : null,
      companyId: membership?.companyId ?? null,
      role: membership?.role ?? null,
      membership: membership ? mapMembership(membership) : null,
    };
  }

  /** Update the authenticated user's own profile fields only. */
  async updateOwnProfile(
    userId: string,
    data: {
      name?: string;
      nameAr?: string;
      avatar?: string;
      locale?: string;
      country?: string;
    },
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, deletedAt: true },
    });
    if (!user || user.deletedAt) throw new NotFoundException("User not found");
    if (data.name !== undefined && !data.name.trim()) {
      throw new BadRequestException("Name cannot be empty");
    }
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(data.name !== undefined && { name: data.name }),
        ...(data.nameAr !== undefined && { nameAr: data.nameAr }),
        ...(data.avatar !== undefined && { avatar: data.avatar }),
        ...(data.locale !== undefined && { locale: data.locale }),
        ...(data.country !== undefined && { country: data.country }),
      },
    });
    return this.getOwnProfile(userId);
  }

  /** Change the authenticated user's password after verifying the current one.
   * Revokes every refresh token (all sessions) on success. */
  async changeOwnPassword(userId: string, currentPassword: string, newPassword: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, passwordHash: true, deletedAt: true },
    });
    if (!user || !user.passwordHash || user.deletedAt) {
      throw new UnauthorizedException("Invalid user account");
    }
    const valid = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!valid) throw new UnauthorizedException("Current password is incorrect");
    const passwordHash = await bcrypt.hash(newPassword, 12);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { passwordHash } });
      await tx.refreshToken.deleteMany({ where: { userId } });
    });
    return { message: "Password changed successfully" };
  }

  /** Safe self-deactivation: soft-delete the account, drop the membership to
   * REMOVED, and revoke all tokens. The row is kept (auditability); login and
   * the JWT strategy reject deleted users. */
  async deactivateOwnAccount(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, deletedAt: true },
    });
    if (!user || user.deletedAt) throw new NotFoundException("User not found");
    const membership = await this.prisma.companyMembership.findUnique({
      where: { userId },
      select: { id: true, companyId: true },
    });
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { deletedAt: new Date() } });
      await tx.refreshToken.deleteMany({ where: { userId } });
      await tx.passwordResetToken.deleteMany({ where: { userId } });
      if (membership) {
        await tx.companyMembership.update({
          where: { id: membership.id },
          data: { status: MembershipStatus.REMOVED },
        });
      }
    });
    if (membership) {
      await this.auditService.record(membership.companyId, userId, {
        action: "USER_ACCOUNT_DEACTIVATED",
        resourceType: "User",
        resourceId: userId,
      });
    }
    return { deactivated: true };
  }

  async updateRole(companyId: string, actorId: string, userId: string, role: string) {
    if (!ASSIGNABLE_ROLES.includes(role as RoleSlug)) {
      throw new BadRequestException(`Invalid role: ${role}`);
    }
    const member = await this.prisma.companyMembership.findFirst({
      where: { companyId, userId, status: MembershipStatus.ACTIVE },
    });
    if (!member) throw new NotFoundException("User not found in this company");

    const updated = await this.prisma.companyMembership.update({
      where: { id: member.id },
      data: { role: role as RoleSlug },
    });

    await this.auditService.record(companyId, actorId, {
      action: "USER_ROLE_UPDATED",
      resourceType: "User",
      resourceId: userId,
      before: { role: member.role },
      after: { role: updated.role },
    });
    return { id: userId, role: updated.role };
  }

  async updateStatus(companyId: string, actorId: string, userId: string, status: string) {
    if (!VALID_STATUSES.includes(status as MembershipStatus)) {
      throw new BadRequestException(`Invalid status: ${status}`);
    }
    if (userId === actorId && status !== MembershipStatus.ACTIVE) {
      throw new BadRequestException(
        "You cannot deactivate or remove your own account through company administration",
      );
    }
    // Any current status may be targeted so a SUSPENDED membership can be re-activated.
    const member = await this.prisma.companyMembership.findFirst({
      where: { companyId, userId },
    });
    if (!member) throw new NotFoundException("User not found in this company");

    const nextStatus = status as MembershipStatus;
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.companyMembership.update({
        where: { id: member.id },
        data: { status: nextStatus },
      });
      if (nextStatus !== MembershipStatus.ACTIVE) {
        // Suspended/removed users must not keep live refresh sessions.
        await tx.refreshToken.deleteMany({ where: { userId } });
      }
      return row;
    });

    await this.auditService.record(companyId, actorId, {
      action: "USER_STATUS_UPDATED",
      resourceType: "User",
      resourceId: userId,
      before: { status: member.status },
      after: { status: updated.status },
    });
    return { id: userId, status: updated.status };
  }

  /** Explicit activation shortcut (status -> ACTIVE). */
  async activate(companyId: string, actorId: string, userId: string) {
    return this.updateStatus(companyId, actorId, userId, MembershipStatus.ACTIVE);
  }

  /** Explicit deactivation shortcut (status -> SUSPENDED, sessions revoked). */
  async deactivate(companyId: string, actorId: string, userId: string) {
    return this.updateStatus(companyId, actorId, userId, MembershipStatus.SUSPENDED);
  }

  async updatePortalAccess(
    companyId: string,
    actorId: string,
    userId: string,
    portalAccess: string[] | null,
    portalSubRoles: Record<string, unknown> | null,
  ) {
    const member = await this.prisma.companyMembership.findFirst({
      where: { companyId, userId, status: { not: MembershipStatus.REMOVED } },
    });
    if (!member) throw new NotFoundException("User not found in this company");

    const updated = await this.prisma.companyMembership.update({
      where: { id: member.id },
      data: {
        portalAccess: portalAccess as any,
        portalSubRoles: portalSubRoles as any,
      },
    });

    await this.auditService.record(companyId, actorId, {
      action: "USER_PORTAL_ACCESS_UPDATED",
      resourceType: "User",
      resourceId: userId,
      before: {
        portalAccess: member.portalAccess,
        portalSubRoles: member.portalSubRoles,
      },
      after: {
        portalAccess: updated.portalAccess,
        portalSubRoles: updated.portalSubRoles,
      },
    });

    return {
      id: userId,
      portalAccess: updated.portalAccess,
      portalSubRoles: updated.portalSubRoles,
    };
  }

  async updateCustomPermissions(
    companyId: string,
    actorId: string,
    userId: string,
    customPermissions: string[],
  ) {
    const member = await this.prisma.companyMembership.findFirst({
      where: { companyId, userId, status: { not: MembershipStatus.REMOVED } },
    });
    if (!member) throw new NotFoundException("User not found in this company");

    const updated = await this.prisma.companyMembership.update({
      where: { id: member.id },
      data: { customPermissions: [...new Set(customPermissions)] },
    });

    await this.auditService.record(companyId, actorId, {
      action: "USER_CUSTOM_PERMISSIONS_UPDATED",
      resourceType: "User",
      resourceId: userId,
      before: { customPermissions: member.customPermissions },
      after: { customPermissions: updated.customPermissions },
    });

    return { id: userId, customPermissions: updated.customPermissions };
  }

  async removeByEmail(companyId: string, actorId: string, email: string) {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) throw new BadRequestException("Email is required");

    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
    });
    if (!user) throw new NotFoundException("User not found");

    return this.remove(companyId, actorId, user.id);
  }

  async remove(companyId: string, actorId: string, userId: string) {
    if (userId === actorId) {
      throw new BadRequestException("You cannot remove yourself");
    }
    const member = await this.prisma.companyMembership.findFirst({
      where: { companyId, userId, status: { not: MembershipStatus.REMOVED } },
    });
    if (!member) throw new NotFoundException("User not found in this company");

    await this.prisma.$transaction([
      this.prisma.companyMembership.delete({ where: { id: member.id } }),
      this.prisma.user.update({
        where: { id: userId },
        data: { deletedAt: new Date() },
      }),
      this.prisma.refreshToken.deleteMany({ where: { userId } }),
      this.prisma.passwordResetToken.deleteMany({ where: { userId } }),
    ]);

    await this.auditService.record(companyId, actorId, {
      action: "USER_REMOVED",
      resourceType: "User",
      resourceId: userId,
    });
    return { removed: true };
  }
}