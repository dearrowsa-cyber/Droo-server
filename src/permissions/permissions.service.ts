import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../common/prisma.service.js";
import { AuditService } from "../audit/audit.service.js";
import { RoleSlug, MembershipStatus } from "@prisma/client";
import { PERMISSION_ATOMS } from "./manifest.js";
import { PermissionAtom } from "./manifest.js";

export const ALL_ROLE_SLUGS: RoleSlug[] = [
  RoleSlug.PLATFORM_ADMIN,
  RoleSlug.SUPER_ADMIN,
  RoleSlug.ADMIN,
  RoleSlug.MANAGER,
  RoleSlug.GLOBAL_HR_MANAGER,
  RoleSlug.EMPLOYEE,
  RoleSlug.VIEWER,
];

export const ROLE_HIERARCHY: Record<RoleSlug, number> = {
  [RoleSlug.PLATFORM_ADMIN]: 0,
  [RoleSlug.SUPER_ADMIN]: 1,
  [RoleSlug.ADMIN]: 2,
  [RoleSlug.MANAGER]: 3,
  [RoleSlug.GLOBAL_HR_MANAGER]: 4,
  [RoleSlug.EMPLOYEE]: 5,
  [RoleSlug.VIEWER]: 6,
};

export const PLATFORM_LEVEL_ROLES: RoleSlug[] = [
  RoleSlug.PLATFORM_ADMIN,
  RoleSlug.SUPER_ADMIN,
];

/** Roles present in the schema enum are all system-managed; their permission
 * sets are derived from the code-defined manifest and must not be mutated
 * through the tenant API. Custom-role storage is DEFERRED (no schema model). */
export const SYSTEM_ROLES: RoleSlug[] = ALL_ROLE_SLUGS;

function isValidRole(value: string): value is RoleSlug {
  return ALL_ROLE_SLUGS.includes(value as RoleSlug);
}

function isSystemRole(value: string): value is RoleSlug {
  return SYSTEM_ROLES.includes(value as RoleSlug);
}

@Injectable()
export class PermissionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  // C1 — list all permission atoms
  async listPermissions() {
    const permissions = await this.prisma.permission.findMany({
      select: { atom: true },
      orderBy: { atom: "asc" },
    });
    return {
      atoms: permissions.map((p) => p.atom),
      count: permissions.length,
    };
  }

  // C2 — permissions granted to a role
  async rolePermissions(role: RoleSlug) {
    const grants = await this.prisma.rolePermission.findMany({
      where: { role },
      include: { permission: true },
      orderBy: { atom: "asc" },
    });
    return {
      role,
      permissions: grants.map((g) => g.permission.atom),
      count: grants.length,
    };
  }

  // C4/C6 guard — system-managed roles are immutable
  private ensureMutableRole(role: RoleSlug): void {
    if (isSystemRole(role)) {
      throw new ForbiddenException(`System-managed role "${role}" permissions are immutable`);
    }
  }

  // C4 — update role (protected: system roles cannot be changed)
  async updateRole(companyId: string, actorId: string, role: RoleSlug) {
    this.ensureMutableRole(role);
    throw new ForbiddenException(`System-managed role "${role}" cannot be updated`);
  }

  // C6 — assign permissions to a role (protected: system roles rejected)
  async assignRolePermissions(
    companyId: string,
    actorId: string,
    role: RoleSlug,
    atoms: string[],
  ) {
    this.ensureMutableRole(role);
    const invalid = atoms.filter((a) => !PERMISSION_ATOMS.includes(a as PermissionAtom));
    if (invalid.length) {
      throw new BadRequestException(`Unknown permission atoms: ${invalid.join(", ")}`);
    }
    const unique = [...new Set(atoms)];
    await this.prisma.rolePermission.createMany({
      data: unique.map((atom) => ({ role, atom })),
      skipDuplicates: true,
    });
    await this.auditService.record(companyId, actorId, {
      action: "ROLE_PERMISSIONS_ASSIGNED",
      resourceType: "Role",
      resourceId: role,
      after: { role, atoms: unique },
    });
    return this.rolePermissions(role);
  }

  // C6 — remove a permission from a role (protected: system roles rejected)
  async removeRolePermission(companyId: string, actorId: string, role: RoleSlug, atom: string) {
    this.ensureMutableRole(role);
    if (!PERMISSION_ATOMS.includes(atom as PermissionAtom)) {
      throw new BadRequestException(`Unknown permission atom: ${atom}`);
    }
    const existing = await this.prisma.rolePermission.findUnique({ where: { role_atom: { role, atom } } });
    if (!existing) {
      throw new NotFoundException(`Role "${role}" has no permission "${atom}"`);
    }
    await this.prisma.rolePermission.delete({ where: { role_atom: { role, atom } } });
    await this.auditService.record(companyId, actorId, {
      action: "ROLE_PERMISSION_REMOVED",
      resourceType: "Role",
      resourceId: role,
      before: { role, atom },
    });
    return { role, atom, removed: true };
  }

  // C7 — assign/change a member's role (tenant-scoped, anti-escalation, audited)
  async changeMemberRole(
    companyId: string,
    actorId: string,
    actor: { role: string; isPlatformAdmin: boolean },
    targetUserId: string,
    newRole: string,
  ) {
    if (!isValidRole(newRole)) {
      throw new BadRequestException(`Invalid role: ${newRole}`);
    }
    const role = newRole as RoleSlug;

    if (PLATFORM_LEVEL_ROLES.includes(role) && !actor.isPlatformAdmin) {
      throw new ForbiddenException(`Only platform administrators can assign "${role}"`);
    }

    // Tenant scope: the target must belong to the caller's company.
    const target = await this.prisma.companyMembership.findUnique({ where: { userId: targetUserId } });
    if (!target) {
      throw new NotFoundException("Target user has no company membership");
    }
    if (target.companyId !== companyId) {
      throw new ForbiddenException("Cannot change the role of a member of another company");
    }
    if (target.status !== MembershipStatus.ACTIVE) {
      throw new ForbiddenException("Target membership is not active");
    }

    // Privilege escalation: a caller cannot grant a role more privileged than their own.
    const callerLevel = ROLE_HIERARCHY[(actor.role as RoleSlug) ?? RoleSlug.VIEWER];
    const targetLevel = ROLE_HIERARCHY[role];
    if (targetLevel < callerLevel) {
      throw new ForbiddenException(`Cannot assign role "${role}": privilege escalation is not allowed`);
    }

    const before = target.role;
    const updated = await this.prisma.companyMembership.update({
      where: { id: target.id },
      data: { role },
    });

    await this.auditService.record(companyId, actorId, {
      action: "MEMBER_ROLE_UPDATED",
      resourceType: "CompanyMembership",
      resourceId: targetUserId,
      before: { role: before, companyId: target.companyId },
      after: { role: updated.role, companyId: updated.companyId },
    });

    return { userId: targetUserId, role: updated.role, previousRole: before };
  }

  // C8 — effective permissions for a user (role grants + custom grants + plan entitlements)
  async effectivePermissions(companyId: string, actorId: string, targetUserId: string) {
    const isSelf = targetUserId === actorId;
    const target = await this.prisma.companyMembership.findUnique({ where: { userId: targetUserId } });
    if (!target) {
      throw new NotFoundException("Target user has no company membership");
    }
    if (!isSelf && target.companyId !== companyId) {
      throw new ForbiddenException("Cannot inspect effective permissions of a member of another company");
    }

    const grants = await this.prisma.rolePermission.findMany({
      where: { role: target.role },
      include: { permission: true },
    });
    const rolePermissions = grants.map((g) => g.permission.atom);
    const customPermissions = (target.customPermissions ?? []) as string[];

    const company = await this.prisma.company.findUnique({
      where: { id: target.companyId },
      include: {
        companyModules: true,
        subscription: { include: { plan: { include: { entitlements: true } } } },
      },
    });

    return {
      userId: targetUserId,
      companyId: target.companyId,
      role: target.role,
      status: target.status,
      permissions: [...new Set([...rolePermissions, ...customPermissions])],
      rolePermissions,
      customPermissions,
      modules: (company?.companyModules ?? []).map((m) => ({ key: m.moduleKey, isEnabled: m.isEnabled })),
      planEntitlements: company?.subscription?.plan?.entitlements.map((e) => ({
        moduleKey: e.moduleKey,
        isIncluded: e.isIncluded,
      })) ?? [],
    };
  }

  // C9 — validate that a company-scoped role/permission cannot reach another company
  async validateScope(
    companyId: string,
    actorId: string,
    targetUserId: string,
    permissionAtom?: string,
  ) {
    const target = await this.prisma.companyMembership.findUnique({ where: { userId: targetUserId } });
    if (!target) {
      throw new NotFoundException("Target user has no company membership");
    }

    const sameCompany = target.companyId === companyId;
    let hasPermission: boolean | undefined;
    if (permissionAtom) {
      const grant = await this.prisma.rolePermission.findFirst({
        where: { role: target.role, atom: permissionAtom },
      });
      hasPermission = !!grant;
    }

    const valid = sameCompany && (permissionAtom ? hasPermission : true);
    return {
      valid,
      scope: "company",
      actorCompanyId: companyId,
      targetCompanyId: target.companyId,
      targetUserId,
      targetRole: target.role,
      sameCompany,
      hasPermission,
      reason: valid
        ? undefined
        : !sameCompany
          ? "Target is outside the actor's company"
          : `Target lacks permission "${permissionAtom}"`,
    };
  }
}
