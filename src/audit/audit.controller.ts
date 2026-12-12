import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { Type } from "class-transformer";
import { IsIn, IsInt, IsISO8601, IsOptional, IsString, Max, Min } from "class-validator";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard.js";
import { PermissionsGuard } from "../auth/guards/permissions.guard.js";
import { RequirePermission } from "../auth/decorators/require-permission.decorator.js";
import { PlatformOnly } from "../auth/decorators/platform-only.decorator.js";
import { CurrentUser } from "../auth/decorators/current-user.decorator.js";
import { ResponseMessage } from "../common/decorators/response-message.decorator.js";
import { AuditService } from "./audit.service.js";
import type { AuditListOptions } from "./audit.service.js";

interface CreateAuditDto {
  action: string;
  resourceType: string;
  resourceId?: string;
  before?: unknown;
  after?: unknown;
  ip?: string;
}

/** E2: validated list query (actor/action/entity/date filters + pagination/sorting). */
export class AuditListQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;

  /** Alternative paging alias; offset takes precedence when both are supplied. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @IsString()
  actorUserId?: string;

  @IsOptional()
  @IsString()
  action?: string;

  @IsOptional()
  @IsString()
  resourceType?: string;

  @IsOptional()
  @IsString()
  resourceId?: string;

  @IsOptional()
  @IsString()
  companyId?: string;

  @IsOptional()
  @IsISO8601()
  startDate?: string;

  @IsOptional()
  @IsISO8601()
  endDate?: string;

  @IsOptional()
  @IsIn(["createdAt"])
  sortBy?: string;

  @IsOptional()
  @IsIn(["asc", "desc"])
  sortDir?: string;
}

function toAuditOptions(options: AuditListQueryDto | Record<string, unknown>): AuditListOptions {
  const raw = options as AuditListQueryDto;
  const limit = raw.limit !== undefined ? Number(raw.limit) : undefined;
  let offset = raw.offset !== undefined ? Number(raw.offset) : undefined;
  if (offset === undefined && raw.page !== undefined) {
    const page = Math.max(1, Math.floor(Number(raw.page)) || 1);
    offset = (page - 1) * Math.min(100, Math.max(1, limit ?? 50));
  }
  const parseDate = (value?: string, field?: string): Date | undefined => {
    if (!value) return undefined;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException(`Invalid ${field ?? "date"}`);
    }
    return date;
  };
  const startDate = parseDate(raw.startDate, "startDate");
  const endDate = parseDate(raw.endDate, "endDate");
  if (startDate && endDate && startDate.getTime() > endDate.getTime()) {
    throw new BadRequestException("startDate must be before endDate");
  }
  return {
    limit,
    offset,
    actorUserId: raw.actorUserId,
    action: raw.action,
    resourceType: raw.resourceType,
    resourceId: raw.resourceId,
    companyId: raw.companyId,
    startDate,
    endDate,
    sortBy: raw.sortBy,
    sortDir: raw.sortDir,
  };
}

@Controller("audit")
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  /** WP-10: Create a new audit log entry */
  @Post()
  @RequirePermission("company.manage")
  @ResponseMessage("Audit log created")
  async create(
    @Body() dto: CreateAuditDto,
    @CurrentUser() user: any
  ) {
    // Derive companyId exclusively from authenticated context — NEVER trust client-supplied companyId
    const companyId = user.companyId;
    if (!companyId) {
      throw new BadRequestException("companyId not found in user context");
    }

    // Derive actorUserId exclusively from authenticated context — NEVER trust actorUserId supplied by frontend
    const actorUserId = user.id;
    if (!actorUserId) {
      throw new BadRequestException("actorUserId not found in user context");
    }

    // Enforce: actor must belong to the company they are creating audit for.
    await this.auditService.assertActiveMembership(companyId, actorUserId);

    const result = await this.auditService.record(
      companyId,
      actorUserId,
      dto
    );

    return result;
  }

  /** WP-10: Get recent audit logs for the user's company */
  @Get("recent")
  @RequirePermission("company.view")
  @ResponseMessage("Recent audit logs retrieved")
  async getRecent(
    @CurrentUser() user: any,
    @Query() options: AuditListQueryDto
  ) {
    const companyId = user.companyId;
    if (!companyId) {
      throw new BadRequestException("companyId not found in user context");
    }

    return this.auditService.getCompanyLogs(companyId, toAuditOptions(options ?? {}));
  }

  /** WP-10: Get audit logs for a specific company (admin only) */
  @Get("company/:companyId")
  @RequirePermission("company.view")
  @ResponseMessage("Company audit logs retrieved")
  async getCompanyLogs(
    @Param("companyId") companyId: string,
    @CurrentUser() user: any,
    @Query() options: AuditListQueryDto
  ) {
    // Enforce: users can only access their own company's audit logs
    if (companyId !== user.companyId) {
      throw new BadRequestException("Cannot access another company's audit logs");
    }

    return this.auditService.getCompanyLogs(companyId, toAuditOptions(options ?? {}));
  }

  /**
   * E2: List audit events in the caller's company scope.
   * Filters: actorUserId, action, resourceType, resourceId, startDate, endDate.
   * Sorting: sortBy=createdAt, sortDir=asc|desc. Pagination: limit/offset (or page).
   * AuditLog is immutable through company APIs — there are no update/delete routes.
   */
  @Get()
  @RequirePermission("company.view")
  @ResponseMessage("Audit logs retrieved")
  async listOwn(
    @CurrentUser() user: any,
    @Query() options: AuditListQueryDto
  ) {
    const companyId = user.companyId;
    if (!companyId) {
      throw new BadRequestException("companyId not found in user context");
    }
    return this.auditService.getCompanyLogs(companyId, toAuditOptions(options ?? {}));
  }

  /**
   * E2: Platform-level administrative list across companies.
   * Platform staff only (@PlatformOnly via PermissionsGuard). Optional
   * companyId filter narrows to one tenant; omitted = all tenants.
   */
  @Get("platform")
  @PlatformOnly()
  @ResponseMessage("Platform audit logs retrieved")
  async listPlatform(
    @CurrentUser() user: any,
    @Query() options: AuditListQueryDto
  ) {
    if (!user?.isPlatformAdmin) {
      throw new BadRequestException("Platform admin access required");
    }
    return this.auditService.listPlatformLogs(toAuditOptions(options ?? {}));
  }

  /** E2: Platform-level event detail (any company). */
  @Get("platform/:id")
  @PlatformOnly()
  @ResponseMessage("Platform audit log retrieved")
  async getPlatformById(
    @CurrentUser() user: any,
    @Param("id") id: string
  ) {
    if (!user?.isPlatformAdmin) {
      throw new BadRequestException("Platform admin access required");
    }
    return this.auditService.getByIdPlatform(id);
  }

  /** E2: Event detail within the caller's company scope (404 outside scope). */
  @Get(":id")
  @RequirePermission("company.view")
  @ResponseMessage("Audit log retrieved")
  async getById(
    @CurrentUser() user: any,
    @Param("id") id: string
  ) {
    const companyId = user.companyId;
    if (!companyId) {
      throw new BadRequestException("companyId not found in user context");
    }
    return this.auditService.getByIdForCompany(companyId, id);
  }
}
