import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Request,
} from "@nestjs/common";
import { IsString, IsOptional, IsEnum, IsBoolean, IsInt, Min, Max, IsUrl, IsDateString } from "class-validator";
import {
  ApiTags,
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiBody,
  ApiResponse,
  ApiOkResponse,
  ApiCreatedResponse,
  ApiProperty,
  ApiPropertyOptional,
  ApiExtraModels,
} from "@nestjs/swagger";
import {
  ApiSuccessEnvelopeDto,
  PaginatedApiSuccessEnvelopeDto,
  ApiErrorResponseDto,
} from "../common/dto/api-response.dto.js";
import { RoleSlug } from "@prisma/client";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard.js";
import { PermissionsGuard } from "../auth/guards/permissions.guard.js";
import { PlatformAdminGuard } from "./platform-admin.guard.js";
import { PlatformOnly } from "../auth/decorators/platform-only.decorator.js";
import { PrismaService } from "../common/prisma.service.js";
import { PlatformAuditService } from "./platform-audit.service.js";
import { PlatformAnalyticsService } from "./platform-analytics.service.js";
import { EntitlementService, planRank } from "../entitlements/entitlement.service.js";
import { CORE_MODULE_KEYS, isCoreModule, summarizePlan } from "../entitlements/entitlement-keys.js";
import { ResponseMessage } from "../common/decorators/response-message.decorator.js";
import { ReconciliationService } from "../reconciliation/reconciliation.service.js";
import { PlatformOpsService } from "./platform-ops.service.js";
import { PlatformJobsService } from "./platform-jobs.service.js";
import { PlatformPermissionGuard } from "./platform-permission.guard.js";
import { RequirePlatformPermission } from "./platform-permission.decorator.js";
import { PLATFORM_ROLES, ROLE_PERMISSIONS, PLATFORM_PERMISSIONS } from "./platform-permissions.js";
import { randomBytes } from "crypto";

// ---------------------------------------------------------------------------
// DTOs
// ---------------------------------------------------------------------------

export class ChangeCompanyStatusDto {
  @ApiProperty({
    description: "New tenant lifecycle status.",
    enum: ["ACTIVE", "SUSPENDED", "ARCHIVED", "PROVISIONING", "PENDING_SETUP"],
    example: "SUSPENDED",
  })
  @IsString()
  @IsEnum(["ACTIVE", "SUSPENDED", "ARCHIVED", "PROVISIONING", "PENDING_SETUP"])
  status!: "ACTIVE" | "SUSPENDED" | "ARCHIVED" | "PROVISIONING" | "PENDING_SETUP";
}

export class CreatePlanDto {
  @ApiProperty({ description: "Stable plan code (unique).", example: "pro" })
  @IsString()
  code!: string;

  @ApiProperty({ description: "Plan display name.", example: "Pro" })
  @IsString()
  name!: string;

  @ApiPropertyOptional({ description: "Arabic display name.", example: "احترافي" })
  @IsOptional()
  @IsString()
  nameAr?: string;

  @ApiPropertyOptional({ description: "Plan description.", example: "For growing teams" })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ description: "ISO currency code.", example: "SAR" })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional({ description: "Monthly price in minor units.", minimum: 0, example: 9900 })
  @IsOptional()
  @IsInt()
  @Min(0)
  priceMonthly?: number;

  @ApiPropertyOptional({ description: "Yearly price in minor units.", minimum: 0, example: 99000 })
  @IsOptional()
  @IsInt()
  @Min(0)
  priceYearly?: number;

  @ApiPropertyOptional({ description: "Maximum users included.", minimum: 1, example: 25 })
  @IsOptional()
  @IsInt()
  @Min(1)
  maxUsers?: number;

  @ApiPropertyOptional({ description: "Maximum branches included.", minimum: 1, example: 3 })
  @IsOptional()
  @IsInt()
  @Min(1)
  maxBranches?: number;

  @ApiPropertyOptional({ description: "Storage quota in MB.", minimum: 0, example: 10240 })
  @IsOptional()
  @IsInt()
  @Min(0)
  storageQuotaMb?: number;

  @ApiPropertyOptional({ description: "Trial length in days.", minimum: 1, example: 14 })
  @IsOptional()
  @IsInt()
  @Min(1)
  trialDays?: number;

  @ApiPropertyOptional({ description: "Whether the plan is publicly selectable.", example: true })
  @IsOptional()
  @IsBoolean()
  isPublic?: boolean;

  @ApiPropertyOptional({ description: "Whether the plan can be used.", example: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    description: "Catalog module keys included by default.",
    type: [String],
    example: ["crm", "hr"],
  })
  @IsOptional()
  @IsString({ each: true })
  moduleKeys?: string[];
}

export class UpdatePlanDto {
  @ApiPropertyOptional({ description: "Plan display name.", example: "Pro Plus" })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({ description: "Arabic display name.", example: "احترافي بلس" })
  @IsOptional()
  @IsString()
  nameAr?: string;

  @ApiPropertyOptional({ description: "Plan description.", example: "Plan for growing teams with advanced features" })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ description: "ISO currency code.", example: "SAR" })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional({ description: "Monthly price in minor units.", minimum: 0, example: 14900 })
  @IsOptional()
  @IsInt()
  @Min(0)
  priceMonthly?: number;

  @ApiPropertyOptional({ description: "Yearly price in minor units.", minimum: 0, example: 149000 })
  @IsOptional()
  @IsInt()
  @Min(0)
  priceYearly?: number;

  @ApiPropertyOptional({ description: "Maximum users included.", minimum: 1, example: 50 })
  @IsOptional()
  @IsInt()
  @Min(1)
  maxUsers?: number;

  @ApiPropertyOptional({ description: "Maximum branches included.", minimum: 1, example: 5 })
  @IsOptional()
  @IsInt()
  @Min(1)
  maxBranches?: number;

  @ApiPropertyOptional({ description: "Storage quota in MB.", minimum: 0, example: 20480 })
  @IsOptional()
  @IsInt()
  @Min(0)
  storageQuotaMb?: number;

  @ApiPropertyOptional({ description: "Trial length in days.", minimum: 1, example: 30 })
  @IsOptional()
  @IsInt()
  @Min(1)
  trialDays?: number;

  @ApiPropertyOptional({ description: "Whether the plan is publicly selectable.", example: true })
  @IsOptional()
  @IsBoolean()
  isPublic?: boolean;

  @ApiPropertyOptional({ description: "Whether the plan can be used.", example: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    description: "Catalog module keys to include on the plan (additive; core modules are always included and cannot be removed via this field).",
    type: [String],
    example: ["crm", "tasks", "hr_core", "finance", "projects"],
  })
  @IsOptional()
  @IsString({ each: true })
  moduleKeys?: string[];
}

export class ChangeSubscriptionDto {
  @ApiPropertyOptional({ description: "Target plan id (must be active)." })
  @IsOptional()
  @IsString()
  planId?: string;

  @ApiPropertyOptional({
    description: "New subscription status.",
    enum: ["TRIALING", "ACTIVE", "PAST_DUE", "GRACE_PERIOD", "SUSPENDED", "CANCELLED", "EXPIRED"],
    example: "ACTIVE",
  })
  @IsOptional()
  @IsEnum(["TRIALING", "ACTIVE", "PAST_DUE", "GRACE_PERIOD", "SUSPENDED", "CANCELLED", "EXPIRED"])
  status?: "TRIALING" | "ACTIVE" | "PAST_DUE" | "GRACE_PERIOD" | "SUSPENDED" | "CANCELLED" | "EXPIRED";

  @ApiPropertyOptional({ description: "Billing interval.", enum: ["MONTHLY", "YEARLY"], example: "MONTHLY" })
  @IsOptional()
  @IsEnum(["MONTHLY", "YEARLY"])
  billingInterval?: "MONTHLY" | "YEARLY";

  @ApiPropertyOptional({ description: "Reason recorded in subscription history." })
  @IsOptional()
  @IsString()
  reason?: string;
}

export class CreateSubscriptionDto {
  @ApiProperty({ description: "Target company id." })
  @IsString()
  companyId!: string;

  @ApiPropertyOptional({ description: "Target plan id." })
  @IsOptional()
  @IsString()
  planId?: string;

  @ApiPropertyOptional({ description: "Target plan code (e.g. STARTER).", example: "STARTER" })
  @IsOptional()
  @IsString()
  planCode?: string;

  @ApiPropertyOptional({
    description: "Initial subscription status.",
    enum: ["TRIALING", "ACTIVE", "PAST_DUE", "GRACE_PERIOD", "SUSPENDED", "CANCELLED", "EXPIRED"],
    example: "ACTIVE",
  })
  @IsOptional()
  @IsEnum(["TRIALING", "ACTIVE", "PAST_DUE", "GRACE_PERIOD", "SUSPENDED", "CANCELLED", "EXPIRED"])
  status?: "TRIALING" | "ACTIVE" | "PAST_DUE" | "GRACE_PERIOD" | "SUSPENDED" | "CANCELLED" | "EXPIRED";

  @ApiPropertyOptional({ description: "Billing interval.", enum: ["MONTHLY", "YEARLY"], example: "MONTHLY" })
  @IsOptional()
  @IsEnum(["MONTHLY", "YEARLY"])
  billingInterval?: "MONTHLY" | "YEARLY";

  @ApiPropertyOptional({ description: "ISO period end override." })
  @IsOptional()
  @IsDateString()
  currentPeriodEnd?: string;

  @ApiPropertyOptional({ description: "Reason recorded in subscription history." })
  @IsOptional()
  @IsString()
  reason?: string;
}

export class ChangePlanActionDto {
  @ApiPropertyOptional({ description: "Target plan id." })
  @IsOptional()
  @IsString()
  planId?: string;

  @ApiPropertyOptional({ description: "Target plan code.", example: "PRO" })
  @IsOptional()
  @IsString()
  planCode?: string;

  @ApiPropertyOptional({ description: "Billing interval.", enum: ["MONTHLY", "YEARLY"], example: "MONTHLY" })
  @IsOptional()
  @IsEnum(["MONTHLY", "YEARLY"])
  billingInterval?: "MONTHLY" | "YEARLY";

  @ApiPropertyOptional({ description: "Reason recorded in subscription history." })
  @IsOptional()
  @IsString()
  reason?: string;
}

export class RenewSubscriptionActionDto {
  @ApiPropertyOptional({ description: "Billing interval.", enum: ["MONTHLY", "YEARLY"], example: "MONTHLY" })
  @IsOptional()
  @IsEnum(["MONTHLY", "YEARLY"])
  billingInterval?: "MONTHLY" | "YEARLY";

  @ApiPropertyOptional({ description: "Number of billing periods to extend (1-12).", minimum: 1, maximum: 12, example: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(12)
  periods?: number;

  @ApiPropertyOptional({ description: "Reason recorded in subscription history." })
  @IsOptional()
  @IsString()
  reason?: string;
}

export class SubscriptionReasonDto {
  @ApiPropertyOptional({ description: "Reason recorded in subscription history / audit." })
  @IsOptional()
  @IsString()
  reason?: string;
}

export class ValidatePlanChangeDto {
  @ApiPropertyOptional({ description: "Target plan id to validate against current usage." })
  @IsOptional()
  @IsString()
  planId?: string;

  @ApiPropertyOptional({ description: "Target plan code." })
  @IsOptional()
  @IsString()
  planCode?: string;

  @ApiPropertyOptional({ description: "Proposed maxUsers to validate." })
  @IsOptional()
  @IsInt()
  @Min(0)
  maxUsers?: number;

  @ApiPropertyOptional({ description: "Proposed maxBranches to validate." })
  @IsOptional()
  @IsInt()
  @Min(0)
  maxBranches?: number;

  @ApiPropertyOptional({ description: "Proposed storageQuotaMb to validate." })
  @IsOptional()
  @IsInt()
  @Min(0)
  storageQuotaMb?: number;

  @ApiPropertyOptional({ description: "Optional reason." })
  @IsOptional()
  @IsString()
  reason?: string;
}

export class UpsertModuleDto {
  @ApiProperty({ description: "Stable catalog module key (unique).", example: "crm" })
  @IsString()
  key!: string;

  @ApiProperty({ description: "Module display name.", example: "CRM" })
  @IsString()
  name!: string;

  @ApiPropertyOptional({ description: "Arabic display name.", example: "إدارة العملاء" })
  @IsOptional()
  @IsString()
  nameAr?: string;

  @ApiPropertyOptional({ description: "Module description." })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ description: "Catalog category.", example: "CORE" })
  @IsOptional()
  @IsString()
  category?: string;

  @ApiPropertyOptional({ description: "Optional icon token." })
  @IsOptional()
  @IsString()
  icon?: string;

  @ApiPropertyOptional({ description: "Whether the module is globally active.", example: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ToggleCompanyModuleDto {
  @ApiProperty({ description: "Requested activation state (route path also encodes enable/disable).", example: true })
  @IsBoolean()
  isEnabled!: boolean;
}

export class PlatformOverrideDto {
  @ApiProperty({ description: "Target company id.", example: "cmp_abc123def456" })
  @IsString()
  companyId!: string;

  @ApiProperty({ description: "Catalog module key.", example: "crm" })
  @IsString()
  moduleKey!: string;

  @ApiProperty({ description: "Grant or deny the module for the company.", enum: ["GRANT", "DENY"], example: "GRANT" })
  @IsEnum(["GRANT", "DENY"])
  overrideType!: "GRANT" | "DENY";

  @ApiPropertyOptional({ description: "Reason recorded in audit log.", example: "Granted CRM module for enterprise trial" })
  @IsOptional()
  @IsString()
  reason?: string;

  @ApiPropertyOptional({ description: "ISO expiry timestamp; empty means no expiry.", example: "2027-12-31T23:59:59Z" })
  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}

export class ChangeUserStatusDto {
  @ApiProperty({ description: "Tenant membership status.", enum: ["ACTIVE", "SUSPENDED", "REMOVED"], example: "SUSPENDED" })
  @IsEnum(["ACTIVE", "SUSPENDED", "REMOVED"])
  status!: "ACTIVE" | "SUSPENDED" | "REMOVED";
}

export class ChangeUserRoleDto {
  @ApiProperty({
    description: "Tenant role slug.",
    enum: ["PLATFORM_ADMIN", "SUPER_ADMIN", "ADMIN", "MANAGER", "GLOBAL_HR_MANAGER", "EMPLOYEE", "VIEWER"],
    example: "MANAGER",
  })
  @IsEnum(RoleSlug)
  role!: RoleSlug;
}

export class StartImpersonationDto {
  @ApiProperty({ description: "Company to impersonate." })
  @IsString()
  companyId!: string;

  @ApiPropertyOptional({ description: "Optional target tenant user." })
  @IsOptional()
  @IsString()
  targetUserId?: string;

  @ApiProperty({ description: "Mandatory reason (min 3 characters), recorded in audit log.", minLength: 3, example: "Support ticket investigation" })
  @IsString()
  reason!: string;
}

export class ChangeStaffRoleDto {
  @ApiProperty({
    description: "Platform role slug.",
    enum: ["SUPER_ADMIN", "PLATFORM_ADMIN", "AUDITOR", "SUPPORT", "BILLING_ADMIN", "OPERATIONS_ADMIN"],
    example: "SUPPORT",
  })
  @IsString()
  role!: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function normalizePlan(plan: any): any {
  if (!plan || typeof plan !== "object") return plan;
  const { limits, capabilities } = summarizePlan(plan);
  return { ...plan, limits, capabilities };
}

function actorOf(req: any): { actorId: string; actorEmail: string; ip: string; ua: string } {
  const user = req.user ?? {};
  return {
    actorId: user.id ?? user.userId ?? "system",
    actorEmail: user.email ?? "",
    ip: req.ip ?? req.headers["x-forwarded-for"] ?? null,
    ua: req.headers["user-agent"] ?? null,
  };
}

async function audit(
  prisma: PrismaService,
  auditService: PlatformAuditService,
  actor: { actorId: string; actorEmail: string; ip: string; ua: string },
  action: string,
  category: string,
  targetEntity: string,
  targetId: string | null,
  targetTenant: string | null,
  details?: Record<string, unknown>,
) {
  await auditService.record({
    actorId: actor.actorId,
    actorEmail: actor.actorEmail,
    action,
    category,
    targetEntity,
    targetId,
    targetTenant,
    correlationId: undefined,
    ipAddress: actor.ip,
    userAgent: actor.ua,
    details,
  });
}

// ---------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------

@UseGuards(JwtAuthGuard, PlatformAdminGuard, PermissionsGuard, PlatformPermissionGuard)
@ApiTags("Platform")
@ApiBearerAuth("bearer")
@ApiExtraModels(ApiSuccessEnvelopeDto, PaginatedApiSuccessEnvelopeDto, ApiErrorResponseDto)
@Controller("platform")
export class PlatformController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: PlatformAuditService,
    private readonly analytics: PlatformAnalyticsService,
    private readonly entitlements: EntitlementService,
    private readonly reconciliation: ReconciliationService,
    private readonly ops: PlatformOpsService,
    private readonly jobs: PlatformJobsService,
  ) {}

  // =========================================================================
  // Analytics / Operational Intelligence
  // =========================================================================

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Platform Operations")
  @ApiOperation({ summary: "Get platform analytics overview", description: "Get platform analytics overview. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only." })
  @ApiQuery({ name: "from", required: false, type: String, description: "ISO date lower bound" })
  @ApiQuery({ name: "to", required: false, type: String, description: "ISO date upper bound" })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto })
  @Get("analytics")
  async getAnalytics(@Query("from") from?: string, @Query("to") to?: string) {
    return this.analytics.getOverview(
      from ? new Date(from) : undefined,
      to ? new Date(to) : undefined,
    );
  }

  // =========================================================================
  // Companies / Tenants
  // =========================================================================

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Tenants")
  @ApiOperation({ summary: "List companies (tenants)", description: "List companies (tenants). Authentication: Bearer JWT (platform staff only). Base platform-admin gate only." })
  @ApiQuery({ name: "page", required: false, type: Number, description: "1-based page number (default 1)" })
  @ApiQuery({ name: "limit", required: false, type: Number, description: "Page size, capped at 100 (default 20)" })
  @ApiQuery({ name: "search", required: false, type: String, description: "Case-insensitive text search" })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: PaginatedApiSuccessEnvelopeDto })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto })
  @Get("companies")
  async listCompanies(@Request() req: any, @Query("page") page = "1", @Query("limit") limit = "20", @Query("search") search?: string) {
    const actor = actorOf(req);
    const p = Math.max(1, parseInt(page, 10) || 1);
    const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const where: any = search ? { name: { contains: search, mode: "insensitive" } } : {};
    const [items, total] = await Promise.all([
      this.prisma.company.findMany({
        where,
        skip: (p - 1) * l,
        take: l,
        orderBy: { createdAt: "desc" },
        include: {
          _count: { select: { memberships: true, branches: true } },
          subscription: { include: { plan: true } },
        },
      }),
      this.prisma.company.count({ where }),
    ]);
    await audit(this.prisma, this.audit, actor, "COMPANY_LIST", "PLATFORM_ADMIN", "Company", null, null, { count: items.length, search });
    return { items, total, page: p, limit: l };
  }

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Global Users")
  @ApiOperation({ summary: "List global users", description: "List global users. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only." })
  @ApiQuery({ name: "page", required: false, type: Number, description: "1-based page number (default 1)" })
  @ApiQuery({ name: "limit", required: false, type: Number, description: "Page size, capped at 100 (default 20)" })
  @ApiQuery({ name: "search", required: false, type: String, description: "Case-insensitive text search" })
  @ApiQuery({ name: "role", required: false, type: String, description: "Filter by role slug" })
  @ApiQuery({ name: "status", required: false, type: String, description: "Filter by status" })
  @ApiQuery({ name: "companyId", required: false, type: String, description: "Filter by company id" })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: PaginatedApiSuccessEnvelopeDto })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto })
  @Get("users")
  async listUsers(
    @Query("page") page = "1",
    @Query("limit") limit = "20",
    @Query("search") search?: string,
    @Query("role") role?: string,
    @Query("status") status?: string,
    @Query("companyId") companyId?: string,
  ) {
    const p = Math.max(1, parseInt(page, 10) || 1);
    const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));

    // Build the membership filter (role / status / company) incrementally.
    const membershipSome: Record<string, unknown> = {};
    if (role) membershipSome.role = role as any;
    if (status) membershipSome.status = status.toUpperCase();
    if (companyId) membershipSome.companyId = companyId;

    const where: any = { deletedAt: null };
    if (search) {
      where.OR = [
        { name: { contains: search, mode: "insensitive" } },
        { email: { contains: search, mode: "insensitive" } },
      ];
    }
    if (Object.keys(membershipSome).length > 0) {
      where.memberships = { some: membershipSome };
    }

    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        skip: (p - 1) * l,
        take: l,
        select: {
          id: true,
          email: true,
          name: true,
          nameAr: true,
          avatar: true,
          isPlatformAdmin: true,
          createdAt: true,
          memberships: {
            select: {
              role: true,
              status: true,
              company: { select: { id: true, name: true } },
            },
          },
        },
        orderBy: { createdAt: "desc" },
      }),
      this.prisma.user.count({ where }),
    ]);

    const items = rows.map((user) => {
      const membership = user.memberships[0];
      return {
        id: user.id,
        email: user.email,
        name: user.name,
        nameAr: user.nameAr,
        avatar: user.avatar,
        role: membership?.role ?? (user.isPlatformAdmin ? "PLATFORM_ADMIN" : "VIEWER"),
        companyId: membership?.company.id ?? "",
        companyName: membership?.company.name ?? "",
        isPlatformAdmin: user.isPlatformAdmin,
        status: membership?.status === "ACTIVE" || !membership ? "active" : "suspended",
        createdAt: user.createdAt,
      };
    });

    return { items, total, page: p, limit: l };
  }

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Tenants")
  @ApiOperation({ summary: "Get company details", description: "Get company details. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only." })
  @ApiParam({ name: "id", description: "Resource identifier", type: String })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: "Referenced resource not found", type: ApiErrorResponseDto })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto })
  @Get("companies/:id")
  async getCompany(@Request() req: any, @Param("id") id: string) {
    const actor = actorOf(req);
    const company = await this.prisma.company.findUnique({
      where: { id },
      include: {
        branches: true,
        memberships: { include: { user: { select: { id: true, email: true, name: true, nameAr: true, isPlatformAdmin: true } } } },
        subscription: { include: { plan: { include: { entitlements: true } } } },
        companyModules: true,
        platformOverrides: true,
      },
    });
    if (!company) {
      throw new NotFoundException("Company not found");
    }
    await audit(this.prisma, this.audit, actor, "COMPANY_VIEW", "TENANT_LIFECYCLE", "Company", id, company.id, {});
    return company;
  }

  @PlatformOnly()
  @RequirePlatformPermission("companies.write")
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Tenants")
  @ApiOperation({ summary: "Change company lifecycle status", description: "Change company lifecycle status. Authentication: Bearer JWT (platform staff only). Required permission: companies.write." })
  @ApiParam({ name: "id", description: "Resource identifier", type: String, example: "cmp_abc123def456" })
  @ApiBody({ type: ChangeCompanyStatusDto, required: true, schema: { example: { status: "SUSPENDED" } } })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto, schema: { example: { data: { id: "cmp_abc123def456", status: "SUSPENDED", subscription: { plan: { code: "STARTER" } } }, message: "Company status updated" } } })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto, schema: { example: { statusCode: 400, message: "Validation failed", errors: { status: ["status must be one of the following values: ACTIVE, SUSPENDED, ARCHIVED, PROVISIONING, PENDING_SETUP"] } } } })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto, schema: { example: { statusCode: 401, message: "Missing/invalid bearer token" } } })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto, schema: { example: { statusCode: 403, message: "Not platform staff or missing required permission" } } })
  @ApiResponse({ status: 404, description: "Referenced resource not found", type: ApiErrorResponseDto, schema: { example: { statusCode: 404, message: "Company not found" } } })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto, schema: { example: { statusCode: 500, message: "Unexpected server error" } } })
  @Patch("companies/:id/status")
  async changeCompanyStatus(@Request() req: any, @Param("id") id: string, @Body() body: ChangeCompanyStatusDto) {
    const actor = actorOf(req);
    const company = await this.prisma.company.findUnique({ where: { id } });
    if (!company) {
      throw new NotFoundException("Company not found");
    }

    const updated = await this.prisma.company.update({
      where: { id },
      data: { status: body.status },
      include: { subscription: { include: { plan: true } } },
    });

    await audit(this.prisma, this.audit, actor, "COMPANY_STATUS_CHANGED", "TENANT_LIFECYCLE", "Company", id, company.id, {
      previousStatus: company.status,
      newStatus: body.status,
    });
    return updated;
  }

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Entitlements")
  @ApiOperation({ summary: "Inspect a company's effective entitlements", description: "Inspect a company's effective entitlements. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only." })
  @ApiParam({ name: "id", description: "Resource identifier", type: String })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: "Referenced resource not found", type: ApiErrorResponseDto })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto })
  @Get("companies/:id/entitlements")
  async getCompanyEntitlements(@Request() req: any, @Param("id") id: string) {
    const actor = actorOf(req);
    const company = await this.prisma.company.findUnique({ where: { id } });
    if (!company) {
      throw new NotFoundException("Company not found");
    }
    const ents = await this.entitlements.getMyEntitlements(id);
    await audit(this.prisma, this.audit, actor, "ENTITLEMENT_INSPECT", "ENTITLEMENT", "Company", id, id, {});
    return { companyId: id, companyStatus: company.status, ...ents };
  }

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Entitlements")
  @ApiOperation({ summary: "Run entitlement reconciliation (dry-run by default)", description: "Run entitlement reconciliation (dry-run by default). Authentication: Bearer JWT (platform staff only). Base platform-admin gate only." })
  @ApiParam({ name: "companyId", description: "Company (tenant) identifier", type: String })
  @ApiQuery({ name: "apply", required: false, type: String, description: "Set to true to apply reconciliation instead of dry-run" })
  @ApiCreatedResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: "Referenced resource not found", type: ApiErrorResponseDto })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto })
  @Post("reconciliation/:companyId")
  async reconcileCompany(@Request() req: any, @Param("companyId") companyId: string, @Query("apply") apply = "false") {
    const actor = actorOf(req);
    const company = await this.prisma.company.findUnique({ where: { id: companyId } });
    if (!company) {
      throw new NotFoundException("Company not found");
    }

    const doApply = apply === "true";
    const result = doApply
      ? await this.reconciliation.apply(companyId, false)
      : await this.reconciliation.dryRun(companyId);

    await audit(this.prisma, this.audit, actor, `RECONCILIATION_${doApply ? "APPLY" : "DRY_RUN"}`, "ENTITLEMENT", "Company", companyId, companyId, {
      mode: doApply ? "APPLY" : "DRY_RUN",
      result,
    });
    return result;
  }

  // =========================================================================
  // Plans
  // =========================================================================

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Plans")
  @ApiOperation({ summary: "List subscription plans", description: "List subscription plans. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only. Returns HTTP 201 (NestJS default for POST)." })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto })
  @Get("plans")
  @ResponseMessage("Plans listed")
  async listPlans() {
    const plans = await this.prisma.subscriptionPlan.findMany({
      include: { entitlements: true, _count: { select: { subscriptions: true } } },
      orderBy: { createdAt: "desc" },
    });
    return plans.map((p) => normalizePlan(p));
  }

  @PlatformOnly()
  @RequirePlatformPermission("plans.read")
  @ApiTags("Platform", "Plans")
  @ApiOperation({ summary: "Get subscription plan details", description: "Get a plan by id or code with normalized limits and capabilities (core modules guaranteed). Authentication: Bearer JWT (platform staff only). Required permission: plans.read." })
  @ApiParam({ name: "id", description: "Plan id or plan code", type: String })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: "Plan not found", type: ApiErrorResponseDto })
  @Get("plans/:id")
  @ResponseMessage("Plan retrieved")
  async getPlan(@Param("id") id: string) {
    const plan = await this.prisma.subscriptionPlan.findFirst({
      where: { OR: [{ id }, { code: id }, { code: id.toUpperCase() }] },
      include: { entitlements: true, _count: { select: { subscriptions: true } } },
    });
    if (!plan) throw new NotFoundException("Plan not found");
    return normalizePlan(plan);
  }

  @PlatformOnly()
  @RequirePlatformPermission("plans.read")
  @ApiTags("Platform", "Plans")
  @ApiOperation({ summary: "Retrieve plan limits and capabilities", description: "Resolved usage limits (UNSET/UNLIMITED/LIMITED) and capabilities; core modules are guaranteed on every plan. Authentication: Bearer JWT (platform staff only). Required permission: plans.read." })
  @ApiParam({ name: "id", description: "Plan id or plan code", type: String })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: "Plan not found", type: ApiErrorResponseDto })
  @Get("plans/:id/limits")
  @ResponseMessage("Plan limits retrieved")
  async getPlanLimits(@Param("id") id: string) {
    const plan = await this.prisma.subscriptionPlan.findFirst({
      where: { OR: [{ id }, { code: id }, { code: id.toUpperCase() }] },
      include: { entitlements: true },
    });
    if (!plan) throw new NotFoundException("Plan not found");
    const { limits, capabilities } = summarizePlan(plan);
    return {
      planId: plan.id,
      planCode: plan.code,
      limits,
      quotas: {
        maxUsers: plan.maxUsers,
        maxBranches: plan.maxBranches,
        storageQuotaMb: plan.storageQuotaMb,
        trialDays: plan.trialDays,
      },
      capabilities,
      coreModules: [...CORE_MODULE_KEYS],
    };
  }

  @PlatformOnly()
  @RequirePlatformPermission("plans.write")
  @ApiTags("Platform", "Plans")
  @ApiOperation({ summary: "Validate a plan change without persisting", description: "Validates proposed limits / target plan against current usage of subscribed companies. Authentication: Bearer JWT (platform staff only). Required permission: plans.write." })
  @ApiParam({ name: "id", description: "Plan id or code (for target-plan validation, the body planId/planCode takes precedence)", type: String })
  @ApiBody({ type: ValidatePlanChangeDto, required: false })
  @ApiCreatedResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: "Plan not found", type: ApiErrorResponseDto })
  @Post("plans/:id/validate-change")
  @ResponseMessage("Plan change validated")
  async validatePlanChange(@Param("id") id: string, @Body() body: ValidatePlanChangeDto) {
    const plan = await this.prisma.subscriptionPlan.findFirst({
      where: { OR: [{ id }, { code: id }, { code: id.toUpperCase() }] },
      include: { entitlements: true, _count: { select: { subscriptions: true } } },
    });
    if (!plan) throw new NotFoundException("Plan not found");
    const errors: string[] = [];
    const warnings: string[] = [];

    if (body.maxUsers !== undefined && body.maxUsers < 0) errors.push("maxUsers must be >= 0");
    if (body.maxBranches !== undefined && body.maxBranches < 0) errors.push("maxBranches must be >= 0");
    if (body.storageQuotaMb !== undefined && body.storageQuotaMb < 0) errors.push("storageQuotaMb must be >= 0");

    // Usage of companies currently subscribed to this plan.
    const subscribedCompanyIds = (
      await this.prisma.subscription.findMany({
        where: { planId: plan.id },
        select: { companyId: true },
      })
    ).map((s) => s.companyId);
    if (subscribedCompanyIds.length > 0) {
      const [users, branches] = await Promise.all([
        this.prisma.companyMembership.count({ where: { companyId: { in: subscribedCompanyIds } } }),
        this.prisma.branch.count({ where: { companyId: { in: subscribedCompanyIds }, deletedAt: null } }),
      ]);
      const proposedUsers = body.maxUsers ?? plan.maxUsers;
      const proposedBranches = body.maxBranches ?? plan.maxBranches;
      if (proposedUsers > 0 && users > proposedUsers) {
        warnings.push(`Proposed maxUsers (${proposedUsers}) is below current subscribed usage (${users} users across ${subscribedCompanyIds.length} companies)`);
      }
      if (proposedBranches > 0 && branches > proposedBranches) {
        warnings.push(`Proposed maxBranches (${proposedBranches}) is below current subscribed usage (${branches} branches)`);
      }
    }

    if (body.planId || body.planCode) {
      const target = await this.prisma.subscriptionPlan.findFirst({
        where: {
          OR: [
            ...(body.planId ? [{ id: body.planId }] : []),
            ...(body.planCode ? [{ code: body.planCode }, { code: body.planCode.toUpperCase() }] : []),
          ],
        },
      });
      if (!target) errors.push("Target plan not found");
      else if (!target.isActive) errors.push("Target plan is not active");
      else if (target.id === plan.id) warnings.push("Target plan is the same as the current plan");
    }

    const { limits, capabilities } = summarizePlan(plan);
    return {
      valid: errors.length === 0,
      errors,
      warnings,
      planId: plan.id,
      planCode: plan.code,
      coreModulesGuaranteed: [...CORE_MODULE_KEYS],
      limits,
      capabilities,
    };
  }

  @PlatformOnly()
  @RequirePlatformPermission("plans.write")
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Plans")
  @ApiOperation({ summary: "Create a subscription plan", description: "Create a subscription plan. Authentication: Bearer JWT (platform staff only). Required permission: plans.write." })
  @ApiBody({ type: CreatePlanDto, required: true, schema: { example: { code: "pro", name: "Pro", nameAr: "احترافي", description: "For growing teams", currency: "SAR", priceMonthly: 9900, priceYearly: 99000, maxUsers: 25, maxBranches: 3, storageQuotaMb: 10240, trialDays: 14, isPublic: true, isActive: true, moduleKeys: ["crm", "tasks", "hr_core"] } } })
  @ApiCreatedResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto, schema: { example: { data: { id: "plan_xyz789", code: "pro", name: "Pro", nameAr: "احترافي", description: "For growing teams", currency: "SAR", priceMonthly: 9900, priceYearly: 99000, maxUsers: 25, maxBranches: 3, storageQuotaMb: 10240, trialDays: 14, isPublic: true, isActive: true, entitlements: [{ moduleKey: "crm", isIncluded: true }, { moduleKey: "tasks", isIncluded: true }, { moduleKey: "hr_core", isIncluded: true }] }, message: "Plan created" } } })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto, schema: { example: { statusCode: 400, message: "Plan with code \"pro\" already exists" } } })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto, schema: { example: { statusCode: 401, message: "Missing/invalid bearer token" } } })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto, schema: { example: { statusCode: 403, message: "Not platform staff or missing required permission" } } })
  @ApiResponse({ status: 409, description: "Conflict with current state", type: ApiErrorResponseDto, schema: { example: { statusCode: 409, message: "Plan code already exists" } } })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto, schema: { example: { statusCode: 500, message: "Unexpected server error" } } })
  @Post("plans")
  async createPlan(@Request() req: any, @Body() body: CreatePlanDto) {
    const actor = actorOf(req);

    const existing = await this.prisma.subscriptionPlan.findUnique({ where: { code: body.code } });
    if (existing) {
      throw new BadRequestException(`Plan with code "${body.code}" already exists`);
    }

    // D2: every plan includes all core modules. Stored rows are created for
    // catalogued keys (FK safety); calculation enforces core regardless.
    const requestedKeys = [...new Set([...CORE_MODULE_KEYS, ...(body.moduleKeys ?? [])])];
    let keysToCreate = requestedKeys;
    try {
      const catalog: any =
        typeof (this.prisma as any).moduleCatalog?.findMany === "function"
          ? await this.prisma.moduleCatalog.findMany({
              where: { key: { in: requestedKeys } },
              select: { key: true },
            })
          : null;
      if (Array.isArray(catalog)) {
        const present = new Set(catalog.map((m: any) => m.key));
        const missingRequested = (body.moduleKeys ?? []).filter((k) => !present.has(k));
        if (missingRequested.length > 0 && (body.moduleKeys?.length ?? 0) > 0) {
          // Only reject explicitly requested unknown keys when the catalog
          // actually responded with rows; an empty catalog falls back below.
          if (present.size > 0) {
            throw new BadRequestException(`Module(s) not found in catalog: ${missingRequested.join(", ")}`);
          }
        }
        keysToCreate = requestedKeys.filter((k) => present.has(k));
      }
    } catch (e) {
      if (e instanceof BadRequestException) throw e;
      keysToCreate = requestedKeys;
    }

    const plan = await this.prisma.subscriptionPlan.create({
      data: {
        code: body.code,
        name: body.name,
        nameAr: body.nameAr ?? "",
        description: body.description ?? "",
        currency: body.currency ?? "SAR",
        priceMonthly: body.priceMonthly ?? 0,
        priceYearly: body.priceYearly ?? 0,
        maxUsers: body.maxUsers ?? 10,
        maxBranches: body.maxBranches ?? 2,
        storageQuotaMb: body.storageQuotaMb ?? 10240,
        trialDays: body.trialDays ?? 14,
        isPublic: body.isPublic ?? true,
        isActive: body.isActive ?? true,
        entitlements: keysToCreate.length
          ? {
              create: keysToCreate.map((mk) => ({ moduleKey: mk, isIncluded: true })),
            }
          : undefined,
      },
      include: { entitlements: true },
    });

    await audit(this.prisma, this.audit, actor, "PLAN_CREATED", "SUBSCRIPTION", "SubscriptionPlan", plan.id, null, {
      code: plan.code,
      name: plan.name,
      moduleKeys: body.moduleKeys,
    });
    return plan;
  }

  @PlatformOnly()
  @RequirePlatformPermission("plans.write")
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Plans")
  @ApiOperation({ summary: "Update a subscription plan", description: "Update a subscription plan. Authentication: Bearer JWT (platform staff only). Required permission: plans.write." })
  @ApiParam({ name: "id", description: "Resource identifier", type: String, example: "plan_xyz789" })
  @ApiBody({ type: UpdatePlanDto, required: true, schema: { example: { name: "Pro Plus", priceMonthly: 14900, priceYearly: 149000, maxUsers: 50, isActive: true } } })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto, schema: { example: { data: { id: "plan_xyz789", code: "pro", name: "Pro Plus", priceMonthly: 14900, priceYearly: 149000, maxUsers: 50, isActive: true, entitlements: [] }, message: "Plan updated" } } })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto, schema: { example: { statusCode: 400, message: "Validation failed" } } })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto, schema: { example: { statusCode: 401, message: "Missing/invalid bearer token" } } })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto, schema: { example: { statusCode: 403, message: "Not platform staff or missing required permission" } } })
  @ApiResponse({ status: 404, description: "Referenced resource not found", type: ApiErrorResponseDto, schema: { example: { statusCode: 404, message: "Plan not found" } } })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto, schema: { example: { statusCode: 500, message: "Unexpected server error" } } })
  @Put("plans/:id")
  async updatePlan(@Request() req: any, @Param("id") id: string, @Body() body: UpdatePlanDto) {
    const actor = actorOf(req);
    const plan = await this.prisma.subscriptionPlan.findUnique({ where: { id } });
    if (!plan) {
      throw new NotFoundException("Plan not found");
    }

    const updated = await this.prisma.subscriptionPlan.update({
      where: { id },
      data: {
        ...(body.name !== undefined && { name: body.name }),
        ...(body.nameAr !== undefined && { nameAr: body.nameAr }),
        ...(body.description !== undefined && { description: body.description }),
        ...(body.currency !== undefined && { currency: body.currency }),
        ...(body.priceMonthly !== undefined && { priceMonthly: body.priceMonthly }),
        ...(body.priceYearly !== undefined && { priceYearly: body.priceYearly }),
        ...(body.maxUsers !== undefined && { maxUsers: body.maxUsers }),
        ...(body.maxBranches !== undefined && { maxBranches: body.maxBranches }),
        ...(body.storageQuotaMb !== undefined && { storageQuotaMb: body.storageQuotaMb }),
        ...(body.trialDays !== undefined && { trialDays: body.trialDays }),
        ...(body.isPublic !== undefined && { isPublic: body.isPublic }),
        ...(body.isActive !== undefined && { isActive: body.isActive }),
      },
      include: { entitlements: true },
    });

    await audit(this.prisma, this.audit, actor, "PLAN_UPDATED", "SUBSCRIPTION", "SubscriptionPlan", id, null, {
      previousCode: plan.code,
      changes: body,
    });
    return updated;
  }

  @PlatformOnly()
  @RequirePlatformPermission("plans.write")
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Plans")
  @ApiOperation({ summary: "Delete an unused subscription plan", description: "Delete an unused subscription plan. Authentication: Bearer JWT (platform staff only). Required permission: plans.write." })
  @ApiParam({ name: "id", description: "Resource identifier", type: String, example: "plan_xyz789" })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto, schema: { example: { data: { removed: true, code: "pro" }, message: "Plan deleted" } } })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto, schema: { example: { statusCode: 400, message: "Cannot delete a plan that has active subscriptions" } } })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto, schema: { example: { statusCode: 401, message: "Missing/invalid bearer token" } } })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto, schema: { example: { statusCode: 403, message: "Not platform staff or missing required permission" } } })
  @ApiResponse({ status: 404, description: "Referenced resource not found", type: ApiErrorResponseDto, schema: { example: { statusCode: 404, message: "Plan not found" } } })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto, schema: { example: { statusCode: 500, message: "Unexpected server error" } } })
  @Delete("plans/:id")
  async deletePlan(@Request() req: any, @Param("id") id: string) {
    const actor = actorOf(req);
    const plan = await this.prisma.subscriptionPlan.findUnique({
      where: { id },
      include: { subscriptions: true, entitlements: true },
    });
    if (!plan) {
      throw new NotFoundException("Plan not found");
    }
    if (plan.subscriptions && plan.subscriptions.length > 0) {
      throw new BadRequestException("Cannot delete a plan that has active subscriptions");
    }

    await this.prisma.subscriptionPlan.delete({ where: { id } });
    await audit(this.prisma, this.audit, actor, "PLAN_DELETED", "SUBSCRIPTION", "SubscriptionPlan", id, null, { code: plan.code });
    return { removed: true, code: plan.code };
  }

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Plans")
  @ApiOperation({ summary: "Add or enable a module entitlement on a plan", description: "Add or enable a module entitlement on a plan. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only." })
  @ApiParam({ name: "planId", description: "Subscription plan identifier", type: String, example: "plan_xyz789" })
  @ApiParam({ name: "moduleKey", description: "Module catalog key", type: String, example: "finance" })
  @ApiCreatedResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto, schema: { example: { data: { id: "ent_abc123", planId: "plan_xyz789", moduleKey: "finance", isIncluded: true }, message: "Entitlement added" } } })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto, schema: { example: { statusCode: 400, message: "Validation failed" } } })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto, schema: { example: { statusCode: 401, message: "Missing/invalid bearer token" } } })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto, schema: { example: { statusCode: 403, message: "Not platform staff or missing required permission" } } })
  @ApiResponse({ status: 404, description: "Referenced resource not found", type: ApiErrorResponseDto, schema: { example: { statusCode: 404, message: "Plan not found" } } })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto, schema: { example: { statusCode: 500, message: "Unexpected server error" } } })
  @Post("plans/:planId/entitlements/:moduleKey")
  async addPlanEntitlement(@Request() req: any, @Param("planId") planId: string, @Param("moduleKey") moduleKey: string) {
    const actor = actorOf(req);
    const plan = await this.prisma.subscriptionPlan.findUnique({ where: { id: planId } });
    if (!plan) {
      throw new NotFoundException("Plan not found");
    }
    const module = await this.prisma.moduleCatalog.findUnique({ where: { key: moduleKey } });
    if (!module) {
      throw new NotFoundException("Module not found in catalog");
    }

    const entitlement = await this.prisma.planEntitlement.upsert({
      where: { planId_moduleKey: { planId, moduleKey } },
      create: { planId, moduleKey, isIncluded: true },
      update: { isIncluded: true },
    });
    await audit(this.prisma, this.audit, actor, "PLAN_ENTITLEMENT_ADDED", "ENTITLEMENT", "PlanEntitlement", entitlement.id, null, {
      planId,
      moduleKey,
    });
    return entitlement;
  }

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Plans")
  @ApiOperation({ summary: "Remove a module entitlement from a plan", description: "Remove a module entitlement from a plan. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only." })
  @ApiParam({ name: "planId", description: "Subscription plan identifier", type: String, example: "plan_xyz789" })
  @ApiParam({ name: "moduleKey", description: "Module catalog key", type: String, example: "finance" })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto, schema: { example: { data: { removed: true }, message: "Entitlement removed" } } })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto, schema: { example: { statusCode: 400, message: "Validation failed" } } })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto, schema: { example: { statusCode: 401, message: "Missing/invalid bearer token" } } })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto, schema: { example: { statusCode: 403, message: "Not platform staff or missing required permission" } } })
  @ApiResponse({ status: 404, description: "Referenced resource not found", type: ApiErrorResponseDto, schema: { example: { statusCode: 404, message: "Plan entitlement not found" } } })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto, schema: { example: { statusCode: 500, message: "Unexpected server error" } } })
  @Delete("plans/:planId/entitlements/:moduleKey")
  async removePlanEntitlement(@Request() req: any, @Param("planId") planId: string, @Param("moduleKey") moduleKey: string) {
    const actor = actorOf(req);
    const entitlement = await this.prisma.planEntitlement.findUnique({
      where: { planId_moduleKey: { planId, moduleKey } },
    });
    if (!entitlement) {
      throw new NotFoundException("Plan entitlement not found");
    }
    await this.prisma.planEntitlement.delete({ where: { planId_moduleKey: { planId, moduleKey } } });
    await audit(this.prisma, this.audit, actor, "PLAN_ENTITLEMENT_REMOVED", "ENTITLEMENT", "PlanEntitlement", entitlement.id, null, {
      planId,
      moduleKey,
    });
    return { removed: true };
  }

  // =========================================================================
  // Subscriptions
  // =========================================================================

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Subscriptions")
  @ApiOperation({ summary: "List company subscriptions", description: "List company subscriptions. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only." })
  @ApiQuery({ name: "page", required: false, type: Number, description: "1-based page number (default 1)" })
  @ApiQuery({ name: "limit", required: false, type: Number, description: "Page size, capped at 100 (default 20)" })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: PaginatedApiSuccessEnvelopeDto })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto })
  @Get("subscriptions")
  async listSubscriptions(@Query("page") page = "1", @Query("limit") limit = "20") {
    const p = Math.max(1, parseInt(page, 10) || 1);
    const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const [items, total] = await Promise.all([
      this.prisma.subscription.findMany({
        skip: (p - 1) * l,
        take: l,
        include: { plan: true, company: true },
        orderBy: { updatedAt: "desc" },
      }),
      this.prisma.subscription.count(),
    ]);
    return { items, total, page: p, limit: l };
  }

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Subscriptions")
  @ApiOperation({ summary: "Change a company subscription (transactional history)", description: "Change a company subscription (transactional history). Authentication: Bearer JWT (platform staff only). Base platform-admin gate only." })
  @ApiParam({ name: "companyId", description: "Company (tenant) identifier", type: String, example: "cmp_abc123def456" })
  @ApiBody({ type: ChangeSubscriptionDto, required: true, schema: { example: { planId: "plan_xyz789", status: "ACTIVE", billingInterval: "MONTHLY", reason: "Plan upgrade for growing team" } } })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto, schema: { example: { data: { id: "sub_lmn456", companyId: "cmp_abc123def456", planId: "plan_xyz789", status: "ACTIVE", billingInterval: "MONTHLY" }, message: "Subscription changed" } } })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto, schema: { example: { statusCode: 400, message: "Target plan not found or not active" } } })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto, schema: { example: { statusCode: 401, message: "Missing/invalid bearer token" } } })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto, schema: { example: { statusCode: 403, message: "Not platform staff or missing required permission" } } })
  @ApiResponse({ status: 404, description: "Referenced resource not found", type: ApiErrorResponseDto, schema: { example: { statusCode: 404, message: "Subscription not found for company" } } })
  @ApiResponse({ status: 409, description: "Conflict with current state", type: ApiErrorResponseDto, schema: { example: { statusCode: 409, message: "Conflict with current state" } } })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto, schema: { example: { statusCode: 500, message: "Unexpected server error" } } })
  @Put("subscriptions/:companyId")
  async changeSubscription(@Request() req: any, @Param("companyId") companyId: string, @Body() body: ChangeSubscriptionDto) {
    const actor = actorOf(req);
    const company = await this.prisma.company.findUnique({ where: { id: companyId } });
    if (!company) {
      throw new NotFoundException("Company not found");
    }

    const subscription = await this.prisma.subscription.findUnique({
      where: { companyId },
      include: { plan: { include: { entitlements: true } } },
    });
    if (!subscription) {
      throw new NotFoundException("Subscription not found for company");
    }

    const oldPlanId = subscription.planId;
    const oldStatus = subscription.status;

    // Validate plan exists and is active if changing plan
    let newPlanId = subscription.planId;
    if (body.planId && body.planId !== subscription.planId) {
      const newPlan = await this.prisma.subscriptionPlan.findUnique({ where: { id: body.planId } });
      if (!newPlan || !newPlan.isActive) {
        throw new BadRequestException("Target plan not found or not active");
      }
      newPlanId = newPlan.id;
    }

    const newStatus = body.status ?? subscription.status;
    const billingInterval = body.billingInterval ?? subscription.billingInterval;

    const updated = await this.prisma.$transaction(async (tx) => {
      const sub = await tx.subscription.update({
        where: { companyId },
        data: {
          planId: newPlanId,
          status: newStatus,
          billingInterval,
          ...(body.status === "SUSPENDED" && { suspendedAt: new Date() }),
          ...(body.status === "ACTIVE" && { suspendedAt: null }),
        },
        include: { plan: true },
      });

      if (newPlanId !== oldPlanId || newStatus !== oldStatus) {
        await tx.subscriptionHistory.create({
          data: {
            subscriptionId: sub.id,
            companyId,
            oldPlanId,
            newPlanId,
            oldStatus,
            newStatus,
            reason: body.reason ?? "",
            actorUserId: actor.actorId,
          },
        });
      }
      return sub;
    });

    await audit(this.prisma, this.audit, actor, "SUBSCRIPTION_CHANGED", "SUBSCRIPTION", "Subscription", updated.id, companyId, {
      previousPlanId: oldPlanId,
      newPlanId,
      previousStatus: oldStatus,
      newStatus,
      reason: body.reason,
    });
    return updated;
  }

  // =========================================================================
  // Module Catalog
  // =========================================================================

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Module Catalog")
  @ApiOperation({ summary: "List module catalog entries", description: "List module catalog entries. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only." })
  @ApiQuery({ name: "isActive", required: false, type: String, description: "Filter by active state (true/false)" })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto })
  @Get("modules")
  async listModules(@Query("isActive") isActive?: string) {
    const where = isActive !== undefined ? { isActive: isActive === "true" } : {};
    return this.prisma.moduleCatalog.findMany({
      where,
      include: { planEntitlements: true, companyModules: { take: 5 } },
      orderBy: { key: "asc" },
    });
  }

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Module Catalog")
  @ApiOperation({ summary: "Create a module catalog entry", description: "Create a module catalog entry. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only." })
  @ApiBody({ type: UpsertModuleDto, required: true, schema: { example: { key: "real_estate", name: "Real Estate", nameAr: "العقارات", description: "Real estate management module", category: "OPERATIONS", icon: "building", isActive: true } } })
  @ApiCreatedResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto, schema: { example: { data: { id: "mod_real_estate", key: "real_estate", name: "Real Estate", nameAr: "العقارات", description: "Real estate management module", category: "OPERATIONS", icon: "building", isActive: true }, message: "Module created" } } })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto, schema: { example: { statusCode: 400, message: 'Module with key "real_estate" already exists' } } })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto, schema: { example: { statusCode: 401, message: "Missing/invalid bearer token" } } })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto, schema: { example: { statusCode: 403, message: "Not platform staff or missing required permission" } } })
  @ApiResponse({ status: 409, description: "Conflict with current state", type: ApiErrorResponseDto, schema: { example: { statusCode: 409, message: "Module key already exists" } } })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto, schema: { example: { statusCode: 500, message: "Unexpected server error" } } })
  @Post("modules")
  async createModule(@Request() req: any, @Body() body: UpsertModuleDto) {
    const actor = actorOf(req);
    const existing = await this.prisma.moduleCatalog.findUnique({ where: { key: body.key } });
    if (existing) {
      throw new BadRequestException(`Module with key "${body.key}" already exists`);
    }

    const module = await this.prisma.moduleCatalog.create({
      data: {
        key: body.key,
        name: body.name,
        nameAr: body.nameAr ?? "",
        description: body.description ?? "",
        category: body.category ?? "CORE",
        isActive: body.isActive ?? true,
      },
    });
    await audit(this.prisma, this.audit, actor, "MODULE_CATALOG_CREATED", "ENTITLEMENT", "ModuleCatalog", module.id, null, {
      key: module.key,
      name: module.name,
    });
    return module;
  }

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Module Catalog")
  @ApiOperation({ summary: "Update a module catalog entry", description: "Update a module catalog entry. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only." })
  @ApiParam({ name: "id", description: "Resource identifier", type: String, example: "mod_real_estate" })
  @ApiBody({ type: UpsertModuleDto, description: "Partial update; only supplied fields are changed.", required: true, schema: { example: { name: "Real Estate Pro", isActive: true } } })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto, schema: { example: { data: { id: "mod_real_estate", key: "real_estate", name: "Real Estate Pro", isActive: true }, message: "Module updated" } } })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto, schema: { example: { statusCode: 400, message: "Validation failed" } } })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto, schema: { example: { statusCode: 401, message: "Missing/invalid bearer token" } } })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto, schema: { example: { statusCode: 403, message: "Not platform staff or missing required permission" } } })
  @ApiResponse({ status: 404, description: "Referenced resource not found", type: ApiErrorResponseDto, schema: { example: { statusCode: 404, message: "Module not found" } } })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto, schema: { example: { statusCode: 500, message: "Unexpected server error" } } })
  @Put("modules/:id")
  async updateModule(@Request() req: any, @Param("id") id: string, @Body() body: Partial<UpsertModuleDto>) {
    const actor = actorOf(req);
    const module = await this.prisma.moduleCatalog.findUnique({ where: { id } });
    if (!module) {
      throw new NotFoundException("Module not found");
    }

    const updated = await this.prisma.moduleCatalog.update({
      where: { id },
      data: {
        ...(body.key !== undefined && { key: body.key }),
        ...(body.name !== undefined && { name: body.name }),
        ...(body.nameAr !== undefined && { nameAr: body.nameAr }),
        ...(body.description !== undefined && { description: body.description }),
        ...(body.category !== undefined && { category: body.category }),
        ...(body.isActive !== undefined && { isActive: body.isActive }),
      },
    });
    await audit(this.prisma, this.audit, actor, "MODULE_CATALOG_UPDATED", "ENTITLEMENT", "ModuleCatalog", id, null, {
      key: module.key,
      changes: body,
    });
    return updated;
  }

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Module Catalog")
  @ApiOperation({ summary: "Delete an unused module catalog entry", description: "Delete an unused module catalog entry. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only." })
  @ApiParam({ name: "id", description: "Resource identifier", type: String, example: "mod_real_estate" })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto, schema: { example: { data: { removed: true, key: "real_estate" }, message: "Module deleted" } } })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto, schema: { example: { statusCode: 400, message: "Cannot delete a module that is configured for one or more companies" } } })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto, schema: { example: { statusCode: 401, message: "Missing/invalid bearer token" } } })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto, schema: { example: { statusCode: 403, message: "Not platform staff or missing required permission" } } })
  @ApiResponse({ status: 404, description: "Referenced resource not found", type: ApiErrorResponseDto, schema: { example: { statusCode: 404, message: "Module not found" } } })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto, schema: { example: { statusCode: 500, message: "Unexpected server error" } } })
  @Delete("modules/:id")
  async deleteModule(@Request() req: any, @Param("id") id: string) {
    const actor = actorOf(req);
    const module = await this.prisma.moduleCatalog.findUnique({
      where: { id },
      include: { companyModules: true, planEntitlements: true, platformOverrides: true },
    });
    if (!module) {
      throw new NotFoundException("Module not found");
    }
    if (module.companyModules && module.companyModules.length > 0) {
      throw new BadRequestException("Cannot delete a module that is configured for one or more companies");
    }
    if (module.planEntitlements && module.planEntitlements.length > 0) {
      throw new BadRequestException("Cannot delete a module that is referenced by plan entitlements");
    }

    await this.prisma.moduleCatalog.delete({ where: { id } });
    await audit(this.prisma, this.audit, actor, "MODULE_CATALOG_DELETED", "ENTITLEMENT", "ModuleCatalog", id, null, { key: module.key });
    return { removed: true, key: module.key };
  }

  // =========================================================================
  // Company Module Activation
  // =========================================================================

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Company Modules")
  @ApiOperation({ summary: "List modules configured for a company", description: "List modules configured for a company. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only." })
  @ApiParam({ name: "companyId", description: "Company (tenant) identifier", type: String })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: "Referenced resource not found", type: ApiErrorResponseDto })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto })
  @Get("company-modules/:companyId")
  async listCompanyModules(@Param("companyId") companyId: string) {
    const company = await this.prisma.company.findUnique({ where: { id: companyId } });
    if (!company) {
      throw new NotFoundException("Company not found");
    }
    return this.prisma.companyModule.findMany({
      where: { companyId },
      include: { module: true },
      orderBy: { moduleKey: "asc" },
    });
  }

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Company Modules")
  @ApiOperation({ summary: "Enable a module for a company (entitlement-gated)", description: "Enable a module for a company (entitlement-gated). Authentication: Bearer JWT (platform staff only). Base platform-admin gate only." })
  @ApiParam({ name: "companyId", description: "Company (tenant) identifier", type: String, example: "cmp_abc123def456" })
  @ApiParam({ name: "moduleKey", description: "Module catalog key", type: String, example: "finance" })
  @ApiBody({ type: ToggleCompanyModuleDto, required: false, schema: { example: { isEnabled: true } } })
  @ApiCreatedResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto, schema: { example: { data: { id: "cm_xyz789", companyId: "cmp_abc123def456", moduleKey: "finance", isEnabled: true }, message: "Module enabled" } } })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto, schema: { example: { statusCode: 400, message: "Company has no subscription; cannot activate modules" } } })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto, schema: { example: { statusCode: 401, message: "Missing/invalid bearer token" } } })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto, schema: { example: { statusCode: 403, message: "Module \"finance\" is not included in the company's plan entitlement" } } })
  @ApiResponse({ status: 404, description: "Referenced resource not found", type: ApiErrorResponseDto, schema: { example: { statusCode: 404, message: "Company not found" } } })
  @ApiResponse({ status: 409, description: "Conflict with current state", type: ApiErrorResponseDto, schema: { example: { statusCode: 409, message: "Conflict with current state" } } })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto, schema: { example: { statusCode: 500, message: "Unexpected server error" } } })
  @Post("company-modules/:companyId/:moduleKey/enable")
  async enableCompanyModule(@Request() req: any, @Param("companyId") companyId: string, @Param("moduleKey") moduleKey: string, @Body() body?: ToggleCompanyModuleDto) {
    const actor = actorOf(req);
    const company = await this.prisma.company.findUnique({ where: { id: companyId } });
    if (!company) {
      throw new NotFoundException("Company not found");
    }
    const module = await this.prisma.moduleCatalog.findUnique({ where: { key: moduleKey } });
    if (!module) {
      throw new NotFoundException("Module not found in catalog");
    }

    // Subscription lifecycle gating — a suspended/expired company cannot activate modules.
    const sub = await this.prisma.subscription.findUnique({ where: { companyId }, include: { plan: { include: { entitlements: true } } } });
    if (!sub) {
      throw new BadRequestException("Company has no subscription; cannot activate modules");
    }
    if (sub.status === "SUSPENDED" || sub.status === "EXPIRED") {
      throw new ForbiddenException(`Cannot activate modules: company subscription is ${sub.status}`);
    }
    if (sub.status === "CANCELLED" && sub.currentPeriodEnd <= new Date()) {
      throw new ForbiddenException("Cannot activate modules: company subscription has expired");
    }

    // Plan entitlement check
    const planEnts = (sub.plan as any)?.entitlements ?? [];
    const entitled = planEnts.some((e: any) => e.moduleKey === moduleKey && e.isIncluded);
    if (!entitled) {
      // Check for a platform GRANT override
      const override = await this.prisma.platformModuleOverride.findUnique({
        where: { companyId_moduleKey: { companyId, moduleKey } },
      });
      const activeOverride = override && (!override.startsAt || override.startsAt <= new Date()) && (!override.expiresAt || override.expiresAt > new Date());
      if (!activeOverride || override.overrideType !== "GRANT") {
        throw new ForbiddenException(`Module "${module.name}" is not included in the company's plan entitlement`);
      }
    }

    // Company status gating
    if (company.status === "SUSPENDED" || company.status === "ARCHIVED") {
      throw new ForbiddenException(`Cannot activate modules: company is ${company.status}`);
    }

    const cm = await this.prisma.companyModule.upsert({
      where: { companyId_moduleKey: { companyId, moduleKey } },
      create: { companyId, moduleKey, isEnabled: true, updatedByUserId: actor.actorId },
      update: { isEnabled: true, updatedByUserId: actor.actorId },
    });

    await audit(this.prisma, this.audit, actor, "MODULE_ENABLED", "TENANT_LIFECYCLE", "CompanyModule", cm.id, companyId, {
      moduleKey,
      companyId,
      actor: actor.actorId,
    });
    return cm;
  }

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Company Modules")
  @ApiOperation({ summary: "Disable a module for a company", description: "Disable a module for a company. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only." })
  @ApiParam({ name: "companyId", description: "Company (tenant) identifier", type: String, example: "cmp_abc123def456" })
  @ApiParam({ name: "moduleKey", description: "Module catalog key", type: String, example: "finance" })
  @ApiBody({ type: ToggleCompanyModuleDto, required: false, schema: { example: { isEnabled: false } } })
  @ApiCreatedResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto, schema: { example: { data: { id: "cm_xyz789", companyId: "cmp_abc123def456", moduleKey: "finance", isEnabled: false }, message: "Module disabled" } } })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto, schema: { example: { statusCode: 400, message: "Module is not active in the global catalog" } } })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto, schema: { example: { statusCode: 401, message: "Missing/invalid bearer token" } } })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto, schema: { example: { statusCode: 403, message: "Module \"finance\" is platform-denied for this company" } } })
  @ApiResponse({ status: 404, description: "Referenced resource not found", type: ApiErrorResponseDto, schema: { example: { statusCode: 404, message: "Company module configuration not found" } } })
  @ApiResponse({ status: 409, description: "Conflict with current state", type: ApiErrorResponseDto, schema: { example: { statusCode: 409, message: "Conflict with current state" } } })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto, schema: { example: { statusCode: 500, message: "Unexpected server error" } } })
  @Post("company-modules/:companyId/:moduleKey/disable")
  async disableCompanyModule(@Request() req: any, @Param("companyId") companyId: string, @Param("moduleKey") moduleKey: string, @Body() body?: ToggleCompanyModuleDto) {
    const actor = actorOf(req);
    const company = await this.prisma.company.findUnique({ where: { id: companyId } });
    if (!company) {
      throw new NotFoundException("Company not found");
    }
    const module = await this.prisma.moduleCatalog.findUnique({ where: { key: moduleKey } });
    if (!module) {
      throw new NotFoundException("Module not found in catalog");
    }
    if (module.isActive === false) {
      throw new BadRequestException("Module is not active in the global catalog");
    }

    // Platform DENY overrides take precedence — cannot enable while denied, but can disable.
    const override = await this.prisma.platformModuleOverride.findUnique({
      where: { companyId_moduleKey: { companyId, moduleKey } },
    });
    const activeOverride = override && (!override.startsAt || override.startsAt <= new Date()) && (!override.expiresAt || override.expiresAt > new Date());
    if (activeOverride && override.overrideType === "DENY") {
      throw new ForbiddenException(`Module "${module.name}" is platform-denied for this company`);
    }

    const cm = await this.prisma.companyModule.findUnique({
      where: { companyId_moduleKey: { companyId, moduleKey } },
    });
    if (!cm) {
      throw new NotFoundException("Company module configuration not found");
    }

    const updated = await this.prisma.companyModule.update({
      where: { companyId_moduleKey: { companyId, moduleKey } },
      data: { isEnabled: false, updatedByUserId: actor.actorId },
    });

    await audit(this.prisma, this.audit, actor, "MODULE_DISABLED", "TENANT_LIFECYCLE", "CompanyModule", updated.id, companyId, {
      moduleKey,
      companyId,
      actor: actor.actorId,
    });
    return updated;
  }

  // =========================================================================
  // Platform Module Overrides
  // =========================================================================

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Overrides")
  @ApiOperation({ summary: "List platform module overrides", description: "List platform module overrides. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only. Returns HTTP 201 (NestJS default for POST)." })
  @ApiQuery({ name: "page", required: false, type: Number, description: "1-based page number (default 1)" })
  @ApiQuery({ name: "limit", required: false, type: Number, description: "Page size, capped at 100 (default 20)" })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: PaginatedApiSuccessEnvelopeDto })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto })
  @Get("overrides")
  async listOverrides(@Query("page") page = "1", @Query("limit") limit = "20") {
    const p = Math.max(1, parseInt(page, 10) || 1);
    const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const [items, total] = await Promise.all([
      this.prisma.platformModuleOverride.findMany({
        skip: (p - 1) * l,
        take: l,
        include: { company: true, module: true },
        orderBy: { updatedAt: "desc" },
      }),
      this.prisma.platformModuleOverride.count(),
    ]);
    return { items, total, page: p, limit: l };
  }

  @PlatformOnly()
  @RequirePlatformPermission("overrides.write")
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Overrides")
  @ApiOperation({ summary: "Create or update a platform module override", description: "Create or update a platform module override. Authentication: Bearer JWT (platform staff only). Required permission: overrides.write." })
  @ApiBody({ type: PlatformOverrideDto, required: true, schema: { example: { companyId: "cmp_abc123def456", moduleKey: "crm", overrideType: "GRANT", reason: "Granted CRM module for enterprise trial", expiresAt: "2027-12-31T23:59:59Z" } } })
  @ApiCreatedResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto, schema: { example: { data: { id: "ovr_abc123", companyId: "cmp_abc123def456", moduleKey: "crm", overrideType: "GRANT", reason: "Granted CRM module for enterprise trial", expiresAt: "2027-12-31T23:59:59Z" }, message: "Override created" } } })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto, schema: { example: { statusCode: 400, message: "Validation failed" } } })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto, schema: { example: { statusCode: 401, message: "Missing/invalid bearer token" } } })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto, schema: { example: { statusCode: 403, message: "Not platform staff or missing required permission" } } })
  @ApiResponse({ status: 404, description: "Referenced resource not found", type: ApiErrorResponseDto, schema: { example: { statusCode: 404, message: "Company not found" } } })
  @ApiResponse({ status: 409, description: "Conflict with current state", type: ApiErrorResponseDto, schema: { example: { statusCode: 409, message: "Conflict with current state" } } })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto, schema: { example: { statusCode: 500, message: "Unexpected server error" } } })
  @Post("overrides")
  async createOverride(@Request() req: any, @Body() body: PlatformOverrideDto) {
    const actor = actorOf(req);
    const company = await this.prisma.company.findUnique({ where: { id: body.companyId } });
    if (!company) {
      throw new NotFoundException("Company not found");
    }
    const module = await this.prisma.moduleCatalog.findUnique({ where: { key: body.moduleKey } });
    if (!module) {
      throw new NotFoundException("Module not found in catalog");
    }

    const override = await this.prisma.platformModuleOverride.upsert({
      where: { companyId_moduleKey: { companyId: body.companyId, moduleKey: body.moduleKey } },
      create: {
        companyId: body.companyId,
        moduleKey: body.moduleKey,
        overrideType: body.overrideType,
        reason: body.reason ?? "",
        actorUserId: actor.actorId,
        expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
      },
      update: {
        overrideType: body.overrideType,
        reason: body.reason ?? "",
        actorUserId: actor.actorId,
        expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
        updatedAt: new Date(),
      },
    });
    await audit(this.prisma, this.audit, actor, "OVERRIDE_CREATE", "ENTITLEMENT", "PlatformModuleOverride", override.id, body.companyId, {
      moduleKey: body.moduleKey,
      overrideType: body.overrideType,
      reason: body.reason,
    });
    return override;
  }

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Audit")
  @ApiOperation({ summary: "List platform audit log entries", description: "List platform audit log entries. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only. Returns HTTP 201 (NestJS default for POST)." })
  @ApiQuery({ name: "page", required: false, type: Number, description: "1-based page number (default 1)" })
  @ApiQuery({ name: "limit", required: false, type: Number, description: "Page size, capped at 100 (default 20)" })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: PaginatedApiSuccessEnvelopeDto })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto })
  @Get("audit")
  async listAudit(@Query("page") page = "1", @Query("limit") limit = "20") {
    return this.audit.list(parseInt(page, 10) || 1, parseInt(limit, 10) || 20);
  }

  // =========================================================================
  // Global User Directory — privileged mutations (NestJS + Prisma only)
  // =========================================================================

  @PlatformOnly()
  @RequirePlatformPermission("users.write")
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Global Users")
  @ApiOperation({ summary: "Change a tenant user's membership status (self-protected)", description: "Change a tenant user's membership status (self-protected). Authentication: Bearer JWT (platform staff only). Required permission: users.write." })
  @ApiParam({ name: "userId", description: "User identifier", type: String, example: "usr_abc123def456" })
  @ApiBody({ type: ChangeUserStatusDto, required: true, schema: { example: { status: "SUSPENDED" } } })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto, schema: { example: { data: { id: "usr_abc123def456", status: "SUSPENDED", companyId: "cmp_abc123def456" }, message: "User status updated" } } })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto, schema: { example: { statusCode: 400, message: "Validation failed" } } })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto, schema: { example: { statusCode: 401, message: "Missing/invalid bearer token" } } })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto, schema: { example: { statusCode: 403, message: "Platform administrators cannot modify their own tenant identity here" } } })
  @ApiResponse({ status: 404, description: "Referenced resource not found", type: ApiErrorResponseDto, schema: { example: { statusCode: 404, message: "User membership not found" } } })
  @ApiResponse({ status: 409, description: "Conflict with current state", type: ApiErrorResponseDto, schema: { example: { statusCode: 409, message: "Conflict with current state" } } })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto, schema: { example: { statusCode: 500, message: "Unexpected server error" } } })
  @Patch("users/:userId/status")
  async changeUserStatus(
    @Request() req: any,
    @Param("userId") userId: string,
    @Body() body: ChangeUserStatusDto,
  ) {
    const actor = actorOf(req);
    if (userId === actor.actorId) {
      throw new ForbiddenException("Platform administrators cannot modify their own tenant identity here");
    }

    const membership = await this.prisma.companyMembership.findUnique({
      where: { userId },
    });
    if (!membership) {
      throw new NotFoundException("User membership not found");
    }

    const previousStatus = membership.status;
    const updated = await this.prisma.companyMembership.update({
      where: { userId },
      data: { status: body.status },
    });

    await audit(
      this.prisma,
      this.audit,
      actor,
      "USER_STATUS_CHANGED",
      "SECURITY",
      "User",
      userId,
      membership.companyId,
      { previousStatus, newStatus: body.status, membershipId: updated.id },
    );

    return updated;
  }

  @PlatformOnly()
  @RequirePlatformPermission("users.write")
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Global Users")
  @ApiOperation({ summary: "Change a tenant user's role (self-protected)", description: "Change a tenant user's role (self-protected). Authentication: Bearer JWT (platform staff only). Required permission: users.write." })
  @ApiParam({ name: "userId", description: "User identifier", type: String, example: "usr_abc123def456" })
  @ApiBody({ type: ChangeUserRoleDto, required: true, schema: { example: { role: "MANAGER" } } })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto, schema: { example: { data: { id: "usr_abc123def456", role: "MANAGER", companyId: "cmp_abc123def456" }, message: "User role updated" } } })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto, schema: { example: { statusCode: 400, message: "Validation failed" } } })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto, schema: { example: { statusCode: 401, message: "Missing/invalid bearer token" } } })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto, schema: { example: { statusCode: 403, message: "Platform administrators cannot modify their own tenant identity here" } } })
  @ApiResponse({ status: 404, description: "Referenced resource not found", type: ApiErrorResponseDto, schema: { example: { statusCode: 404, message: "User membership not found" } } })
  @ApiResponse({ status: 409, description: "Conflict with current state", type: ApiErrorResponseDto, schema: { example: { statusCode: 409, message: "Conflict with current state" } } })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto, schema: { example: { statusCode: 500, message: "Unexpected server error" } } })
  @Patch("users/:userId/role")
  async changeUserRole(
    @Request() req: any,
    @Param("userId") userId: string,
    @Body() body: ChangeUserRoleDto,
  ) {
    const actor = actorOf(req);
    if (userId === actor.actorId) {
      throw new ForbiddenException("Platform administrators cannot modify their own tenant identity here");
    }

    const membership = await this.prisma.companyMembership.findUnique({
      where: { userId },
    });
    if (!membership) {
      throw new NotFoundException("User membership not found");
    }

    const previousRole = membership.role;
    const updated = await this.prisma.companyMembership.update({
      where: { userId },
      data: { role: body.role as any },
    });

    await audit(
      this.prisma,
      this.audit,
      actor,
      "USER_ROLE_CHANGED",
      "SECURITY",
      "User",
      userId,
      membership.companyId,
      { previousRole, newRole: body.role, membershipId: updated.id },
    );

    return updated;
  }

  // =========================================================================
  // Platform Staff (users with isPlatformAdmin = true) — NestJS + Prisma only
  // =========================================================================

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Staff")
  @ApiOperation({ summary: "List platform staff", description: "List platform staff. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only." })
  @ApiQuery({ name: "page", required: false, type: Number, description: "1-based page number (default 1)" })
  @ApiQuery({ name: "limit", required: false, type: Number, description: "Page size, capped at 100 (default 20)" })
  @ApiQuery({ name: "search", required: false, type: String, description: "Case-insensitive text search" })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: PaginatedApiSuccessEnvelopeDto })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto })
  @Get("staff")
  async listStaff(
    @Query("page") page = "1",
    @Query("limit") limit = "20",
    @Query("search") search?: string,
  ) {
    const p = Math.max(1, parseInt(page, 10) || 1);
    const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const where: any = { isPlatformAdmin: true, deletedAt: null };
    if (search) {
      where.OR = [
        { name: { contains: search, mode: "insensitive" } },
        { email: { contains: search, mode: "insensitive" } },
      ];
    }
    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        skip: (p - 1) * l,
        take: l,
        select: { id: true, name: true, nameAr: true, email: true, avatar: true, isPlatformAdmin: true, platformRole: true, createdAt: true },
        orderBy: { createdAt: "desc" },
      }),
      this.prisma.user.count({ where }),
    ]);
    return { items: rows, total, page: p, limit: l };
  }

  // =========================================================================
  // Platform Sessions (RefreshToken rows for platform staff)
  // =========================================================================

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Sessions")
  @ApiOperation({ summary: "List platform staff sessions", description: "List platform staff sessions. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only." })
  @ApiQuery({ name: "page", required: false, type: Number, description: "1-based page number (default 1)" })
  @ApiQuery({ name: "limit", required: false, type: Number, description: "Page size, capped at 100 (default 20)" })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: PaginatedApiSuccessEnvelopeDto })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto })
  @Get("sessions")
  async listSessions(@Query("page") page = "1", @Query("limit") limit = "20") {
    const p = Math.max(1, parseInt(page, 10) || 1);
    const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const now = new Date();
    const [rows, total] = await Promise.all([
      this.prisma.refreshToken.findMany({
        where: { user: { isPlatformAdmin: true } },
        skip: (p - 1) * l,
        take: l,
        select: { id: true, userId: true, expiresAt: true, createdAt: true, user: { select: { email: true, name: true } } },
        orderBy: { createdAt: "desc" },
      }),
      this.prisma.refreshToken.count({ where: { user: { isPlatformAdmin: true } } }),
    ]);
    const items = rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      userName: r.user.name,
      userEmail: r.user.email,
      createdAt: r.createdAt,
      expiresAt: r.expiresAt,
      status: r.expiresAt > now ? "ACTIVE" : "EXPIRED",
    }));
    return { items, total, page: p, limit: l };
  }

  @PlatformOnly()
  @RequirePlatformPermission("sessions.revoke")
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Sessions")
  @ApiOperation({ summary: "Revoke a platform staff refresh session", description: "Revoke a platform staff refresh session. Authentication: Bearer JWT (platform staff only). Required permission: sessions.revoke." })
  @ApiParam({ name: "id", description: "Resource identifier", type: String })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: "Referenced resource not found", type: ApiErrorResponseDto })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto })
  @Delete("sessions/:id")
  async revokeSession(@Request() req: any, @Param("id") id: string) {
    const actor = actorOf(req);
    const session = await this.prisma.refreshToken.findUnique({ where: { id }, include: { user: { select: { email: true } } } });
    if (!session) throw new NotFoundException("Session not found");
    await this.prisma.refreshToken.delete({ where: { id } });
    await audit(this.prisma, this.audit, actor, "SESSION_REVOKED", "SECURITY", "RefreshToken", id, null, {
      userEmail: session.user.email,
    });
    return { revoked: true };
  }

  // =========================================================================
  // Impersonation / Support Access (controlled, audited, mandatory expiry)
  // =========================================================================

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Impersonation")
  @ApiOperation({ summary: "List impersonation sessions", description: "List impersonation sessions. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only." })
  @ApiQuery({ name: "page", required: false, type: Number, description: "1-based page number (default 1)" })
  @ApiQuery({ name: "limit", required: false, type: Number, description: "Page size, capped at 100 (default 20)" })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: PaginatedApiSuccessEnvelopeDto })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto })
  @Get("impersonation")
  async listImpersonation(@Query("page") page = "1", @Query("limit") limit = "20") {
    const p = Math.max(1, parseInt(page, 10) || 1);
    const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const [rows, total] = await Promise.all([
      this.prisma.impersonationSession.findMany({
        skip: (p - 1) * l,
        take: l,
        include: { targetCompany: { select: { name: true } } },
        orderBy: { startedAt: "desc" },
      }),
      this.prisma.impersonationSession.count(),
    ]);
    const items = rows.map((r) => ({
      id: r.id,
      companyId: r.targetCompanyId,
      companyName: r.targetCompany.name,
      targetUserId: r.targetUserId,
      reason: r.reason,
      startedAt: r.startedAt,
      expiresAt: r.expiresAt,
      revokedAt: r.revokedAt,
      status: r.revokedAt ? "REVOKED" : r.expiresAt > new Date() ? "ACTIVE" : "EXPIRED",
    }));
    return { items, total, page: p, limit: l };
  }

  @PlatformOnly()
  @RequirePlatformPermission("impersonation.start")
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Impersonation")
  @ApiOperation({ summary: "Start an audited impersonation session", description: "Start an audited impersonation session. Authentication: Bearer JWT (platform staff only). Required permission: impersonation.start." })
  @ApiBody({ type: StartImpersonationDto, required: true, schema: { example: { companyId: "cmp_abc123def456", targetUserId: "usr_target_789", reason: "Support ticket investigation" } } })
  @ApiCreatedResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto, schema: { example: { data: { id: "imp_xyz789", expiresAt: "2026-12-09T17:00:00Z", companyName: "Demo Company" }, message: "Impersonation session started" } } })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto, schema: { example: { statusCode: 400, message: "A reason (min 3 chars) is required to start impersonation" } } })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto, schema: { example: { statusCode: 401, message: "Missing/invalid bearer token" } } })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto, schema: { example: { statusCode: 403, message: "Not platform staff or missing required permission" } } })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto, schema: { example: { statusCode: 500, message: "Unexpected server error" } } })
  @Post("impersonation")
  async startImpersonation(@Request() req: any, @Body() body: StartImpersonationDto) {
    const actor = actorOf(req);
    if (!body.reason || body.reason.trim().length < 3) {
      throw new BadRequestException("A reason (min 3 chars) is required to start impersonation");
    }
    const company = await this.prisma.company.findUnique({ where: { id: body.companyId } });
    if (!company) throw new NotFoundException("Company not found");

    const tokenHash = randomBytes(32).toString("hex");
    const session = await this.prisma.impersonationSession.create({
      data: {
        platformAdminId: actor.actorId,
        targetCompanyId: body.companyId,
        targetUserId: body.targetUserId ?? null,
        reason: body.reason.trim(),
        sessionTokenHash: tokenHash,
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
        ipAddress: actor.ip,
        userAgent: actor.ua,
      },
    });
    await audit(this.prisma, this.audit, actor, "IMPERSONATION_STARTED", "SECURITY", "ImpersonationSession", session.id, body.companyId, {
      companyName: company.name,
      reason: body.reason,
    });
    return { id: session.id, expiresAt: session.expiresAt, companyName: company.name };
  }

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Impersonation")
  @ApiOperation({ summary: "Stop an impersonation session", description: "Stop an impersonation session. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only. Returns HTTP 201 (NestJS default for POST)." })
  @ApiParam({ name: "id", description: "Resource identifier", type: String })
  @ApiCreatedResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: "Referenced resource not found", type: ApiErrorResponseDto })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto })
  @Post("impersonation/:id/stop")
  async stopImpersonation(@Request() req: any, @Param("id") id: string) {
    const actor = actorOf(req);
    const session = await this.prisma.impersonationSession.findUnique({ where: { id } });
    if (!session) throw new NotFoundException("Impersonation session not found");
    if (session.revokedAt) return { stopped: true, alreadyRevoked: true };
    await this.prisma.impersonationSession.update({
      where: { id },
      data: { revokedAt: new Date(), revocationReason: "Stopped by platform admin" },
    });
    await audit(this.prisma, this.audit, actor, "IMPERSONATION_ENDED", "SECURITY", "ImpersonationSession", id, session.targetCompanyId, {});
    return { stopped: true };
  }

  // =========================================================================
  // Onboarding / Usage / Health / Invoices (read-only operational views)
  // =========================================================================

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Onboarding")
  @ApiOperation({ summary: "Get onboarding funnel view", description: "Get onboarding funnel view. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only. Returns HTTP 201 (NestJS default for POST)." })
  @ApiQuery({ name: "limit", required: false, type: Number, description: "Page size, capped at 100 (default 20)" })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto })
  @Get("onboarding")
  async getOnboarding(@Query("limit") limit = "100") {
    return this.ops.getOnboarding(Math.min(200, Math.max(1, parseInt(limit, 10) || 100)));
  }

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Usage")
  @ApiOperation({ summary: "Get platform usage view", description: "Get platform usage view. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only." })
  @ApiQuery({ name: "limit", required: false, type: Number, description: "Page size, capped at 100 (default 20)" })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto })
  @Get("usage")
  async getUsage(@Query("limit") limit = "100") {
    return this.ops.getUsage(Math.min(200, Math.max(1, parseInt(limit, 10) || 100)));
  }

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Health")
  @ApiOperation({ summary: "Get platform health view", description: "Get platform health view. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only." })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto })
  @Get("health")
  async getHealth() {
    return this.ops.getHealth();
  }

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Invoices")
  @ApiOperation({ summary: "List platform invoices", description: "List platform invoices. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only." })
  @ApiQuery({ name: "page", required: false, type: Number, description: "1-based page number (default 1)" })
  @ApiQuery({ name: "limit", required: false, type: Number, description: "Page size, capped at 100 (default 20)" })
  @ApiQuery({ name: "status", required: false, type: String, description: "Filter by status" })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: PaginatedApiSuccessEnvelopeDto })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto })
  @Get("invoices")
  async listInvoices(@Query("page") page = "1", @Query("limit") limit = "20", @Query("status") status?: string) {
    const p = Math.max(1, parseInt(page, 10) || 1);
    const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const where: any = { deletedAt: null };
    if (status) where.status = status as any;
    const [rows, total] = await Promise.all([
      this.prisma.invoice.findMany({
        where,
        skip: (p - 1) * l,
        take: l,
        include: { company: { select: { name: true } } },
        orderBy: { issueDate: "desc" },
      }),
      this.prisma.invoice.count({ where }),
    ]);
    const items = rows.map((r) => ({
      id: r.id,
      invoiceNumber: r.invoiceNumber,
      companyId: r.companyId,
      companyName: r.company?.name ?? "",
      status: r.status,
      currency: r.currency,
      grandTotal: r.grandTotal,
      amountPaid: r.amountPaid,
      issueDate: r.issueDate,
      dueDate: r.dueDate,
    }));
    return { items, total, page: p, limit: l };
  }

  // =========================================================================
  // Staff role / status management (staff.manage) + Trials + Notifications
  // =========================================================================

  @PlatformOnly()
  @RequirePlatformPermission("staff.manage")
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Staff")
  @ApiOperation({ summary: "Change a platform staff role (self-protected)", description: "Change a platform staff role (self-protected). Authentication: Bearer JWT (platform staff only). Required permission: staff.manage." })
  @ApiParam({ name: "id", description: "Resource identifier", type: String, example: "usr_staff_456" })
  @ApiBody({ type: ChangeStaffRoleDto, required: true, schema: { example: { role: "SUPPORT" } } })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto, schema: { example: { data: { id: "usr_staff_456", email: "staff@darrow.local", platformRole: "SUPPORT" }, message: "Staff role changed" } } })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto, schema: { example: { statusCode: 400, message: "Validation failed" } } })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto, schema: { example: { statusCode: 401, message: "Missing/invalid bearer token" } } })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto, schema: { example: { statusCode: 403, message: "Platform administrators cannot change their own role" } } })
  @ApiResponse({ status: 404, description: "Referenced resource not found", type: ApiErrorResponseDto, schema: { example: { statusCode: 404, message: "Platform staff not found" } } })
  @ApiResponse({ status: 409, description: "Conflict with current state", type: ApiErrorResponseDto, schema: { example: { statusCode: 409, message: "Conflict with current state" } } })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto, schema: { example: { statusCode: 500, message: "Unexpected server error" } } })
  @Patch("staff/:id/role")
  async changeStaffRole(@Request() req: any, @Param("id") id: string, @Body() body: ChangeStaffRoleDto) {
    const actor = actorOf(req);
    if (id === actor.actorId) {
      throw new ForbiddenException("Platform administrators cannot change their own role");
    }
    const target = await this.prisma.user.findUnique({ where: { id } });
    if (!target || !target.isPlatformAdmin) throw new NotFoundException("Platform staff not found");
    const updated = await this.prisma.user.update({
      where: { id },
      data: { platformRole: body.role },
      select: { id: true, email: true, platformRole: true },
    });
    await audit(this.prisma, this.audit, actor, "STAFF_ROLE_CHANGED", "SECURITY", "User", id, null, {
      previousRole: target.platformRole,
      newRole: body.role,
    });
    return updated;
  }

  @PlatformOnly()
  @RequirePlatformPermission("staff.manage")
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Staff")
  @ApiOperation({ summary: "Activate/deactivate platform staff (self-protected)", description: "Activate/deactivate platform staff (self-protected). Authentication: Bearer JWT (platform staff only). Required permission: staff.manage." })
  @ApiParam({ name: "id", description: "Resource identifier", type: String })
  @ApiBody({ description: "Request body", schema: { type: "object", properties: { enabled: { type: "boolean", example: true } }, required: ["enabled"] } })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: "Referenced resource not found", type: ApiErrorResponseDto })
  @ApiResponse({ status: 409, description: "Conflict with current state", type: ApiErrorResponseDto })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto })
  @Patch("staff/:id/status")
  async changeStaffStatus(@Request() req: any, @Param("id") id: string, @Body() body: { isActive: boolean }) {
    const actor = actorOf(req);
    if (id === actor.actorId) {
      throw new ForbiddenException("Platform administrators cannot deactivate their own account");
    }
    const target = await this.prisma.user.findUnique({ where: { id } });
    if (!target || !target.isPlatformAdmin) throw new NotFoundException("Platform staff not found");
    await this.prisma.user.update({ where: { id }, data: { isPlatformAdmin: body.isActive } });
    await audit(this.prisma, this.audit, actor, body.isActive ? "STAFF_ACTIVATED" : "STAFF_DEACTIVATED", "SECURITY", "User", id, null, {});
    return { id, isActive: body.isActive };
  }

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Roles & Permissions")
  @ApiOperation({ summary: "List platform roles and their permissions", description: "List platform roles and their permissions. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only." })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto })
  @Get("roles")
  async listRoles() {
    return {
      roles: PLATFORM_ROLES.map((role) => ({ role, permissions: ROLE_PERMISSIONS[role] })),
      permissions: PLATFORM_PERMISSIONS,
    };
  }

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Jobs")
  @ApiOperation({ summary: "List platform jobs and status", description: "List platform jobs and status. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only." })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto })
  @Get("jobs")
  async listJobs() {
    return { jobs: await this.jobs.listStatuses() };
  }

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Jobs")
  @ApiOperation({ summary: "List persisted job runs", description: "List persisted job runs. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only." })
  @ApiQuery({ name: "jobKey", required: false, type: String, description: "Filter runs by job key" })
  @ApiQuery({ name: "limit", required: false, type: Number, description: "Page size, capped at 100 (default 20)" })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto })
  @Get("jobs/runs")
  async listJobRuns(@Query("jobKey") jobKey?: string, @Query("limit") limit = "50") {
    return { items: await this.jobs.listRuns(jobKey, parseInt(limit, 10) || 50) };
  }

  @PlatformOnly()
  @RequirePlatformPermission("operations.manage")
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Jobs")
  @ApiOperation({ summary: "Run a platform job now (operations.manage)", description: "Run a platform job now (operations.manage). Authentication: Bearer JWT (platform staff only). Required permission: operations.manage." })
  @ApiParam({ name: "key", description: "Platform job key (for example trial_expiration)", type: String, example: "trial_expiration" })
  @ApiCreatedResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto, schema: { example: { data: { key: "trial_expiration", processed: 3 }, message: "Job executed" } } })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto, schema: { example: { statusCode: 400, message: "Validation failed" } } })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto, schema: { example: { statusCode: 401, message: "Missing/invalid bearer token" } } })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto, schema: { example: { statusCode: 403, message: "Not platform staff or missing required permission" } } })
  @ApiResponse({ status: 404, description: "Referenced resource not found", type: ApiErrorResponseDto, schema: { example: { statusCode: 404, message: "Job not found" } } })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto, schema: { example: { statusCode: 500, message: "Unexpected server error" } } })
  @Post("jobs/:key/run")
  async runJob(@Request() req: any, @Param("key") key: string) {
    const actor = actorOf(req);
    const result = await this.jobs.runNow(key, actor.actorId);
    if (!result) throw new NotFoundException("Job not found");
    await audit(this.prisma, this.audit, actor, "JOB_RUN", "OPERATIONS", "PlatformJob", key, null, { processed: result.processed });
    return { key, ...result };
  }

  @PlatformOnly()
  @RequirePlatformPermission("operations.manage")
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Jobs")
  @ApiOperation({ summary: "Enable or disable a platform job (operations.manage)", description: "Enable or disable a platform job (operations.manage). Authentication: Bearer JWT (platform staff only). Required permission: operations.manage." })
  @ApiParam({ name: "key", description: "Platform job key (for example trial_expiration)", type: String, example: "trial_expiration" })
  @ApiBody({ description: "Request body", schema: { type: "object", properties: { enabled: { type: "boolean", example: true } }, required: ["enabled"], example: { enabled: true } } })
  @ApiCreatedResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto, schema: { example: { data: { key: "trial_expiration", enabled: true }, message: "Job enabled" } } })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto, schema: { example: { statusCode: 400, message: "Validation failed" } } })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto, schema: { example: { statusCode: 401, message: "Missing/invalid bearer token" } } })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto, schema: { example: { statusCode: 403, message: "Not platform staff or missing required permission" } } })
  @ApiResponse({ status: 404, description: "Referenced resource not found", type: ApiErrorResponseDto, schema: { example: { statusCode: 404, message: "Job not found" } } })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto, schema: { example: { statusCode: 500, message: "Unexpected server error" } } })
  @Post("jobs/:key/enable")
  async enableJob(@Request() req: any, @Param("key") key: string, @Body() body: { enabled: boolean }) {
    const actor = actorOf(req);
    const ok = this.jobs.setEnabled(key, body.enabled);
    if (!ok) throw new NotFoundException("Job not found");
    await audit(this.prisma, this.audit, actor, body.enabled ? "JOB_ENABLED" : "JOB_DISABLED", "OPERATIONS", "PlatformJob", key, null, {});
    return { key, enabled: body.enabled };
  }

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Trials")
  @ApiOperation({ summary: "List trial claims", description: "List trial claims. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only. Returns HTTP 201 (NestJS default for POST)." })
  @ApiQuery({ name: "page", required: false, type: Number, description: "1-based page number (default 1)" })
  @ApiQuery({ name: "limit", required: false, type: Number, description: "Page size, capped at 100 (default 20)" })
  @ApiQuery({ name: "status", required: false, type: String, description: "Filter by status" })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: PaginatedApiSuccessEnvelopeDto })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto })
  @Get("trials")
  async listTrials(@Query("page") page = "1", @Query("limit") limit = "20", @Query("status") status?: string) {
    const p = Math.max(1, parseInt(page, 10) || 1);
    const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const now = new Date();
    const where: any = {};
    if (status === "ACTIVE") where.status = "ACTIVE";
    else if (status === "EXPIRED") where.status = "EXPIRED";
    else if (status === "CONVERTED") where.status = "CONVERTED";
    else if (status === "EXPIRING") {
      where.status = "ACTIVE";
      where.expiresAt = { gte: now, lte: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000) };
    }
    const [rows, total] = await Promise.all([
      this.prisma.trialClaim.findMany({
        where,
        skip: (p - 1) * l,
        take: l,
        include: { company: { select: { name: true } } },
        orderBy: { claimedAt: "desc" },
      }),
      this.prisma.trialClaim.count({ where }),
    ]);
    const items = rows.map((t) => {
      const ms = t.expiresAt.getTime() - now.getTime();
      return {
        id: t.id,
        companyId: t.companyId,
        companyName: t.company.name,
        status: t.status,
        claimedAt: t.claimedAt,
        expiresAt: t.expiresAt,
        daysRemaining: Math.max(0, Math.ceil(ms / (24 * 60 * 60 * 1000))),
      };
    });
    return { items, total, page: p, limit: l };
  }

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Notifications")
  @ApiOperation({ summary: "List platform notifications", description: "List platform notifications. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only." })
  @ApiQuery({ name: "page", required: false, type: Number, description: "1-based page number (default 1)" })
  @ApiQuery({ name: "limit", required: false, type: Number, description: "Page size, capped at 100 (default 20)" })
  @ApiQuery({ name: "unread", required: false, type: String, description: "Set to true for unread notifications only" })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: PaginatedApiSuccessEnvelopeDto })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto })
  @Get("notifications")
  async listNotifications(@Query("page") page = "1", @Query("limit") limit = "20", @Query("unread") unread?: string) {
    const p = Math.max(1, parseInt(page, 10) || 1);
    const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const where: any = unread === "true" ? { read: false } : {};
    const [rows, total, unreadCount] = await Promise.all([
      this.prisma.platformNotification.findMany({ where, skip: (p - 1) * l, take: l, orderBy: { createdAt: "desc" } }),
      this.prisma.platformNotification.count({ where }),
      this.prisma.platformNotification.count({ where: { read: false } }),
    ]);
    return { items: rows, total, unread: unreadCount, page: p, limit: l };
  }

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Notifications")
  @ApiOperation({ summary: "Mark one platform notification as read", description: "Mark one platform notification as read. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only." })
  @ApiParam({ name: "id", description: "Resource identifier", type: String })
  @ApiCreatedResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: "Referenced resource not found", type: ApiErrorResponseDto })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto })
  @Post("notifications/:id/read")
  async markNotificationRead(@Param("id") id: string) {
    await this.prisma.platformNotification.update({ where: { id }, data: { read: true } });
    return { id, read: true };
  }

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Notifications")
  @ApiOperation({ summary: "Mark all platform notifications as read", description: "Mark all platform notifications as read. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only. Returns HTTP 201 (NestJS default for POST)." })
  @ApiCreatedResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto })
  @Post("notifications/read-all")
  async markAllNotificationsRead() {
    await this.prisma.platformNotification.updateMany({ where: { read: false }, data: { read: true } });
    return { ok: true };
  }

  // =========================================================================
  // Effective access / history / core sync (centralized plan management)
  // =========================================================================

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Entitlements")
  @ApiOperation({ summary: "View effective module access for a company", description: "Returns every active catalog module with allowed=true/false and the deterministic reason. Authentication: Bearer JWT (platform staff only). Base platform-admin gate only." })
  @ApiParam({ name: "companyId", description: "Company (tenant) identifier", type: String })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff", type: ApiErrorResponseDto })
  @ApiResponse({ status: 404, description: "Company not found", type: ApiErrorResponseDto })
  @Get("companies/:companyId/effective-access")
  async getCompanyEffectiveAccess(@Param("companyId") companyId: string) {
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
    if (!company) throw new NotFoundException("Company not found");
    return this.entitlements.getEffectiveAccess(companyId);
  }

  @PlatformOnly()
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Entitlements")
  @ApiOperation({ summary: "View subscription/entitlement history for a company", description: "Returns SubscriptionHistory rows (plan/status transitions). Authentication: Bearer JWT (platform staff only). Base platform-admin gate only." })
  @ApiParam({ name: "companyId", description: "Company (tenant) identifier", type: String })
  @ApiOkResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto })
  @ApiResponse({ status: 403, description: "Not platform staff", type: ApiErrorResponseDto })
  @Get("companies/:companyId/subscription-history")
  async getCompanySubscriptionHistory(@Param("companyId") companyId: string) {
    return this.prisma.subscriptionHistory.findMany({
      where: { companyId },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
  }

  @PlatformOnly()
  @RequirePlatformPermission("plans.write")
  /** @swagger-doc-generated */
  @ApiTags("Platform", "Entitlements")
  @ApiOperation({ summary: "Ensure all core modules are entitled on a plan", description: "Idempotently adds/updates PlanEntitlement rows for every core module (crm, tasks, hr_core, finance, projects). Does not remove add-on entitlements. Authentication: Bearer JWT (platform staff only). Required permission: plans.write." })
  @ApiParam({ name: "planId", description: "Subscription plan identifier", type: String, example: "plan_xyz789" })
  @ApiCreatedResponse({ description: "Success (envelope { data, message })", type: ApiSuccessEnvelopeDto, schema: { example: { data: { planId: "plan_xyz789", planCode: "pro", coreModules: ["crm", "tasks", "hr_core", "finance", "projects"] }, message: "Core modules synced" } } })
  @ApiResponse({ status: 400, description: "Validation or business-rule failure", type: ApiErrorResponseDto, schema: { example: { statusCode: 400, message: "Validation failed" } } })
  @ApiResponse({ status: 401, description: "Missing/invalid bearer token", type: ApiErrorResponseDto, schema: { example: { statusCode: 401, message: "Missing/invalid bearer token" } } })
  @ApiResponse({ status: 403, description: "Not platform staff or missing required permission", type: ApiErrorResponseDto, schema: { example: { statusCode: 403, message: "Not platform staff or missing required permission" } } })
  @ApiResponse({ status: 404, description: "Plan not found", type: ApiErrorResponseDto, schema: { example: { statusCode: 404, message: "Plan not found" } } })
  @ApiResponse({ status: 500, description: "Unexpected server error", type: ApiErrorResponseDto, schema: { example: { statusCode: 500, message: "Unexpected server error" } } })
  @Post("plans/:planId/sync-core")
  async syncPlanCore(@Request() req: any, @Param("planId") planId: string) {
    const actor = actorOf(req);
    const plan = await this.prisma.subscriptionPlan.findUnique({ where: { id: planId }, select: { id: true, code: true } });
    if (!plan) throw new NotFoundException("Plan not found");
    for (const moduleKey of CORE_MODULE_KEYS) {
      await this.prisma.planEntitlement.upsert({
        where: { planId_moduleKey: { planId, moduleKey } },
        create: { planId, moduleKey, isIncluded: true },
        update: { isIncluded: true },
      });
    }
    await audit(this.prisma, this.audit, actor, "PLAN_CORE_SYNCED", "ENTITLEMENT", "SubscriptionPlan", planId, null, {
      planCode: plan.code,
      coreModules: [...CORE_MODULE_KEYS],
    });
    return { planId, planCode: plan.code, coreModules: [...CORE_MODULE_KEYS] };
  }
}
