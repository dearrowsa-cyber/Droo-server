import { BadRequestException, NotFoundException, Injectable } from "@nestjs/common";
import { PrismaService } from "../common/prisma.service.js";
import { AuditLog, Prisma } from "@prisma/client";

/** Redaction list: keys/paths that must be omitted from before/after Json fields. */
const SENSITIVE_PATTERNS = [
  "password",
  "passw",
  "token",
  "secret",
  "api_key",
  "api-key",
  "ssn",
  "social_security",
  "salary",
  "credit_card",
  "cvv",
  " bank_account",
];

/**
 * Sanitize a JSON value by removing or redacting sensitive fields.
 * Recursively processes objects and arrays.
 * Gate B1: returns a Prisma-compatible JSON input value (no `any` casts).
 * Non-JSON primitives (bigint/symbol/function) are coerced to strings so the
 * result is always serializable; undefined object entries are omitted, which
 * matches JSON serialization semantics.
 */
function sanitizeJsonValue(value: unknown): Prisma.InputJsonValue | null | undefined {
  if (value === null || value === undefined) return value;

  if (typeof value === "string") {
    // Mask potential secret strings that look like values
    const lower = value.toLowerCase();
    if (
      lower.includes("password") ||
      lower.includes("token") ||
      lower.includes("secret") ||
      lower.includes("api_key") ||
      lower.includes("ssn") ||
      lower.includes("salary")
    ) {
      return value.replace(/./g, "*");
    }
    return value;
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((entry) => sanitizeJsonValue(entry) ?? null);
  }

  if (typeof value === "object") {
    const sanitized: Record<string, Prisma.InputJsonValue | null> = {};
    for (const [key, val] of Object.entries(value) as [string, unknown][]) {
      // Check if the key itself is a sensitive field name
      const lowerKey = key.toLowerCase();
      if (
        SENSITIVE_PATTERNS.some((pattern) => lowerKey.includes(pattern))
      ) {
        // Omit this key entirely if it's clearly sensitive
        continue;
      }
      const sanitizedVal = sanitizeJsonValue(val);
      if (sanitizedVal !== undefined) {
        sanitized[key] = sanitizedVal;
      }
    }
    return sanitized;
  }

  // Non-JSON primitive (bigint, symbol, function): store a string representation
  return String(value);
}

/** WP-10: Create a new audit log entry */
interface CreateAuditDto {
  actorUserId?: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  before?: unknown;
  after?: unknown;
  ip?: string;
  companyId?: string;
}

/** WP-10: Response DTO for audit log entries */
interface AuditLogResponse {
  id: string;
  companyId?: string;
  actorUserId?: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  before?: unknown;
  after?: unknown;
  ip?: string;
  createdAt: string;
}

/** WP-10: Sanitize before/after data before persisting */
function redactSensitiveData(data: unknown): Prisma.InputJsonValue | null | undefined {
  return sanitizeJsonValue(data);
}

/** Extended list options (E2): entity filter, sorting, optional platform scope. */
export interface AuditListOptions {
  limit?: number;
  offset?: number;
  actorUserId?: string;
  action?: string;
  resourceType?: string;
  resourceId?: string;
  companyId?: string;
  startDate?: Date;
  endDate?: Date;
  sortBy?: string;
  sortDir?: string;
}

const AUDIT_LIST_MAX_LIMIT = 100;

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /** Convenience wrapper for services passing a single audit payload object. */
  async log(dto: CreateAuditDto & { companyId: string; actorUserId: string }): Promise<AuditLogResponse> {
    return this.record(dto.companyId, dto.actorUserId, dto);
  }

  /** Create a new audit log entry (with sensitive data redaction) */
  async record(
    companyId: string,
    actorUserId: string,
    dto: CreateAuditDto
  ): Promise<AuditLogResponse> {
    const sanitizedBefore = redactSensitiveData(dto.before);
    const sanitizedAfter = redactSensitiveData(dto.after);

    const created = await this.prisma.auditLog.create({
      data: {
        companyId,
        actorUserId,
        action: dto.action,
        resourceType: dto.resourceType,
        resourceId: dto.resourceId,
        // Gate B1: Prisma nullable Json columns require explicit null markers
        // (DbNull = SQL NULL when absent; JsonNull = JSON null when sanitized).
        before: dto.before !== undefined ? (sanitizedBefore ?? Prisma.JsonNull) : Prisma.DbNull,
        after: dto.after !== undefined ? (sanitizedAfter ?? Prisma.JsonNull) : Prisma.DbNull,
        ip: dto.ip,
        createdAt: new Date(),
      },
    });

    return {
      id: created.id,
      companyId: created.companyId ?? undefined,
      actorUserId: created.actorUserId ?? undefined,
      action: created.action,
      resourceType: created.resourceType,
      resourceId: created.resourceId ?? undefined,
      before: created.before,
      after: created.after,
      ip: created.ip ?? undefined,
      createdAt: created.createdAt.toISOString(),
    };
  }

  /**
   * Gate B1: public membership check used by the controller before recording.
   * Replaces the controller's former direct access to the private prisma field.
   * Behavior preserved: throws BadRequestException when the actor is not an
   * ACTIVE member of the company.
   */
  async assertActiveMembership(companyId: string, actorUserId: string): Promise<void> {
    const membership = await this.prisma.companyMembership.findFirst({
      where: {
        userId: actorUserId,
        companyId,
        status: "ACTIVE",
      },
    });
    if (!membership) {
      throw new BadRequestException("Actor is not an active member of this company");
    }
  }

  /**
   * Get audit logs with pagination, filtering and sorting.
   * E2: filters cover actor, action, entity (resourceType + resourceId) and
   * date range; sorting is whitelisted to createdAt asc/desc. Company scope is
   * always applied when companyId is provided (company APIs always pass the
   * authenticated user's company). Rows are read-only here — AuditLog is
   * immutable through ordinary company APIs (no update/delete operations).
   */
  async getRecent(
    companyId: string,
    options: AuditListOptions = {}
  ): Promise<{ records: AuditLogResponse[]; total: number; page: number; limit: number }> {
    return this.listLogs({ ...options, companyId });
  }

  /** Company-scoped list with the extended E2 options. */
  async getCompanyLogs(
    companyId: string,
    options: AuditListOptions = {}
  ): Promise<{ records: AuditLogResponse[]; total: number; page: number; limit: number }> {
    return this.listLogs({ ...options, companyId });
  }

  /**
   * Platform-level list across companies (E2 administrative access).
   * Callers must be authorized platform admins at the controller layer
   * (@PlatformOnly); companyId filter is optional here.
   */
  async listPlatformLogs(
    options: AuditListOptions = {}
  ): Promise<{ records: AuditLogResponse[]; total: number; page: number; limit: number }> {
    return this.listLogs(options);
  }

  async listLogs(
    options: AuditListOptions = {}
  ): Promise<{ records: AuditLogResponse[]; total: number; page: number; limit: number }> {
    const limit = Math.min(
      AUDIT_LIST_MAX_LIMIT,
      Math.max(1, Math.floor(Number(options.limit)) || 50),
    );
    const offset = Math.max(0, Math.floor(Number(options.offset)) || 0);
    const sortDir: "asc" | "desc" = options.sortDir === "asc" ? "asc" : "desc";
    const { actorUserId, action, resourceType, resourceId, companyId, startDate, endDate } = options;

    if (startDate && Number.isNaN(startDate.getTime())) {
      throw new BadRequestException("Invalid startDate");
    }
    if (endDate && Number.isNaN(endDate.getTime())) {
      throw new BadRequestException("Invalid endDate");
    }
    if (startDate && endDate && startDate.getTime() > endDate.getTime()) {
      throw new BadRequestException("startDate must be before endDate");
    }

    const where: Prisma.AuditLogWhereInput = {};
    if (companyId) where.companyId = companyId;
    if (actorUserId) where.actorUserId = actorUserId;
    if (action) where.action = action;
    if (resourceType) where.resourceType = resourceType;
    if (resourceId) where.resourceId = resourceId;
    if (startDate || endDate) {
      where.createdAt = {};
      if (startDate) where.createdAt.gte = startDate;
      if (endDate) where.createdAt.lte = endDate;
    }

    const [records, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: sortDir },
        skip: offset,
        take: limit,
        select: {
          id: true,
          companyId: true,
          actorUserId: true,
          action: true,
          resourceType: true,
          resourceId: true,
          before: true,
          after: true,
          ip: true,
          createdAt: true,
        },
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    const page = Math.floor(offset / limit) + 1;
    return {
      records: records.map((r) => this.toResponse(r)),
      total,
      page,
      limit,
    };
  }

  /** Retrieve one event within a company scope (E2 detail; 404 outside scope). */
  async getByIdForCompany(companyId: string, id: string): Promise<AuditLogResponse> {
    const row = await this.prisma.auditLog.findFirst({
      where: { id, companyId },
    });
    if (!row) {
      throw new NotFoundException("Audit log not found");
    }
    return this.toResponse(row);
  }

  /** Retrieve one event at platform level (E2 detail for platform admins). */
  async getByIdPlatform(id: string): Promise<AuditLogResponse> {
    const row = await this.prisma.auditLog.findUnique({ where: { id } });
    if (!row) {
      throw new NotFoundException("Audit log not found");
    }
    return this.toResponse(row);
  }

  private toResponse(r: AuditLog): AuditLogResponse {
    return {
      id: r.id,
      companyId: r.companyId ?? undefined,
      actorUserId: r.actorUserId ?? undefined,
      action: r.action,
      resourceType: r.resourceType,
      resourceId: r.resourceId ?? undefined,
      before: r.before,
      after: r.after,
      ip: r.ip ?? undefined,
      createdAt: r.createdAt.toISOString(),
    };
  }
}