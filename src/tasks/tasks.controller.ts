import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Patch,
  Query,
  UseGuards,
} from "@nestjs/common";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard.js";
import { PermissionsGuard } from "../auth/guards/permissions.guard.js";
import { EntitlementGuard } from "../entitlements/entitlement.guard.js";
import { RequireModule } from "../entitlements/require-module.decorator.js";
import { CurrentUser } from "../auth/decorators/current-user.decorator.js";
import { ResponseMessage } from "../common/decorators/response-message.decorator.js";
import { TasksService } from "./tasks.service.js";
import { CreateTaskDto } from "./dto/create-task.dto.js";
import { UpdateTaskDto } from "./dto/update-task.dto.js";
import { TaskFilterDto } from "./dto/task-filter.dto.js";
import { ConvertContractTasksDto } from "./dto/convert-contract-tasks.dto.js";
import { CreateTimeLogDto } from "./dto/create-time-log.dto.js";
import { RequirePermission } from "../auth/decorators/require-permission.decorator.js";
import { Access } from "../authorization/access.decorator.js";
import type { AccessContext } from "../authorization/authorization.service.js";

@UseGuards(JwtAuthGuard, EntitlementGuard, PermissionsGuard)
@RequireModule("tasks")
@Controller("tasks")
export class TasksController {
  constructor(private readonly tasksService: TasksService) {}

  @Get()
  @RequirePermission("tasks.view")
  @ResponseMessage("Tasks listed")
  async findAll(@CurrentUser() user: any, @Query() filter: TaskFilterDto, @Access() access?: AccessContext) {
    return this.tasksService.findAll(user.companyId, filter, access);
  }

  @Post("convert-contract")
  @RequirePermission("tasks.approve")
  @ResponseMessage("Contract converted to tasks")
  async convertContract(
    @CurrentUser() user: any,
    @Body() dto: ConvertContractTasksDto
  ) {
    return this.tasksService.convertContractToTasks(
      user.companyId,
      user.id,
      dto
    );
  }

  @Get("assignee-suggestions")
  @RequirePermission("tasks.view")
  @ResponseMessage("Assignee suggestions")
  async suggestAssignees(@CurrentUser() user: any, @Query("skills") skills?: string) {
    return this.tasksService.suggestAssignees(user.companyId, (skills ?? "").split(",").slice(0, 20));
  }

  @Get(":id")
  @RequirePermission("tasks.view")
  @ResponseMessage("Task retrieved")
  async findOne(@CurrentUser() user: any, @Param("id") id: string, @Access() access?: AccessContext) {
    return this.tasksService.findOne(user.companyId, id, access);
  }

  @Post()
  @RequirePermission("tasks.create")
  @ResponseMessage("Task created successfully")
  async create(@CurrentUser() user: any, @Body() dto: CreateTaskDto) {
    return this.tasksService.create(user.companyId, user.id, dto);
  }

  @Put(":id")
  @RequirePermission("tasks.edit")
  @ResponseMessage("Task updated successfully")
  async update(
    @CurrentUser() user: any,
    @Param("id") id: string,
    @Body() dto: UpdateTaskDto
  ) {
    return this.tasksService.update(
      user.companyId,
      user.id,
      id,
      dto
    );
  }

  @Patch(":id")
  @RequirePermission("tasks.edit")
  @ResponseMessage("Task updated successfully")
  async patch(
    @CurrentUser() user: any,
    @Param("id") id: string,
    @Body() dto: UpdateTaskDto
  ) {
    return this.tasksService.update(user.companyId, user.id, id, dto);
  }

  /**
   * Assignee self-service: anyone who can view tasks may move their OWN
   * assigned task between statuses; the service enforces assignee/edit rules.
   */
  @Patch(":id/status")
  @RequirePermission("tasks.view")
  @ResponseMessage("Task status updated")
  async updateStatus(
    @CurrentUser() user: any,
    @Param("id") id: string,
    @Body() body: { status?: string },
  ) {
    return this.tasksService.updateOwnStatus(user.companyId, user.id, id, body?.status, {
      permissions: user.permissions,
      role: user.role,
    });
  }

  @Delete(":id")
  @RequirePermission("tasks.delete")
  @ResponseMessage("Task deleted successfully")
  async remove(@CurrentUser() user: any, @Param("id") id: string) {
    await this.tasksService.remove(user.companyId, id);
    return null;
  }

  @Post(":id/time-logs")
  @RequirePermission("tasks.edit")
  @ResponseMessage("Time logged successfully")
  async createTimeLog(
    @CurrentUser() user: any,
    @Param("id") id: string,
    @Body() dto: CreateTimeLogDto
  ) {
    return this.tasksService.createTimeLog(
      user.companyId,
      user.id,
      id,
      dto
    );
  }
}
