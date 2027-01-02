import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiTags, ApiBearerAuth, ApiOperation, ApiBody, ApiParam, ApiQuery, ApiResponse } from "@nestjs/swagger";

import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard.js";
import { PermissionsGuard } from "../auth/guards/permissions.guard.js";
import { EntitlementGuard } from "../entitlements/entitlement.guard.js";
import { RequireModule } from "../entitlements/require-module.decorator.js";
import { RequirePermission } from "../auth/decorators/require-permission.decorator.js";
import { CurrentUser } from "../auth/decorators/current-user.decorator.js";
import { Access } from "../authorization/access.decorator.js";
import type { AccessContext } from "../authorization/authorization.service.js";
import { ResponseMessage } from "../common/decorators/response-message.decorator.js";
import {
  CreateScheduleTemplateBody,
  UpdateScheduleTemplateBody,
  CreateScheduleAssignmentBody,
  UpdateScheduleAssignmentBody,
} from "./schedule.controller.js";
import { ScheduleTemplatesService, ScheduleAssignmentsService } from "./schedule.service.js";
import {
  CreateLatenessPolicyBody,
  UpdateLatenessPolicyBody,
  assertMayTransitionDeduction,
} from "./lateness.controller.js";
import { AttendanceService } from "./attendance.service.js";
import { callerUserId, holdsAny, readableEmployee } from "./own-records.js";
import { LatenessPoliciesService, DeductionCasesService } from "./lateness.service.js";
import { DailyReportsService } from "./daily-reports.service.js";
import { PrismaService } from "../common/prisma.service.js";
import { CreateDailyReportBody } from "./daily-reports.controller.js";

/**
 * The people screens call these paths; the logic already exists under other
 * paths. This controller mounts the names the frontend uses and delegates to
 * the same services, so there is one implementation and two ways in.
 *
 *   /hr/schedule-templates    -> hr/schedules/templates
 *   /hr/schedule-assignments  -> hr/schedules/assignments
 *   /hr/lateness-policies     -> hr/lateness/policies
 *   /hr/deduction-cases       -> hr/lateness/cases
 *   /daily-reports            -> hr/daily-reports
 */
@UseGuards(JwtAuthGuard, EntitlementGuard, PermissionsGuard)
@RequireModule("hr_core")
@Controller()
export class HrCompatController {
  constructor(
    private readonly templates: ScheduleTemplatesService,
    private readonly assignments: ScheduleAssignmentsService,
    private readonly policies: LatenessPoliciesService,
    private readonly cases: DeductionCasesService,
    private readonly dailyReports: DailyReportsService,
    private readonly prisma: PrismaService,
    private readonly attendance: AttendanceService,
  ) {}

  // ---------------- schedule templates ----------------

  @Get("hr/schedule-templates")
@ApiResponse({ status: 200, description: "Successful response" })
@ApiResponse({ status: 401, description: "Unauthorized - missing or invalid bearer token" })
@ApiResponse({ status: 403, description: "Forbidden - insufficient permissions" })
@ApiResponse({ status: 404, description: "Resource not found" })
@ApiOperation({ summary: "عرض list (hr/schedule-templates)", description: "hr/schedule-templates" })
@ApiOperation({ summary: "عرض list (hr/schedule-templates)", description: "hr/schedule-templates" })

  @RequirePermission("people.view")
  listTemplates(@CurrentUser() user: any) {
    return this.templates.list(user.companyId);
  }

  @Get("hr/schedule-templates/:id")
@ApiResponse({ status: 200, description: "Successful response" })
@ApiResponse({ status: 401, description: "Unauthorized - missing or invalid bearer token" })
@ApiResponse({ status: 403, description: "Forbidden - insufficient permissions" })
@ApiResponse({ status: 404, description: "Resource not found" })
@ApiOperation({ summary: "عرض list (hr/schedule-templates/:id)", description: "hr/schedule-templates/:id" })
@ApiOperation({ summary: "عرض list (hr/schedule-templates/:id)", description: "hr/schedule-templates/:id" })

  @RequirePermission("people.view")
  getTemplate(@Param("id") id: string, @CurrentUser() user: any) {
    return this.templates.get(user.companyId, id);
  }

  @Post("hr/schedule-templates")
@ApiResponse({ status: 201, description: "Resource created successfully" })
@ApiResponse({ status: 400, description: "Validation error - invalid fields" })
@ApiResponse({ status: 401, description: "Unauthorized" })
@ApiResponse({ status: 403, description: "Forbidden" })
@ApiResponse({ status: 404, description: "Resource not found" })
@ApiResponse({ status: 409, description: "Conflict - duplicate resource" })
@ApiOperation({ summary: "إنشاء list (hr/schedule-templates)", description: "hr/schedule-templates" })
@ApiOperation({ summary: "إنشاء list (hr/schedule-templates)", description: "hr/schedule-templates" })

  @RequirePermission("people.manage_employees")
  @ResponseMessage("Schedule template created")
  createTemplate(@Body() body: CreateScheduleTemplateBody, @CurrentUser() user: any) {
    return this.templates.create(user.companyId, user.id, body);
  }

  @Put("hr/schedule-templates/:id")
@ApiResponse({ status: 200, description: "Resource updated successfully" })
@ApiResponse({ status: 400, description: "Validation error" })
@ApiResponse({ status: 401, description: "Unauthorized" })
@ApiResponse({ status: 403, description: "Forbidden" })
@ApiResponse({ status: 404, description: "Resource not found" })
@ApiOperation({ summary: "تعديل list (hr/schedule-templates/:id)", description: "hr/schedule-templates/:id" })
@ApiOperation({ summary: "تعديل list (hr/schedule-templates/:id)", description: "hr/schedule-templates/:id" })

  @RequirePermission("people.manage_employees")
  @ResponseMessage("Schedule template updated")
  updateTemplate(
    @Param("id") id: string,
    @Body() body: UpdateScheduleTemplateBody,
    @Query("reason") reason: string,
    @CurrentUser() user: any,
  ) {
    return this.templates.update(user.companyId, user.id, id, body, reason || "—");
  }

  // ---------------- schedule assignments ----------------

  @Get("hr/schedule-assignments")
@ApiResponse({ status: 200, description: "Successful response" })
@ApiResponse({ status: 401, description: "Unauthorized - missing or invalid bearer token" })
@ApiResponse({ status: 403, description: "Forbidden - insufficient permissions" })
@ApiResponse({ status: 404, description: "Resource not found" })
@ApiOperation({ summary: "عرض list (hr/schedule-assignments)", description: "hr/schedule-assignments" })
@ApiOperation({ summary: "عرض list (hr/schedule-assignments)", description: "hr/schedule-assignments" })

  @RequirePermission("people.view")
  listAssignments(@CurrentUser() user: any) {
    return this.assignments.list(user.companyId);
  }

  @Get("hr/schedule-assignments/:id")
@ApiResponse({ status: 200, description: "Successful response" })
@ApiResponse({ status: 401, description: "Unauthorized - missing or invalid bearer token" })
@ApiResponse({ status: 403, description: "Forbidden - insufficient permissions" })
@ApiResponse({ status: 404, description: "Resource not found" })
@ApiOperation({ summary: "عرض list (hr/schedule-assignments/:id)", description: "hr/schedule-assignments/:id" })
@ApiOperation({ summary: "عرض list (hr/schedule-assignments/:id)", description: "hr/schedule-assignments/:id" })

  @RequirePermission("people.view")
  getAssignment(@Param("id") id: string, @CurrentUser() user: any) {
    return this.assignments.get(user.companyId, id);
  }

  @Post("hr/schedule-assignments")
@ApiResponse({ status: 201, description: "Resource created successfully" })
@ApiResponse({ status: 400, description: "Validation error - invalid fields" })
@ApiResponse({ status: 401, description: "Unauthorized" })
@ApiResponse({ status: 403, description: "Forbidden" })
@ApiResponse({ status: 404, description: "Resource not found" })
@ApiResponse({ status: 409, description: "Conflict - duplicate resource" })
@ApiOperation({ summary: "إنشاء list (hr/schedule-assignments)", description: "hr/schedule-assignments" })
@ApiOperation({ summary: "إنشاء list (hr/schedule-assignments)", description: "hr/schedule-assignments" })

  @RequirePermission("people.manage_employees")
  @ResponseMessage("Schedule assignment created")
  createAssignment(@Body() body: CreateScheduleAssignmentBody, @CurrentUser() user: any, @Access() access?: AccessContext) {
    return this.assignments.create(user.companyId, user.id, body, access);
  }

  @Put("hr/schedule-assignments/:id")
@ApiResponse({ status: 200, description: "Resource updated successfully" })
@ApiResponse({ status: 400, description: "Validation error" })
@ApiResponse({ status: 401, description: "Unauthorized" })
@ApiResponse({ status: 403, description: "Forbidden" })
@ApiResponse({ status: 404, description: "Resource not found" })
@ApiOperation({ summary: "تعديل list (hr/schedule-assignments/:id)", description: "hr/schedule-assignments/:id" })
@ApiOperation({ summary: "تعديل list (hr/schedule-assignments/:id)", description: "hr/schedule-assignments/:id" })

  @RequirePermission("people.manage_employees")
  @ResponseMessage("Schedule assignment updated")
  updateAssignment(
    @Param("id") id: string,
    @Body() body: UpdateScheduleAssignmentBody,
    @CurrentUser() user: any,
    @Access() access?: AccessContext,
  ) {
    return this.assignments.update(user.companyId, user.id, id, body, access);
  }

  // ---------------- lateness policies ----------------

  @Get("hr/lateness-policies")
@ApiResponse({ status: 200, description: "Successful response" })
@ApiResponse({ status: 401, description: "Unauthorized - missing or invalid bearer token" })
@ApiResponse({ status: 403, description: "Forbidden - insufficient permissions" })
@ApiResponse({ status: 404, description: "Resource not found" })
@ApiOperation({ summary: "عرض list (hr/lateness-policies)", description: "hr/lateness-policies" })
@ApiOperation({ summary: "عرض list (hr/lateness-policies)", description: "hr/lateness-policies" })

  @RequirePermission("people.view")
  listPolicies(@CurrentUser() user: any) {
    return this.policies.list(user.companyId);
  }

  @Get("hr/lateness-policies/:id")
@ApiResponse({ status: 200, description: "Successful response" })
@ApiResponse({ status: 401, description: "Unauthorized - missing or invalid bearer token" })
@ApiResponse({ status: 403, description: "Forbidden - insufficient permissions" })
@ApiResponse({ status: 404, description: "Resource not found" })
@ApiOperation({ summary: "عرض list (hr/lateness-policies/:id)", description: "hr/lateness-policies/:id" })
@ApiOperation({ summary: "عرض list (hr/lateness-policies/:id)", description: "hr/lateness-policies/:id" })

  @RequirePermission("people.view")
  getPolicy(@Param("id") id: string, @CurrentUser() user: any) {
    return this.policies.get(user.companyId, id);
  }

  @Post("hr/lateness-policies")
@ApiResponse({ status: 201, description: "Resource created successfully" })
@ApiResponse({ status: 400, description: "Validation error - invalid fields" })
@ApiResponse({ status: 401, description: "Unauthorized" })
@ApiResponse({ status: 403, description: "Forbidden" })
@ApiResponse({ status: 404, description: "Resource not found" })
@ApiResponse({ status: 409, description: "Conflict - duplicate resource" })
@ApiOperation({ summary: "إنشاء list (hr/lateness-policies)", description: "hr/lateness-policies" })
@ApiOperation({ summary: "إنشاء list (hr/lateness-policies)", description: "hr/lateness-policies" })

  @RequirePermission("people.manage_employees")
  @ResponseMessage("Lateness policy created")
  createPolicy(@Body() body: CreateLatenessPolicyBody, @CurrentUser() user: any) {
    return this.policies.create(user.companyId, user.id, body);
  }

  @Put("hr/lateness-policies/:id")
@ApiResponse({ status: 200, description: "Resource updated successfully" })
@ApiResponse({ status: 400, description: "Validation error" })
@ApiResponse({ status: 401, description: "Unauthorized" })
@ApiResponse({ status: 403, description: "Forbidden" })
@ApiResponse({ status: 404, description: "Resource not found" })
@ApiOperation({ summary: "تعديل list (hr/lateness-policies/:id)", description: "hr/lateness-policies/:id" })
@ApiOperation({ summary: "تعديل list (hr/lateness-policies/:id)", description: "hr/lateness-policies/:id" })

  @RequirePermission("people.manage_employees")
  @ResponseMessage("Lateness policy updated")
  updatePolicy(
    @Param("id") id: string,
    @Body() body: UpdateLatenessPolicyBody,
    @CurrentUser() user: any,
  ) {
    return this.policies.update(user.companyId, user.id, id, body);
  }

  // ---------------- deduction cases ----------------

  @Get("hr/deduction-cases")
@ApiResponse({ status: 200, description: "Successful response" })
@ApiResponse({ status: 401, description: "Unauthorized - missing or invalid bearer token" })
@ApiResponse({ status: 403, description: "Forbidden - insufficient permissions" })
@ApiResponse({ status: 404, description: "Resource not found" })
@ApiOperation({ summary: "عرض list (hr/deduction-cases)", description: "hr/deduction-cases" })
@ApiOperation({ summary: "عرض list (hr/deduction-cases)", description: "hr/deduction-cases" })

  @RequirePermission("people.view")
  listCases(@CurrentUser() user: any, @Query("status") status?: string) {
    const ownOnly = !holdsAny(user, "people.view_lateness");
    return this.cases.list(user.companyId, status, ownOnly ? callerUserId(user) : undefined);
  }

  @Get("hr/deduction-cases/:id")
@ApiResponse({ status: 200, description: "Successful response" })
@ApiResponse({ status: 401, description: "Unauthorized - missing or invalid bearer token" })
@ApiResponse({ status: 403, description: "Forbidden - insufficient permissions" })
@ApiResponse({ status: 404, description: "Resource not found" })
@ApiOperation({ summary: "عرض list (hr/deduction-cases/:id)", description: "hr/deduction-cases/:id" })
@ApiOperation({ summary: "عرض list (hr/deduction-cases/:id)", description: "hr/deduction-cases/:id" })

  @RequirePermission("people.view")
  getCase(@Param("id") id: string, @CurrentUser() user: any) {
    return this.cases.getReadable(user, id);
  }

  @Patch("hr/deduction-cases/:id/status")
  @RequirePermission("people.manage_employees")
  @ResponseMessage("Deduction case status updated")
  async updateCaseStatus(
    @Param("id") id: string,
    @Body() body: { status: string; note?: string },
    @CurrentUser() user: any,
  ) {
    const actionFor: Record<string, "approve" | "reject" | "post" | "reverse"> = {
      APPROVED: "approve",
      REJECTED: "reject",
      POSTED: "post",
      REVERSED: "reverse",
    };
    const status = typeof body?.status === "string" ? body.status.toUpperCase() : "";
    const action = Object.hasOwn(actionFor, status) ? actionFor[status] : undefined;
    if (!action) throw new BadRequestException("Unknown deduction case status");
    assertMayTransitionDeduction(user, action);
    return this.cases.transition(user.companyId, user.id, id, {
      action,
      note: body.note,
    });
  }

  // ---------------- daily reports ----------------

  @Get("daily-reports")
@ApiResponse({ status: 200, description: "Successful response" })
@ApiResponse({ status: 401, description: "Unauthorized - missing or invalid bearer token" })
@ApiResponse({ status: 403, description: "Forbidden - insufficient permissions" })
@ApiResponse({ status: 404, description: "Resource not found" })
@ApiOperation({ summary: "عرض list (daily-reports)", description: "daily-reports" })
@ApiOperation({ summary: "عرض list (daily-reports)", description: "daily-reports" })

  // Daily reports are self-service: every handler below scopes the result to
  // the caller's own employee file (readableEmployee / getReadable), so no
  // people.* atom is required — a tasks-only member can still read and file
  // their own reports while colleagues' records stay hidden.
  async listDailyReports(
    @CurrentUser() user: any,
    @Query("employeeId") employeeId?: string,
    @Query("startDate") startDate?: string,
    @Query("endDate") endDate?: string,
    @Query("status") status?: string,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
  ) {
    const limitValue = limit ? Number(limit) : undefined;
    const offsetValue = offset ? Number(offset) : undefined;
    const scope = await readableEmployee(user, ["people.view_all_reports"], this.attendance, employeeId);
    if (!scope) return { records: [], total: 0, limit: limitValue ?? 50, offset: offsetValue ?? 0 };
    return this.dailyReports.list(user.companyId, {
      employeeId: scope.employeeId,
      startDate,
      endDate,
      status: status as any,
      limit: limitValue,
      offset: offsetValue,
    });
  }

  @Get("daily-reports/attendance/:attendanceId")
@ApiResponse({ status: 200, description: "Successful response" })
@ApiResponse({ status: 401, description: "Unauthorized - missing or invalid bearer token" })
@ApiResponse({ status: 403, description: "Forbidden - insufficient permissions" })
@ApiResponse({ status: 404, description: "Resource not found" })
@ApiOperation({ summary: "عرض get Daily Report By Attendance (daily-reports/attendance/:attendanceId)", description: "daily-reports/attendance/:attendanceId" })
@ApiOperation({ summary: "عرض get Daily Report By Attendance (daily-reports/attendance/:attendanceId)", description: "daily-reports/attendance/:attendanceId" })

  async getDailyReportByAttendance(
    @Param("attendanceId") attendanceId: string,
    @CurrentUser() user: any,
  ) {
    return this.dailyReports.getReadable(user, { attendanceId });
  }

  @Post("daily-reports/today/completed-task")
@ApiResponse({ status: 201, description: "Resource created successfully" })
@ApiResponse({ status: 400, description: "Validation error - invalid fields" })
@ApiResponse({ status: 401, description: "Unauthorized" })
@ApiResponse({ status: 403, description: "Forbidden" })
@ApiResponse({ status: 404, description: "Resource not found" })
@ApiResponse({ status: 409, description: "Conflict - duplicate resource" })
@ApiOperation({ summary: "إنشاء append Completed Task (daily-reports/today/completed-task)", description: "daily-reports/today/completed-task" })
@ApiOperation({ summary: "إنشاء append Completed Task (daily-reports/today/completed-task)", description: "daily-reports/today/completed-task" })

  @ResponseMessage("Completed task added to today's report")
  async appendCompletedTask(@Body() body: any, @CurrentUser() user: any) {
    const taskId = String(body?.taskId ?? "");
    const actorId = String(user.id ?? user.userId ?? "");
    const employee = await this.prisma.employee.findFirst({
      where: { companyId: user.companyId, userId: actorId },
      select: { id: true },
    });
    if (!employee) throw new NotFoundException("Employee not found");
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const end = new Date(start.getTime() + 86400000);
    const report = await this.prisma.dailyReport.findFirst({
      where: { companyId: user.companyId, employeeId: employee.id, date: { gte: start, lt: end } },
      orderBy: { createdAt: "desc" },
    });
    if (!report) throw new NotFoundException("No daily report for today");
    const task = taskId
      ? await this.prisma.departmentTask.findFirst({
          where: { id: taskId, companyId: user.companyId },
          select: { id: true, title: true, status: true, projectId: true },
        })
      : null;
    const completed = Array.isArray(report.tasksCompleted) ? (report.tasksCompleted as any[]) : [];
    if (task && !completed.some((t) => t?.id === task.id)) {
      completed.push({ id: task.id, title: task.title, status: String(task.status), projectId: task.projectId ?? undefined });
    }
    return this.prisma.dailyReport.update({
      where: { id: report.id },
      data: { tasksCompleted: completed as any },
    });
  }

  @Get("daily-reports/:id")
@ApiResponse({ status: 200, description: "Successful response" })
@ApiResponse({ status: 401, description: "Unauthorized - missing or invalid bearer token" })
@ApiResponse({ status: 403, description: "Forbidden - insufficient permissions" })
@ApiResponse({ status: 404, description: "Resource not found" })
@ApiOperation({ summary: "عرض handler (daily-reports/:id)", description: "daily-reports/:id" })
@ApiOperation({ summary: "عرض handler (daily-reports/:id)", description: "daily-reports/:id" })

  getDailyReport(@Param("id") id: string, @CurrentUser() user: any) {
    return this.dailyReports.getReadable(user, { id });
  }

  @Post("daily-reports")
@ApiResponse({ status: 201, description: "Resource created successfully" })
@ApiResponse({ status: 400, description: "Validation error - invalid fields" })
@ApiResponse({ status: 401, description: "Unauthorized" })
@ApiResponse({ status: 403, description: "Forbidden" })
@ApiResponse({ status: 404, description: "Resource not found" })
@ApiResponse({ status: 409, description: "Conflict - duplicate resource" })
@ApiOperation({ summary: "إنشاء handler (daily-reports)", description: "daily-reports" })
@ApiOperation({ summary: "إنشاء handler (daily-reports)", description: "daily-reports" })

  @ResponseMessage("Daily report created")
  async createDailyReport(@Body() body: CreateDailyReportBody, @CurrentUser() user: any) {
    // Reporting for someone else needs what POST /hr/daily-reports asks for.
    await readableEmployee(user, ["people.manage_employees"], this.attendance, body.employeeId);
    return this.dailyReports.create(user.companyId, user.id ?? user.userId, body);
  }
}
