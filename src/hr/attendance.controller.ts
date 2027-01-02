import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  UseGuards,
  Query,
  ForbiddenException,
  HttpCode,
} from "@nestjs/common";
import { ApiTags, ApiBearerAuth, ApiOperation, ApiBody, ApiParam, ApiQuery, ApiResponse } from "@nestjs/swagger";

import { IsString, IsOptional, IsNumber } from "class-validator";
import { readableEmployee } from "./own-records.js";
import { AttendanceService } from "./attendance.service.js";
import { ShiftsService } from "./shifts.service.js";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard.js";
import { PermissionsGuard } from "../auth/guards/permissions.guard.js";
import { EntitlementGuard } from "../entitlements/entitlement.guard.js";
import { RequireModule } from "../entitlements/require-module.decorator.js";
import { RequirePermission } from "../auth/decorators/require-permission.decorator.js";
import { CurrentUser } from "../auth/decorators/current-user.decorator.js";
import { Access } from "../authorization/access.decorator.js";
import type { AccessContext } from "../authorization/authorization.service.js";

export class CreateAttendanceBody {
  @IsString()
  employeeId!: string;

  @IsString()
  companyId!: string;

  @IsOptional()
  date?: Date;

  @IsOptional()
  checkIn?: Date;

  @IsOptional()
  checkOut?: Date;

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsString()
  location?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class UpdateAttendanceBody {
  @IsOptional()
  checkIn?: Date;

  @IsOptional()
  checkOut?: Date;

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsString()
  shiftStatus?: string;

  @IsOptional()
  @IsNumber()
  lat?: number;

  @IsOptional()
  @IsNumber()
  lng?: number;

  @IsOptional()
  @IsNumber()
  accuracyMeters?: number;
}

export class CheckInBody {
  @IsOptional()
  @IsString()
  employeeId?: string;

  @IsOptional()
  @IsNumber()
  lat?: number;

  @IsOptional()
  @IsNumber()
  lng?: number;

  @IsOptional()
  @IsNumber()
  accuracyMeters?: number;
}

export class CheckOutBody {
  @IsOptional()
  @IsString()
  employeeId?: string;

  @IsOptional()
  @IsString()
  attendanceId?: string;

  @IsOptional()
  @IsNumber()
  lat?: number;

  @IsOptional()
  @IsNumber()
  lng?: number;

  @IsOptional()
  @IsNumber()
  accuracyMeters?: number;
}

export class BreakBody {
  @IsOptional()
  @IsString()
  attendanceId?: string;
}

@UseGuards(JwtAuthGuard, EntitlementGuard, PermissionsGuard)
@RequireModule("hr_core")
@ApiTags("HR")
@ApiBearerAuth("bearer")
@Controller("hr/attendance")
export class AttendanceController {
  constructor(
    private readonly attendanceService: AttendanceService,
    private readonly shiftsService: ShiftsService,
  ) {}

  @Post()
@ApiResponse({ status: 201, description: "Resource created successfully" })
@ApiResponse({ status: 400, description: "Validation error - invalid fields" })
@ApiResponse({ status: 401, description: "Unauthorized" })
@ApiResponse({ status: 403, description: "Forbidden" })
@ApiResponse({ status: 404, description: "Resource not found" })
@ApiResponse({ status: 409, description: "Conflict - duplicate resource" })
@ApiOperation({ summary: "إنشاء create (العامة)" })
@ApiOperation({ summary: "إنشاء create (العامة)" })

  // Attendance is self-service: every handler below either resolves the
  // caller's own employee file or enforces own-vs-others in the service
  // (people.correct_attendance / people.view_all_attendance), so no
  // people.view atom is required — a restricted member can still punch in
  // and out for themselves.
  async create(@Body() body: CreateAttendanceBody, @CurrentUser() user: any, @Access() access?: AccessContext) {
    const attendance = await this.attendanceService.create(
      { ...body, companyId: user.companyId },
      user.companyId,
      user,
      access,
    );
    return attendance;
  }

  @Get()
@ApiResponse({ status: 200, description: "Successful response" })
@ApiResponse({ status: 401, description: "Unauthorized - missing or invalid bearer token" })
@ApiResponse({ status: 403, description: "Forbidden - insufficient permissions" })
@ApiResponse({ status: 404, description: "Resource not found" })
@ApiOperation({ summary: "عرض find All (العامة)" })
@ApiOperation({ summary: "عرض find All (العامة)" })

  async findAll(
    @CurrentUser() user: any,
    @Query("employeeId") employeeId?: string,
    @Access() access?: AccessContext,
  ) {
    const hasViewAll = user?.permissions?.includes("people.view_all_attendance");
    let effectiveEmployeeId = employeeId;
    if (!hasViewAll) {
      const callerEmployee = await this.attendanceService.findEmployeeByUserId(
        user.userId || user.id,
        user.companyId,
      );
      if (!callerEmployee) {
        return [];
      }
      if (employeeId && employeeId !== callerEmployee.id) {
        throw new ForbiddenException(
          "Cannot view another employee's attendance without people.view_all_attendance permission",
        );
      }
      effectiveEmployeeId = callerEmployee.id;
    }
    const attendance = await this.attendanceService.findAll(user.companyId, effectiveEmployeeId, access);
    return attendance;
  }

  @Get("current")
@ApiResponse({ status: 200, description: "Successful response" })
@ApiResponse({ status: 401, description: "Unauthorized - missing or invalid bearer token" })
@ApiResponse({ status: 403, description: "Forbidden - insufficient permissions" })
@ApiResponse({ status: 404, description: "Resource not found" })
@ApiOperation({ summary: "عرض current (current)", description: "current" })
@ApiOperation({ summary: "عرض current (current)", description: "current" })

  async current(@CurrentUser() user: any) {
    return this.attendanceService.getCurrent(user.companyId, user.userId || user.id);
  }

  // the screen's numbers for a period, computed here and not in the browser
  @Get("summary")
@ApiResponse({ status: 200, description: "Successful response" })
@ApiResponse({ status: 401, description: "Unauthorized - missing or invalid bearer token" })
@ApiResponse({ status: 403, description: "Forbidden - insufficient permissions" })
@ApiResponse({ status: 404, description: "Resource not found" })
@ApiOperation({ summary: "عرض summary (summary)", description: "summary" })
@ApiOperation({ summary: "عرض summary (summary)", description: "summary" })

  async summary(
    @CurrentUser() user: any,
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("month") month?: string,
    @Query("employeeId") employeeId?: string,
  ) {
    const range = month && /^\d{4}-\d{2}$/.test(month) ? month : null;
    const fromDate = range
      ? new Date(`${range}-01T00:00:00.000Z`)
      : from
        ? new Date(from)
        : new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
    const toDate = range
      ? new Date(Date.UTC(Number(range.slice(0, 4)), Number(range.slice(5, 7)), 0, 23, 59, 59, 999))
      : to
        ? new Date(`${to}T23:59:59.999Z`)
        : new Date();
    const scope = await readableEmployee(
      user,
      ["people.view_all_attendance"],
      this.attendanceService,
      employeeId,
    );
    if (!scope) {
      return {
        from: fromDate.toISOString().slice(0, 10),
        to: toDate.toISOString().slice(0, 10),
        employees: [],
        totals: {},
      };
    }
    return this.shiftsService.summary(user.companyId, fromDate, toDate, scope.employeeId);
  }

  @Get(":id")
@ApiResponse({ status: 200, description: "Successful response" })
@ApiResponse({ status: 401, description: "Unauthorized - missing or invalid bearer token" })
@ApiResponse({ status: 403, description: "Forbidden - insufficient permissions" })
@ApiResponse({ status: 404, description: "Resource not found" })
@ApiOperation({ summary: "عرض find One (id)", description: ":id" })
@ApiOperation({ summary: "عرض find One (id)", description: ":id" })

  async findOne(@Param("id") id: string, @CurrentUser() user: any, @Access() access?: AccessContext) {
    const attendance = await this.attendanceService.findOne(id, user.companyId, access);
    const hasViewAll = user?.permissions?.includes("people.view_all_attendance");
    const currentUserId = user.userId || user.id;
    if (!hasViewAll && attendance.employee?.userId !== currentUserId) {
      throw new ForbiddenException("Cannot view another employee's attendance record");
    }
    return attendance;
  }

  @Post("check-in")
@ApiResponse({ status: 201, description: "Resource created successfully" })
@ApiResponse({ status: 400, description: "Validation error - invalid fields" })
@ApiResponse({ status: 401, description: "Unauthorized" })
@ApiResponse({ status: 403, description: "Forbidden" })
@ApiResponse({ status: 404, description: "Resource not found" })
@ApiResponse({ status: 409, description: "Conflict - duplicate resource" })
@ApiOperation({ summary: "إنشاء check In (check-in)", description: "check-in" })
@ApiOperation({ summary: "إنشاء check In (check-in)", description: "check-in" })

  async checkIn(@Body() body: CheckInBody, @CurrentUser() user: any, @Access() access?: AccessContext) {
    return this.attendanceService.checkIn(user.companyId, user, body, access);
  }

  @Post("check-out")
@ApiResponse({ status: 201, description: "Resource created successfully" })
@ApiResponse({ status: 400, description: "Validation error - invalid fields" })
@ApiResponse({ status: 401, description: "Unauthorized" })
@ApiResponse({ status: 403, description: "Forbidden" })
@ApiResponse({ status: 404, description: "Resource not found" })
@ApiResponse({ status: 409, description: "Conflict - duplicate resource" })
@ApiOperation({ summary: "إنشاء check Out (check-out)", description: "check-out" })
@ApiOperation({ summary: "إنشاء check Out (check-out)", description: "check-out" })

  @HttpCode(200)
  async checkOut(@Body() body: CheckOutBody, @CurrentUser() user: any) {
    return this.attendanceService.selfCheckOut(user.companyId, user, body);
  }

  @Post("break")
@ApiResponse({ status: 201, description: "Resource created successfully" })
@ApiResponse({ status: 400, description: "Validation error - invalid fields" })
@ApiResponse({ status: 401, description: "Unauthorized" })
@ApiResponse({ status: 403, description: "Forbidden" })
@ApiResponse({ status: 404, description: "Resource not found" })
@ApiResponse({ status: 409, description: "Conflict - duplicate resource" })
@ApiOperation({ summary: "إنشاء break Start (break)", description: "break" })
@ApiOperation({ summary: "إنشاء break Start (break)", description: "break" })

  @HttpCode(200)
  async breakStart(@Body() body: BreakBody, @CurrentUser() user: any) {
    return this.attendanceService.selfBreak(user.companyId, user, body);
  }

  @Put(":id")
@ApiResponse({ status: 200, description: "Resource updated successfully" })
@ApiResponse({ status: 400, description: "Validation error" })
@ApiResponse({ status: 401, description: "Unauthorized" })
@ApiResponse({ status: 403, description: "Forbidden" })
@ApiResponse({ status: 404, description: "Resource not found" })
@ApiOperation({ summary: "تعديل update (id)", description: ":id" })
@ApiOperation({ summary: "تعديل update (id)", description: ":id" })

  @RequirePermission("people.correct_attendance")
  async update(
    @Param("id") id: string,
    @Body() body: UpdateAttendanceBody,
    @CurrentUser() user: any,
    @Access() access?: AccessContext,
  ) {
    const attendance = await this.attendanceService.update(
      id,
      body,
      user.companyId,
      user,
      access,
    );
    return attendance;
  }
}
