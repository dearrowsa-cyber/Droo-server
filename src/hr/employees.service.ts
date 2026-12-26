import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { PrismaService } from "../common/prisma.service.js";
import { EntitlementService } from "../entitlements/entitlement.service.js";
import { AuditService } from "../audit/audit.service.js";
import { PERMISSION_ATOMS } from "../permissions/manifest.js";
import { assertTenantRefs } from "../common/tenant-refs.js";

export class CreateEmployeeDto {
  userId!: string;
  companyId!: string;
  branchId?: string;
  departmentId?: string;
  employeeNumber!: string;
  jobTitle!: string;
  jobTitleAr?: string;
  firstName?: string;
  lastName?: string;
  avatarUrl?: string;
  managerId?: string;
  country?: string;
  workMode?: string;
  joiningDate?: Date;
  salary?: number;
  currency?: string;
  phone?: string;
  address?: string;
  workLocationId?: string;
  requireGps?: boolean;
  mandatoryGps?: boolean;
}

export class UpdateEmployeeDto {
  jobTitle?: string;
  jobTitleAr?: string;
  firstName?: string;
  lastName?: string;
  avatarUrl?: string;
  managerId?: string;
  country?: string;
  workMode?: string;
  branchId?: string;
  departmentId?: string;
  employmentStatus?: string;
  salary?: number;
  currency?: string;
  phone?: string;
  address?: string;
}

@Injectable()
export class EmployeesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly entitlements: EntitlementService,
  ) {}

  /**
   * Hiring a person creates a membership, so it consumes a plan seat. The
   * limit is read from the same usage calculation the plan screens show.
   */
  private async assertUserCapacity(companyId: string) {
    const usage: any = await this.entitlements.getUsageLimits(companyId);
    const users = usage.checks?.find((check: any) => check.key === "users");
    if (!users || users.limit?.kind !== "LIMITED") return;
    if (users.usage < (users.limit.value as number)) return;
    throw new ForbiddenException({
      message: `وصلت لحد المستخدمين في خطة ${usage.plan ?? "الحالية"} (${users.limit.value}). ارفع الخطة عشان تضيف`,
      code: "PLAN_USER_LIMIT_REACHED",
      limit: users.limit.value,
      usage: users.usage,
      plan: usage.plan ?? null,
    });
  }

  /** Minimal, non-secret snapshot recorded in audit before/after payloads. */
  private employeeSnapshot(employee: any) {
    return {
      employeeNumber: employee.employeeNumber,
      userId: employee.userId,
      jobTitle: employee.jobTitle,
      status: employee.employmentStatus,
    };
  }

  /**
   * Hire from the dialog: the person may not have an account yet.
   *
   * Creates the account in an invited state (no password, so it cannot sign in
   * until a reset), a membership in this company with the requested role, a
   * generated employee number and the employee row, all in one transaction.
   */
  async invite(companyId: string, actorId: string, data: any) {
    const email = String(data.email ?? "").trim().toLowerCase();
    if (!email || !email.includes("@")) {
      throw new BadRequestException("email is required to invite an employee");
    }
    const jobTitle = String(data.jobTitle ?? "").trim();
    if (!jobTitle) {
      throw new BadRequestException("jobTitle is required to invite an employee");
    }

    const existingUser = await this.prisma.user.findUnique({
      where: { email },
      include: { memberships: true },
    });
    if (existingUser) {
      // Existing account: assigning an employee is a different operation from
      // inviting a brand-new person. Handle each case explicitly instead of a
      // blanket 409 so an existing member can be assigned right away.
      const existingEmployee = await this.prisma.employee.findFirst({
        where: { companyId, userId: existingUser.id, deletedAt: null },
      });
      if (existingEmployee) {
        throw new ConflictException(`${email} is already an employee in this company`);
      }
      const membershipHere = existingUser.memberships;
      if (membershipHere) {
        if (membershipHere.companyId !== companyId) {
          throw new ConflictException(
            `An account with this email already belongs to another company`,
          );
        }
        if (membershipHere.status !== "ACTIVE") {
          // A pending/inactive seat from an earlier attempt: reactivate it, then
          // let the tested create path link the employee (it 409s if one exists).
          await this.prisma.companyMembership.update({
            where: { id: membershipHere.id },
            data: { status: "ACTIVE" },
          });
        }
        // Already a member of this company: reuse the tested create path (it
        // generates the employee number, validates references and audits).
        let departmentId = data.departmentId;
        if (!departmentId && data.department) {
          const dept = await this.prisma.department.findFirst({
            where: { companyId, name: String(data.department), deletedAt: null },
            select: { id: true },
          });
          departmentId = dept?.id ?? undefined;
        }
        return this.create(
          { ...data, userId: existingUser.id, companyId, departmentId },
          companyId,
          actorId,
        );
      }
      // No membership at all: attach the existing account to this company
      // (membership + employee) in one seat-checked transaction.
      return this.attachExistingUser(existingUser.id, companyId, actorId, data);
    }

    const company = await this.prisma.company.findUnique({
      where: { id: companyId, deletedAt: null },
      select: { id: true, code: true, name: true },
    });
    if (!company) throw new NotFoundException("Company not found");

    const employeeNumber = await this.nextEmployeeNumber(companyId, company.code);
    const role = String(data.role ?? "EMPLOYEE").toUpperCase();
    const employmentStatus = String(data.employmentStatus ?? data.status ?? "ONBOARDING").toUpperCase();
    const workMode = data.workMode ? String(data.workMode).toUpperCase() : undefined;
    const joiningDate = data.joiningDate ? new Date(data.joiningDate) : new Date();
    if (Number.isNaN(joiningDate.getTime())) {
      throw new BadRequestException("joiningDate is not a valid date");
    }

    const department = data.department
      ? await this.prisma.department.findFirst({
          where: { companyId, name: String(data.department), deletedAt: null },
          select: { id: true },
        })
      : null;

    // A permission the screen collects has to become a real grant, or the field
    // is a lie: it is validated against the manifest, deduped, and stored as the
    // membership's customPermissions on top of the role's own grants.
    const requestedPermissions: string[] = Array.isArray(data.permissions)
      ? [...new Set<string>((data.permissions as unknown[]).map((p) => String(p).trim()).filter((p) => p.length > 0))]
      : [];
    if (requestedPermissions.length > 0) {
      const unknown = requestedPermissions.filter((p) => !(PERMISSION_ATOMS as readonly string[]).includes(p));
      if (unknown.length > 0) {
        throw new BadRequestException(
          `Unknown permission(s): ${unknown.join(", ")}. Available: ${PERMISSION_ATOMS.join(", ")}`,
        );
      }
    }

    // The account is created without a password, so the hire needs a one-time
    // setup link. Reuse PasswordResetToken: /auth/reset-password accepts it and
    // is already the public credential-setting endpoint. The raw token is
    // returned once to the admin (same trust level as an invite link) and only
    // its sha256 hash is stored.
    const setupToken = randomBytes(32).toString("hex");
    const setupTokenHash = createHash("sha256").update(setupToken).digest("hex");
    const setupTokenExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const created = await this.prisma.$transaction(async (tx) => {
      // Hiring takes a seat: checked here, under the company row lock.
      await this.entitlements.assertSeatAvailable(tx, companyId);
      const user = await tx.user.create({
        data: {
          id: randomUUID(),
          email,
          name: [data.firstName, data.lastName].filter(Boolean).join(" ") || email,
          nameAr: [data.firstName, data.lastName].filter(Boolean).join(" ") || "",
          onboardingStatus: "invited",
          passwordHash: null,
        },
      });

      await tx.companyMembership.create({
        data: {
          userId: user.id,
          companyId,
          role: role as any,
          status: "ACTIVE",
          invitedByUserId: actorId,
          customPermissions: requestedPermissions,
        },
      });

      const employee = await tx.employee.create({
        data: {
          userId: user.id,
          companyId,
          employeeNumber,
          jobTitle,
          firstName: data.firstName ?? null,
          lastName: data.lastName ?? null,
          departmentId: department?.id ?? data.departmentId ?? null,
          branchId: data.branchId ?? null,
          joiningDate,
          employmentStatus: employmentStatus as any,
          workMode: (workMode as any) ?? null,
          workType: data.workType ?? null,
          phone: data.phone ?? null,
        },
        include: { user: { select: { id: true, email: true, name: true, nameAr: true } }, department: true },
      });

      await tx.passwordResetToken.create({
        data: {
          tokenHash: setupTokenHash,
          userId: user.id,
          expiresAt: setupTokenExpiresAt,
        },
      });

      return employee;
    });

    await this.auditService.record(companyId, actorId, {
      action: "EMPLOYEE_INVITED",
      resourceType: "Employee",
      resourceId: created.id,
      after: { email, employeeNumber, role, jobTitle },
    });

    return { ...created, setupToken };
  }

  /** EMP-0001 style, unique per company, skipping numbers already taken. */
  private async nextEmployeeNumber(companyId: string, companyCode: string | null): Promise<string> {
    const rows = await this.prisma.employee.findMany({
      where: { companyId },
      select: { employeeNumber: true },
    });
    // keep the numbering the company already uses (NK-0001, ...) instead of
    // starting a second series from the company code
    const prefixes = new Map<string, number>();
    for (const row of rows) {
      const match = /^([A-Z0-9]+)-(\d+)$/.exec((row.employeeNumber ?? "").toUpperCase());
      if (match) prefixes.set(match[1], (prefixes.get(match[1]) ?? 0) + 1);
    }
    const mostUsed = [...prefixes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    const prefix = mostUsed ?? ((companyCode ?? "EMP").toUpperCase().replace(/[^A-Z0-9]/g, "") || "EMP");
    const pattern = new RegExp(`^${prefix}-(\\d+)$`);
    const highest = rows.reduce((max, row) => {
      const match = pattern.exec((row.employeeNumber ?? "").toUpperCase());
      return match ? Math.max(max, Number(match[1])) : max;
    }, 0);
    for (let n = highest + 1; n < highest + 1000; n += 1) {
      const candidate = `${prefix}-${String(n).padStart(4, "0")}`;
      const taken = await this.prisma.employee.findUnique({ where: { employeeNumber: candidate } });
      if (!taken) return candidate;
    }
    throw new BadRequestException("Could not allocate an employee number");
  }

  async create(data: CreateEmployeeDto, requestingUserCompanyId: string, actorId?: string) {
    // The user can only create employees in their own company
    if (data.companyId !== requestingUserCompanyId) {
      throw new ForbiddenException("Cannot create an employee in a company you are not a member of");
    }

    const company = await this.prisma.company.findUnique({
      where: { id: data.companyId, deletedAt: null },
    });
    if (!company) {
      throw new NotFoundException("Company not found");
    }

    const userCount = (await this.prisma.companyMembership.count?.({ where: { companyId: data.companyId } })) ?? 0;
    const sub = await this.prisma.subscription?.findUnique?.({ where: { companyId: data.companyId }, include: { plan: true } });
    if (sub && userCount >= sub.plan.maxUsers) {
      throw new BadRequestException("User quota exceeded");
    }

    // A caller that leaves the number out still gets a usable record: the column is
    // required and unique, so it is generated here instead of failing the insert (or
    // reaching Prisma with an undefined key, which answers "Invalid value for 'where'").
    const employeeNumber =
      (data.employeeNumber ?? "").trim() || (await this.nextEmployeeNumber(data.companyId, company.code));
    const existing = await this.prisma.employee.findUnique({ where: { employeeNumber } });
    if (existing) {
      throw new BadRequestException("Employee number already exists");
    }

    // Without a userId the lookup below has no key at all and Prisma answers
    // with "Invalid value for 'where'", which is not a sentence for a person.
    if (!data.userId) {
      throw new BadRequestException({
        message: "اختار الحساب اللي هيتسجل كموظف",
        code: "EMPLOYEE_USER_REQUIRED",
        field: "userId",
      });
    }

    const user = await this.prisma.user.findUnique({ where: { id: data.userId } });
    if (!user) {
      throw new NotFoundException("User not found");
    }

    // Employee's company must match the account's membership company.
    // An account belongs to exactly one company; an Employee record cannot
    // be linked to a different company than the account's membership.
    const userMembership = await this.prisma.companyMembership.findUnique({
      where: { userId: data.userId },
    });
    if (!userMembership || userMembership.companyId !== data.companyId) {
      throw new ForbiddenException(
        "Employee company must match the account's company membership",
      );
    }

    const existingByUser = await this.prisma.employee.findUnique({ where: { userId: data.userId } });
    if (existingByUser) {
      throw new ConflictException({
        message: "الموظف ده متسجل بالفعل",
        code: "EMPLOYEE_ALREADY_EXISTS",
      });
    }

    await assertTenantRefs(data.companyId, [
      { value: data.departmentId, model: this.prisma.department, label: "department", softDelete: true },
      { value: data.workLocationId, model: this.prisma.workLocation, label: "work location" },
    ]);

    if (data.branchId) {
      const branch = await this.prisma.branch.findUnique({
        where: { id: data.branchId },
      });
      if (!branch || branch.companyId !== data.companyId || branch.deletedAt) {
        throw new BadRequestException("Branch does not belong to the employee company");
      }
    }

    if (data.managerId) {
      const manager = await this.prisma.employee.findFirst({
        where: { id: data.managerId, companyId: data.companyId, deletedAt: null },
      });
      if (!manager) {
        throw new BadRequestException("Manager does not belong to the employee company");
      }
    }

    try {
      const created = await this.prisma.employee.create({
        data: {
          userId: data.userId,
          companyId: data.companyId,
          branchId: data.branchId ?? null,
          departmentId: data.departmentId ?? null,
          employeeNumber,
          jobTitle: data.jobTitle,
          jobTitleAr: data.jobTitleAr ?? "",
          firstName: data.firstName ?? null,
          lastName: data.lastName ?? null,
          avatarUrl: data.avatarUrl ?? null,
          managerId: data.managerId ?? null,
          country: data.country ?? null,
          workMode: (data.workMode as any) ?? null,
          joiningDate: data.joiningDate ?? new Date(),
          salary: data.salary ?? null,
          currency: data.currency ?? "SAR",
          phone: data.phone ?? null,
          address: data.address ?? null,
          workLocationId: data.workLocationId ?? null,
          requireGps: data.requireGps ?? false,
          mandatoryGps: data.mandatoryGps ?? false,
        },
        include: { 
          user: { select: { id: true, email: true, name: true, nameAr: true, avatar: true, isPlatformAdmin: true, platformRole: true, createdAt: true, updatedAt: true, memberships: { select: { role: true, status: true } } } },
          company: true, 
          branch: true, 
          department: true, 
          manager: true 
        },
      });
      await this.auditService.log({
        companyId: created.companyId ?? data.companyId,
        actorUserId: actorId ?? "system",
        action: "EMPLOYEE_CREATED",
        resourceType: "Employee",
        resourceId: created.id,
        after: this.employeeSnapshot(created),
      });
      return created;
    } catch (error: any) {
      if (error?.code === "P2002" || error?.message?.includes("Unique constraint")) {
        throw new BadRequestException("An employee record already exists for this user");
      }
      throw error;
    }
  }

  /**
   * Link a platform account that has no membership yet to this company.
   *
   * The hire dialog sends an email with no userId; when that email already has
   * an account (signed up before, or created by another flow) the account must
   * be attached instead of rejected. One transaction: seat check, membership
   * (reactivated when a stale one exists) and the employee row.
   */
  private async attachExistingUser(
    userId: string,
    companyId: string,
    actorId: string,
    data: any,
  ) {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId, deletedAt: null },
      select: { id: true, code: true },
    });
    if (!company) throw new NotFoundException("Company not found");

    const existingMembership = await this.prisma.companyMembership.findUnique({
      where: { userId },
    });
    if (existingMembership && existingMembership.companyId !== companyId) {
      throw new ConflictException(
        `An account with this email already belongs to another company`,
      );
    }

    const jobTitle = String(data.jobTitle ?? "").trim();
    if (!jobTitle) {
      throw new BadRequestException(
        "jobTitle is required to attach an employee",
      );
    }

    const employmentStatus = String(
      data.employmentStatus ?? data.status ?? "ONBOARDING",
    ).toUpperCase();
    const workMode = data.workMode
      ? String(data.workMode).toUpperCase()
      : undefined;
    const joiningDate = data.joiningDate
      ? new Date(data.joiningDate)
      : new Date();
    if (Number.isNaN(joiningDate.getTime())) {
      throw new BadRequestException("joiningDate is not a valid date");
    }

    let departmentId = data.departmentId;
    if (!departmentId && data.department) {
      const dept = await this.prisma.department.findFirst({
        where: { companyId, name: String(data.department), deletedAt: null },
        select: { id: true },
      });
      departmentId = dept?.id ?? undefined;
    }

    const requestedPermissions: string[] = Array.isArray(data.permissions)
      ? [
          ...new Set<string>(
            (data.permissions as unknown[])
              .map((p) => String(p).trim())
              .filter((p) => p.length > 0),
          ),
        ]
      : [];
    if (requestedPermissions.length > 0) {
      const unknown = requestedPermissions.filter(
        (p) => !(PERMISSION_ATOMS as readonly string[]).includes(p),
      );
      if (unknown.length > 0) {
        throw new BadRequestException(
          `Unknown permission(s): ${unknown.join(", ")}. Available: ${PERMISSION_ATOMS.join(", ")}`,
        );
      }
    }

    const employeeNumber = await this.nextEmployeeNumber(
      companyId,
      company.code,
    );
    const role = String(data.role ?? "EMPLOYEE").toUpperCase();

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        // Hiring takes a seat: checked here, under the company row lock.
        await this.entitlements.assertSeatAvailable(tx, companyId);
        if (existingMembership) {
          await tx.companyMembership.update({
            where: { id: existingMembership.id },
            data: {
              companyId,
              role: role as any,
              status: "ACTIVE",
              invitedByUserId: actorId,
              customPermissions: requestedPermissions,
            },
          });
        } else {
          await tx.companyMembership.create({
            data: {
              userId,
              companyId,
              role: role as any,
              status: "ACTIVE",
              invitedByUserId: actorId,
              customPermissions: requestedPermissions,
            },
          });
        }

        return tx.employee.create({
          data: {
            userId,
            companyId,
            employeeNumber,
            jobTitle,
            jobTitleAr: data.jobTitleAr ?? "",
            firstName: data.firstName ?? null,
            lastName: data.lastName ?? null,
            avatarUrl: data.avatarUrl ?? null,
            departmentId: departmentId ?? null,
            branchId: data.branchId ?? null,
            managerId: data.managerId ?? null,
            country: data.country ?? null,
            workMode: (workMode as any) ?? null,
            joiningDate,
            salary: data.salary ?? null,
            currency: data.currency ?? "SAR",
            phone: data.phone ?? null,
            address: data.address ?? null,
            workLocationId: data.workLocationId ?? null,
            requireGps: data.requireGps ?? false,
            mandatoryGps: data.mandatoryGps ?? false,
            workType: data.workType ?? null,
            attendanceCheckMode: String(
              data.attendanceCheckMode ?? "FLEXIBLE",
            ).toUpperCase() as any,
            allowRemoteTimer: data.allowRemoteTimer ?? false,
          },
          include: {
            user: {
              select: { id: true, email: true, name: true, nameAr: true },
            },
            department: true,
          },
        });
      });
      await this.auditService.record(companyId, actorId, {
        action: "EMPLOYEE_CREATED",
        resourceType: "Employee",
        resourceId: created.id,
        after: {
          email: data.email ?? null,
          employeeNumber: created.employeeNumber,
          userId,
          role,
        },
      });
      return created;
    } catch (error: any) {
      if (
        error?.code === "P2002" ||
        error?.message?.includes("Unique constraint")
      ) {
        throw new ConflictException(
          `${data.email ?? userId} is already an employee in this company`,
        );
      }
      throw error;
    }
  }

  async findAll(companyId: string) {
    return this.prisma.employee.findMany({
      where: { companyId, deletedAt: null },
      include: { 
        user: { select: { id: true, email: true, name: true, nameAr: true, avatar: true, isPlatformAdmin: true, platformRole: true, createdAt: true, updatedAt: true, memberships: { select: { role: true, status: true } } } },
        company: true, 
        branch: true, 
        department: true, 
        manager: true,
        workLocations: { include: { workLocation: true } }
      },
    });
  }

  async findOne(id: string, companyId: string) {
    const employee = await this.prisma.employee.findFirst({
      where: { id, companyId },
      include: { 
        user: { select: { id: true, email: true, name: true, nameAr: true, avatar: true, isPlatformAdmin: true, platformRole: true, createdAt: true, updatedAt: true, memberships: { select: { role: true, status: true } } } },
        company: true, 
        branch: true, 
        department: true, 
        manager: true,
        workLocations: { include: { workLocation: true } }
      },
    });
    if (!employee || employee.deletedAt) {
      throw new NotFoundException("Employee not found");
    }
    return employee;
  }

  async update(id: string, data: UpdateEmployeeDto, companyId: string, actorId?: string) {
    const employee = await this.prisma.employee.findFirst({
      where: { id, companyId },
    });
    if (!employee || employee.deletedAt) {
      throw new NotFoundException("Employee not found");
    }

    if (data.branchId) {
      const branch = await this.prisma.branch.findUnique({
        where: { id: data.branchId },
      });
      if (!branch || branch.companyId !== companyId || branch.deletedAt) {
        throw new BadRequestException("Branch does not belong to the employee company");
      }
    }

    if (data.managerId) {
      if (data.managerId === id) {
        throw new BadRequestException("Employee cannot be their own manager");
      }
      const manager = await this.prisma.employee.findFirst({
        where: { id: data.managerId, companyId, deletedAt: null },
      });
      if (!manager) {
        throw new BadRequestException("Manager does not belong to the employee company");
      }
    }

    const before = this.employeeSnapshot(employee);
    const updated = await this.prisma.employee.update({
      where: { id },
      data: {
        ...(data.jobTitle !== undefined && { jobTitle: data.jobTitle }),
        ...(data.jobTitleAr !== undefined && { jobTitleAr: data.jobTitleAr }),
        ...(data.firstName !== undefined && { firstName: data.firstName ?? null }),
        ...(data.lastName !== undefined && { lastName: data.lastName ?? null }),
        ...(data.avatarUrl !== undefined && { avatarUrl: data.avatarUrl ?? null }),
        ...(data.managerId !== undefined && { managerId: data.managerId ?? null }),
        ...(data.country !== undefined && { country: data.country ?? null }),
        ...(data.workMode !== undefined && { workMode: (data.workMode as any) ?? null }),
        ...(data.branchId !== undefined && { branchId: data.branchId ?? null }),
        ...(data.departmentId !== undefined && { departmentId: data.departmentId ?? null }),
        ...(data.employmentStatus !== undefined && { employmentStatus: data.employmentStatus as any }),
        ...(data.salary !== undefined && { salary: data.salary }),
        ...(data.currency !== undefined && { currency: data.currency }),
        ...(data.phone !== undefined && { phone: data.phone }),
        ...(data.address !== undefined && { address: data.address }),
      } as any,
    });
    await this.auditService.log({
      companyId,
      actorUserId: actorId ?? "system",
      action: "EMPLOYEE_UPDATED",
      resourceType: "Employee",
      resourceId: id,
      before,
      after: this.employeeSnapshot(updated),
    });
    return updated;
  }

  async remove(id: string, companyId: string, actorId?: string) {
    const employee = await this.prisma.employee.findFirst({
      where: { id, companyId },
    });
    if (!employee || employee.deletedAt) {
      throw new NotFoundException("Employee not found");
    }

    const removed = await this.prisma.employee.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
    await this.auditService.log({
      companyId,
      actorUserId: actorId ?? "system",
      action: "EMPLOYEE_DELETED",
      resourceType: "Employee",
      resourceId: id,
      before: this.employeeSnapshot(employee),
    });
    return removed;
  }

  async checkEmail(email: string, companyId: string) {
    if (!email || typeof email !== "string") {
      throw new BadRequestException("email query parameter is required");
    }
    const employees = await this.prisma.employee.findMany({
      where: { companyId, deletedAt: null },
      select: { user: { select: { email: true } } },
    });
    const needle = email.trim().toLowerCase();
    const exists = employees.some((e) => (e.user?.email ?? "").toLowerCase() === needle);
    // Distinguish "already an employee here" (isTaken) from "has a platform
    // account somewhere" (hasAccount) so the caller can route an existing user
    // to the assign-existing flow instead of re-inviting them.
    const user = await this.prisma.user.findFirst({
      where: { email: needle, deletedAt: null },
      select: { id: true },
    });
    return { email, exists, isTaken: exists, hasAccount: !!user };
  }
}

