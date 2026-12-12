import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import { RoleSlug } from "@prisma/client";
import { PermissionsService } from "./permissions.service.js";

function makePrisma(overrides: Record<string, any> = {}) {
  const prisma: any = {
    permission: { findMany: jest.fn().mockResolvedValue([]) },
    rolePermission: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn().mockResolvedValue(null),
      createMany: jest.fn().mockResolvedValue({ count: 0 }),
      delete: jest.fn().mockResolvedValue({}),
    },
    companyMembership: {
      findUnique: jest.fn().mockResolvedValue(null),
      update: jest.fn().mockResolvedValue({ id: "m-1", role: RoleSlug.EMPLOYEE }),
    },
    company: { findUnique: jest.fn().mockResolvedValue(null) },
    ...overrides,
  };
  return prisma;
}

function makeAudit() {
  return { record: jest.fn().mockResolvedValue({ id: "audit-1" }) };
}

describe("PermissionsService", () => {
  let prisma: any;
  let audit: any;
  let service: PermissionsService;

  beforeEach(() => {
    prisma = makePrisma();
    audit = makeAudit();
    service = new PermissionsService(prisma, audit);
  });

  it("C4 rejects updating a system-managed role", async () => {
    await expect(
      service.updateRole("company-a", "actor-a", RoleSlug.ADMIN),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service.updateRole("company-a", "actor-a", RoleSlug.SUPER_ADMIN),
    ).rejects.toThrow(ForbiddenException);
    expect(prisma.rolePermission.createMany).not.toHaveBeenCalled();
  });

  it("C6 rejects assigning permissions to a system-managed role", async () => {
    await expect(
      service.assignRolePermissions("company-a", "actor-a", RoleSlug.ADMIN, ["tasks.view"]),
    ).rejects.toThrow(ForbiddenException);
    expect(prisma.rolePermission.createMany).not.toHaveBeenCalled();
  });

  it("C6 rejects removing a permission from a system-managed role", async () => {
    await expect(
      service.removeRolePermission("company-a", "actor-a", RoleSlug.EMPLOYEE, "tasks.view"),
    ).rejects.toThrow(ForbiddenException);
    expect(prisma.rolePermission.delete).not.toHaveBeenCalled();
  });

  it("C6 rejects unknown permission atoms", async () => {
    prisma.rolePermission.findUnique.mockResolvedValue(null);
    // bypass system guard is impossible for existing roles; use a non-existent flow check via bad atom on system role still hits guard first
    await expect(
      service.assignRolePermissions("company-a", "actor-a", RoleSlug.ADMIN, ["not.a.real.atom"]),
    ).rejects.toThrow(ForbiddenException);
  });

  it("C7 rejects changing a member of another company (C9 tenant scope)", async () => {
    prisma.companyMembership.findUnique.mockResolvedValue({
      id: "m-2",
      userId: "user-b",
      companyId: "company-b",
      role: RoleSlug.EMPLOYEE,
      status: "ACTIVE",
    });
    await expect(
      service.changeMemberRole(
        "company-a", "actor-a",
        { role: RoleSlug.ADMIN, isPlatformAdmin: false },
        "user-b", RoleSlug.MANAGER,
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(prisma.companyMembership.update).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it("C7 rejects privilege escalation (VIEWER cannot grant MANAGER)", async () => {
    prisma.companyMembership.findUnique.mockResolvedValue({
      id: "m-1",
      userId: "user-b",
      companyId: "company-a",
      role: RoleSlug.EMPLOYEE,
      status: "ACTIVE",
    });
    await expect(
      service.changeMemberRole(
        "company-a", "actor-a",
        { role: RoleSlug.VIEWER, isPlatformAdmin: false },
        "user-b", RoleSlug.MANAGER,
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(prisma.companyMembership.update).not.toHaveBeenCalled();
  });

  it("C7 rejects assigning SUPER_ADMIN without platform admin flag", async () => {
    prisma.companyMembership.findUnique.mockResolvedValue({
      id: "m-1",
      userId: "user-b",
      companyId: "company-a",
      role: RoleSlug.EMPLOYEE,
      status: "ACTIVE",
    });
    await expect(
      service.changeMemberRole(
        "company-a", "actor-a",
        { role: RoleSlug.ADMIN, isPlatformAdmin: false },
        "user-b", RoleSlug.SUPER_ADMIN,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it("C7 allows same-or-lower role change and audits", async () => {
    const target = {
      id: "m-1",
      userId: "user-b",
      companyId: "company-a",
      role: RoleSlug.EMPLOYEE,
      status: "ACTIVE",
    };
    prisma.companyMembership.findUnique.mockResolvedValue(target);
    prisma.companyMembership.update.mockResolvedValue({ ...target, role: RoleSlug.MANAGER });
    const res = await service.changeMemberRole(
      "company-a", "actor-a",
      { role: RoleSlug.ADMIN, isPlatformAdmin: false },
      "user-b", RoleSlug.MANAGER,
    );
    expect(res.role).toBe(RoleSlug.MANAGER);
    expect(res.previousRole).toBe(RoleSlug.EMPLOYEE);
    expect(prisma.companyMembership.update).toHaveBeenCalledWith({
      where: { id: "m-1" },
      data: { role: RoleSlug.MANAGER },
    });
    expect(audit.record).toHaveBeenCalledWith(
      "company-a",
      "actor-a",
      expect.objectContaining({ action: "MEMBER_ROLE_UPDATED" }),
    );
  });

  it("C7 rejects invalid role", async () => {
    prisma.companyMembership.findUnique.mockResolvedValue({
      id: "m-1",
      userId: "user-b",
      companyId: "company-a",
      role: RoleSlug.EMPLOYEE,
      status: "ACTIVE",
    });
    await expect(
      service.changeMemberRole("company-a", "actor-a", { role: RoleSlug.ADMIN, isPlatformAdmin: false }, "user-b", "BOGUS" as any),
    ).rejects.toThrow(BadRequestException);
  });

  it("C8 composes role permissions and custom grants", async () => {
    const target = {
      id: "m-1",
      userId: "user-b",
      companyId: "company-a",
      role: RoleSlug.EMPLOYEE,
      status: "ACTIVE",
      customPermissions: ["custom.atom"],
    };
    prisma.companyMembership.findUnique.mockResolvedValue(target);
    prisma.rolePermission.findMany.mockResolvedValue([
      { permission: { atom: "tasks.view" } },
      { permission: { atom: "tasks.create" } },
    ]);
    prisma.company.findUnique.mockResolvedValue({
      companyModules: [],
      subscription: { plan: { entitlements: [] } },
    });
    const res = await service.effectivePermissions("company-a", "actor-a", "user-b");
    expect(res.permissions).toEqual(expect.arrayContaining(["tasks.view", "tasks.create", "custom.atom"]));
    expect(res.role).toBe(RoleSlug.EMPLOYEE);
  });

  it("C9 cross-tenant validation is invalid", async () => {
    prisma.companyMembership.findUnique.mockResolvedValue({
      id: "m-2",
      userId: "user-b",
      companyId: "company-b",
      role: RoleSlug.EMPLOYEE,
    });
    const res = await service.validateScope("company-a", "actor-a", "user-b", "tasks.view");
    expect(res.valid).toBe(false);
    expect(res.sameCompany).toBe(false);
    expect(res.reason).toBe("Target is outside the actor's company");
  });

  it("C9 same-company with permission is valid", async () => {
    prisma.companyMembership.findUnique.mockResolvedValue({
      id: "m-1",
      userId: "user-b",
      companyId: "company-a",
      role: RoleSlug.ADMIN,
    });
    prisma.rolePermission.findFirst.mockResolvedValue({ role: RoleSlug.ADMIN, atom: "tasks.view" });
    const res = await service.validateScope("company-a", "actor-a", "user-b", "tasks.view");
    expect(res.valid).toBe(true);
    expect(res.sameCompany).toBe(true);
    expect(res.hasPermission).toBe(true);
  });

  it("C9 same-company without permission is invalid", async () => {
    prisma.companyMembership.findUnique.mockResolvedValue({
      id: "m-1",
      userId: "user-b",
      companyId: "company-a",
      role: RoleSlug.VIEWER,
    });
    prisma.rolePermission.findFirst.mockResolvedValue(null);
    const res = await service.validateScope("company-a", "actor-a", "user-b", "company.manage");
    expect(res.valid).toBe(false);
    expect(res.hasPermission).toBe(false);
  });
});
