import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import { ScopeService } from "../authorization/scope.service.js";
import type { AccessContext } from "../authorization/authorization.service.js";
import { PrismaService } from "../common/prisma.service.js";
import { AuditService } from "../audit/audit.service.js";
import { TaskValidationService } from "./tasks-validator.service.js";
import { CreateTaskDto } from "./dto/create-task.dto.js";
import { UpdateTaskDto } from "./dto/update-task.dto.js";
import { TaskFilterDto } from "./dto/task-filter.dto.js";
import { ConvertContractTasksDto } from "./dto/convert-contract-tasks.dto.js";
import { CreateCommentDto, UpdateCommentDto } from "./dto/create-comment.dto.js";
import { CreateSprintDto, UpdateSprintDto } from "./dto/create-sprint.dto.js";
import { CreateTimeLogDto } from "./dto/create-time-log.dto.js";
import { assertStateValues } from "../common/state-values.js";
import { NotificationsService } from "../notifications/notifications.service.js";

export function mapTaskToResponse(task: any) {
  return {
    id: task.id,
    // the row's own company: a task without it cannot be filtered or used to
    // start a timer, and a null here is a lie about a column that is NOT NULL
    companyId: task.companyId ?? null,
    title: task.title,
    description: task.description || "",
    status: task.status,
    priority: task.priority,
    type: task.type,
    parentId: task.parentId ?? null,
    sprintId: task.sprintId ?? null,
    assigneeId: task.assigneeId ?? null,
    assignee: task.assignee
      ? {
          id: task.assignee.id,
          name: task.assignee.name,
          nameAr: task.assignee.nameAr,
          email: task.assignee.email,
          avatar: task.assignee.avatar,
        }
      : null,
    reporterId: task.reporterId ?? null,
    department: task.department ?? undefined,
    estimatedHours: task.estimatedHours ?? 0,
    delayReason: task.delayReason ?? undefined,
    sequenceOrder: task.sequenceOrder ?? undefined,
    claimedAt: task.claimedAt instanceof Date ? task.claimedAt.toISOString() : task.claimedAt,
    claimedBy: task.claimedBy ?? null,
    contractId: task.contractId ?? undefined,
    dealId: task.dealId ?? undefined,
    contactId: task.contactId ?? undefined,
    projectId: task.projectId ?? undefined,
    serviceItemId: task.serviceItemId ?? undefined,
    tags: Array.isArray(task.tags) ? task.tags : [],
    requiredSkills: task.requiredSkills ?? [],
    dueDate: task.dueDate instanceof Date ? task.dueDate.toISOString() : task.dueDate,
    startDate: task.startDate instanceof Date ? task.startDate.toISOString() : task.startDate,
    completedAt: task.completedAt instanceof Date ? task.completedAt.toISOString() : task.completedAt,
    commentsCount: task.commentsCount ?? (task.comments ? task.comments.length : 0),
    attachments: (task.attachments || []).map((att: any) =>
      typeof att === "string" ? att : `/api/tasks/attachments/${att.id}/download`
    ),
    timeLogs: (task.timeLogs || []).map((tl: any) => ({
      id: tl.id,
      userId: tl.userId,
      hours: tl.hours,
      minutes: tl.minutes,
      description: tl.description,
      date: tl.date instanceof Date ? tl.date.toISOString() : tl.date,
    })),
    history: (task.history || []).map((h: any) => ({
      id: h.id,
      action: h.action,
      field: h.field,
      oldValue: h.oldValue,
      newValue: h.newValue,
      userId: h.userId,
      userName: h.userName || (h.user ? h.user.name : undefined),
      timestamp: h.timestamp instanceof Date ? h.timestamp.toISOString() : h.timestamp,
    })),
    createdAt: task.createdAt instanceof Date ? task.createdAt.toISOString() : task.createdAt,
    updatedAt: task.updatedAt instanceof Date ? task.updatedAt.toISOString() : task.updatedAt,
  };
}

function cleanSkills(skills: readonly string[] | undefined): string[] {
  const byKey = new Map<string, string>();
  for (const skill of skills ?? []) {
    const name = skill.trim().replace(/\s+/g, " ");
    if (name && !byKey.has(name.toLowerCase())) byKey.set(name.toLowerCase(), name);
  }
  return [...byKey.values()];
}

@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly validator: TaskValidationService,
    private readonly auditService: AuditService,
    @Optional() private readonly scopes?: ScopeService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  async findAll(companyId: string, filter?: TaskFilterDto, access?: AccessContext) {
    const where: any = {
      companyId,
      deletedAt: null,
    };
    const scopeWhere = access && this.scopes
      ? await this.scopes.where(access, "tasks.tasks", "assigneeId")
      : null;
    if (scopeWhere) {
      where.AND = [scopeWhere];
    }

    if (filter?.status?.length) {
      where.status = { in: filter.status };
    }
    if (filter?.priority?.length) {
      where.priority = { in: filter.priority };
    }
    if (filter?.type?.length) {
      where.type = { in: filter.type };
    }
    if (filter?.parentId !== undefined) {
      where.parentId = filter.parentId;
    }
    if (filter?.sprintId !== undefined) {
      where.sprintId = filter.sprintId;
    }
    if (filter?.assigneeId) {
      if (filter.assigneeId === "unassigned") {
        where.assigneeId = null;
      } else {
        where.assigneeId = filter.assigneeId;
      }
    }
    if (filter?.department) {
      where.department = filter.department;
    }
    if (filter?.contractId) {
      where.contractId = filter.contractId;
    }
    if (filter?.dealId) {
      where.dealId = filter.dealId;
    }
    if (filter?.contactId) {
      where.contactId = filter.contactId;
    }
    if (filter?.projectId) {
      where.projectId = filter.projectId;
    }
    if (filter?.search) {
      where.OR = [
        { title: { contains: filter.search, mode: "insensitive" } },
        { description: { contains: filter.search, mode: "insensitive" } },
      ];
    }
    if (filter?.overdueOnly === true || filter?.overdueOnly === "true") {
      where.dueDate = { lt: new Date() };
      where.status = { not: "done" };
    }
    if (filter?.completedThisWeek === true || filter?.completedThisWeek === "true") {
      const weekAgo = new Date();
      weekAgo.setDate(weekAgo.getDate() - 7);
      where.status = "done";
      where.completedAt = { gte: weekAgo };
    }

    const page = Math.max(1, Number(filter?.page) || 1);
    const requestedSize = Number(filter?.pageSize ?? filter?.limit);
    const pageSize = Math.min(200, Math.max(1, Number.isFinite(requestedSize) && requestedSize > 0 ? requestedSize : 20));
    const skip = (page - 1) * pageSize;

    const sortBy = filter?.sortBy || "createdAt";
    const sortOrder = filter?.sortOrder === "asc" ? "asc" : "desc";
    const orderBy: any = {};
    orderBy[sortBy] = sortOrder;

    const [tasks, total] = await Promise.all([
      this.prisma.departmentTask.findMany({
        where,
        skip,
        take: pageSize,
        orderBy,
        include: {
          assignee: true,
          reporter: true,
          attachments: true,
          timeLogs: true,
          history: { orderBy: { timestamp: "desc" }, take: 10 },
        },
      }),
      this.prisma.departmentTask.count({ where }),
    ]);

    return {
      data: tasks.map(mapTaskToResponse),
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  async findOne(companyId: string, id: string, access?: AccessContext) {
    const baseWhere = { id, companyId, deletedAt: null };
    const scopeWhere = access && this.scopes
      ? await this.scopes.where(access, "tasks.tasks", "assigneeId")
      : null;
    const task = await this.prisma.departmentTask.findFirst({
      where: scopeWhere ? { AND: [baseWhere, scopeWhere] } : baseWhere,
      include: {
        assignee: true,
        reporter: true,
        attachments: true,
        timeLogs: { orderBy: { date: "desc" } },
        history: { orderBy: { timestamp: "desc" } },
        comments: {
          where: { deletedAt: null },
          orderBy: { createdAt: "asc" },
          include: { author: true },
        },
        subtasks: {
          where: { deletedAt: null },
          orderBy: { sequenceOrder: "asc" },
          include: { assignee: true },
        },
      },
    });

    if (!task) {
      throw new NotFoundException("Task not found");
    }

    return mapTaskToResponse(task);
  }

  /**
   * Who should take a task that needs these skills: most skills covered first,
   * then the higher average level, then the lighter open workload. A suggestion
   * only; whoever assigns the task can pick anybody.
   */
  async suggestAssignees(companyId: string, requested: string[]) {
    const required = cleanSkills(requested);
    if (required.length === 0) return { requiredSkills: [], suggestions: [] };
    const keys = required.map((skill) => skill.toLowerCase());
    const employees = await this.prisma.employee.findMany({
      where: {
        companyId,
        deletedAt: null,
        employmentStatus: "ACTIVE",
        skills: { some: { nameKey: { in: keys } } },
        user: { memberships: { is: { companyId, status: "ACTIVE" } } },
      },
      select: {
        id: true,
        userId: true,
        jobTitle: true,
        user: { select: { name: true, nameAr: true, avatar: true } },
        skills: { where: { nameKey: { in: keys } }, select: { name: true, nameKey: true, level: true } },
      },
    });
    const today = new Date(new Date().toISOString().slice(0, 10));
    const userIds = employees.map((employee) => employee.userId);
    const [workload, onLeave] = await Promise.all([
      this.prisma.departmentTask.groupBy({
        by: ["assigneeId"],
        where: { companyId, deletedAt: null, status: { not: "done" }, assigneeId: { in: userIds } },
        _count: { _all: true },
      }),
      this.prisma.leaveRequest.findMany({
        where: {
          companyId,
          employeeId: { in: employees.map((employee) => employee.id) },
          status: "APPROVED",
          startDate: { lt: new Date(today.getTime() + 86400000) },
          endDate: { gte: today },
        },
        select: { employeeId: true },
      }),
    ]);
    const openByUser = new Map(workload.map((row) => [row.assigneeId, row._count._all]));
    const away = new Set(onLeave.map((row) => row.employeeId));
    const suggestions = employees
      .map((employee) => {
        const held = new Set(employee.skills.map((skill) => skill.nameKey));
        return {
          userId: employee.userId,
          employeeId: employee.id,
          name: employee.user.name,
          nameAr: employee.user.nameAr,
          avatar: employee.user.avatar,
          jobTitle: employee.jobTitle,
          matchedSkills: employee.skills.map(({ name, level }) => ({ name, level })),
          missingSkills: required.filter((skill) => !held.has(skill.toLowerCase())),
          averageLevel: Math.round(
            employee.skills.reduce((sum, skill) => sum + skill.level, 0) / employee.skills.length,
          ),
          openTasks: openByUser.get(employee.userId) ?? 0,
          onLeave: away.has(employee.id),
        };
      })
      .sort(
        (a, b) =>
          Number(a.onLeave) - Number(b.onLeave) ||
          a.missingSkills.length - b.missingSkills.length ||
          b.averageLevel - a.averageLevel ||
          a.openTasks - b.openTasks,
      )
      .slice(0, 10);
    return { requiredSkills: required, suggestions };
  }

  async create(companyId: string, userId: string, dto: CreateTaskDto) {
    assertStateValues("DepartmentTask", dto);
    await this.validator.validateTaskReferences(companyId, {
      assigneeId: dto.assigneeId,
      parentId: dto.parentId,
      sprintId: dto.sprintId,
      contractId: dto.contractId,
      dealId: dto.dealId,
      contactId: dto.contactId,
      projectId: dto.projectId,
      serviceItemId: dto.serviceItemId,
    });

    const status = dto.status || "todo";
    const completedAt = status === "done" ? new Date() : null;

    const task = await this.prisma.departmentTask.create({
      data: {
        companyId,
        title: dto.title.trim(),
        description: dto.description || "",
        status,
        priority: dto.priority || "medium",
        type: dto.type || "task",
        parentId: dto.parentId || null,
        sprintId: dto.sprintId || null,
        assigneeId: dto.assigneeId || null,
        reporterId: userId,
        department: dto.department || null,
        estimatedHours: dto.estimatedHours || 0,
        delayReason: dto.delayReason || null,
        sequenceOrder: dto.sequenceOrder ?? null,
        claimedAt: dto.claimedAt ? new Date(dto.claimedAt) : null,
        claimedBy: dto.claimedBy || null,
        contractId: dto.contractId || null,
        dealId: dto.dealId || null,
        contactId: dto.contactId || null,
        projectId: dto.projectId || null,
        serviceItemId: dto.serviceItemId || null,
        tags: Array.isArray(dto.tags) ? dto.tags : [],
        requiredSkills: cleanSkills(dto.requiredSkills),
        dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
        startDate: dto.startDate ? new Date(dto.startDate) : null,
        completedAt,
        history: {
          create: {
            companyId,
            action: "created",
            userId,
            userName: dto.actor?.userName,
          },
        },
      },
      include: {
        assignee: true,
        reporter: true,
        attachments: true,
        timeLogs: true,
        history: true,
      },
    });

    // WP-10: Record audit event for task creation
    await this.auditService.record(
      companyId,
      userId,
      {
        action: "created",
        resourceType: "departmentTask",
        resourceId: task.id,
        before: null,
        after: {
          id: task.id,
          title: task.title,
          status: task.status,
          assigneeId: task.assigneeId,
          priority: task.priority,
          type: task.type,
        },
        ip: undefined,
      }
    );

    await this.notifyTaskAssigned(companyId, userId, dto.actor?.userName, task);

    return mapTaskToResponse(task);
  }

  async update(companyId: string, userId: string, id: string, dto: UpdateTaskDto) {
    assertStateValues("DepartmentTask", dto);
    const existing = await this.prisma.departmentTask.findFirst({
      where: { id, companyId, deletedAt: null },
    });

    if (!existing) {
      throw new NotFoundException("Task not found");
    }

    await this.validator.validateTaskReferences(companyId, {
      assigneeId: dto.assigneeId,
      parentId: dto.parentId,
      sprintId: dto.sprintId,
      contractId: dto.contractId,
      dealId: dto.dealId,
      contactId: dto.contactId,
      projectId: dto.projectId,
      serviceItemId: dto.serviceItemId,
    });

    const updateData: any = {};
    const historyEntries: any[] = [];

    if (dto.title !== undefined && dto.title !== existing.title) {
      updateData.title = dto.title.trim();
      historyEntries.push({
        companyId,
        action: "updated",
        field: "title",
        oldValue: existing.title,
        newValue: dto.title.trim(),
        userId,
        userName: dto.actor?.userName,
      });
    }

    if (dto.description !== undefined && dto.description !== existing.description) {
      updateData.description = dto.description;
      historyEntries.push({
        companyId,
        action: "updated",
        field: "description",
        oldValue: existing.description,
        newValue: dto.description,
        userId,
        userName: dto.actor?.userName,
      });
    }

    if (dto.status !== undefined && dto.status !== existing.status) {
      updateData.status = dto.status;
      if (dto.status === "done" && !existing.completedAt) {
        updateData.completedAt = new Date();
      } else if (dto.status !== "done") {
        updateData.completedAt = null;
      }
      historyEntries.push({
        companyId,
        action: "updated",
        field: "status",
        oldValue: existing.status,
        newValue: dto.status,
        userId,
        userName: dto.actor?.userName,
      });
    }

    if (dto.priority !== undefined && dto.priority !== existing.priority) {
      updateData.priority = dto.priority;
      historyEntries.push({
        companyId,
        action: "updated",
        field: "priority",
        oldValue: existing.priority,
        newValue: dto.priority,
        userId,
        userName: dto.actor?.userName,
      });
    }

    if (dto.assigneeId !== undefined && dto.assigneeId !== existing.assigneeId) {
      updateData.assigneeId = dto.assigneeId || null;
      historyEntries.push({
        companyId,
        action: "updated",
        field: "assigneeId",
        oldValue: existing.assigneeId,
        newValue: dto.assigneeId || null,
        userId,
        userName: dto.actor?.userName,
      });
    }

    if (dto.type !== undefined) updateData.type = dto.type;
    if (dto.parentId !== undefined) updateData.parentId = dto.parentId || null;
    if (dto.sprintId !== undefined) updateData.sprintId = dto.sprintId || null;
    if (dto.department !== undefined) updateData.department = dto.department || null;
    if (dto.estimatedHours !== undefined) updateData.estimatedHours = dto.estimatedHours;
    if (dto.delayReason !== undefined) updateData.delayReason = dto.delayReason;
    if (dto.sequenceOrder !== undefined) updateData.sequenceOrder = dto.sequenceOrder;
    if (dto.claimedAt !== undefined) updateData.claimedAt = dto.claimedAt ? new Date(dto.claimedAt) : null;
    if (dto.claimedBy !== undefined) updateData.claimedBy = dto.claimedBy;
    if (dto.contractId !== undefined) updateData.contractId = dto.contractId || null;
    if (dto.dealId !== undefined) updateData.dealId = dto.dealId || null;
    if (dto.contactId !== undefined) updateData.contactId = dto.contactId || null;
    if (dto.projectId !== undefined) updateData.projectId = dto.projectId || null;
    if (dto.serviceItemId !== undefined) updateData.serviceItemId = dto.serviceItemId || null;
    if (dto.tags !== undefined) updateData.tags = dto.tags;
    if (dto.requiredSkills !== undefined) updateData.requiredSkills = cleanSkills(dto.requiredSkills);
    if (dto.dueDate !== undefined) updateData.dueDate = dto.dueDate ? new Date(dto.dueDate) : null;
    if (dto.startDate !== undefined) updateData.startDate = dto.startDate ? new Date(dto.startDate) : null;

    if (historyEntries.length > 0) {
      updateData.history = { create: historyEntries };
    }

    const updated = await this.prisma.departmentTask.update({
      where: { id },
      data: updateData,
      include: {
        assignee: true,
        reporter: true,
        attachments: true,
        timeLogs: true,
        history: { orderBy: { timestamp: "desc" }, take: 10 },
      },
    });

    // WP-10: Record audit event for task update (only if changes were made)
    if (historyEntries.length > 0) {
      await this.auditService.record(
        companyId,
        userId,
        {
          action: "updated",
          resourceType: "departmentTask",
          resourceId: updated.id,
          before: null,
          after: {
            id: updated.id,
            title: updated.title,
            status: updated.status,
            assigneeId: updated.assigneeId,
            priority: updated.priority,
            type: updated.type,
          },
          ip: undefined,
        }
      );
    }

    if (updateData.assigneeId && updateData.assigneeId !== existing.assigneeId) {
      await this.notifyTaskAssigned(companyId, userId, dto.actor?.userName, updated);
    }

    return mapTaskToResponse(updated);
  }

  /**
   * Self-service status move: members without tasks.edit may only change
   * `status` on tasks assigned to them. Tasks sitting in review still need
   * tasks.approve to reach done, mirroring the board's drag rule.
   */
  async updateOwnStatus(
    companyId: string,
    userId: string,
    id: string,
    status: unknown,
    caller: { permissions?: string[]; role?: string },
  ) {
    if (typeof status !== "string" || !status.trim()) {
      throw new BadRequestException("status is required");
    }

    const existing = await this.prisma.departmentTask.findFirst({
      where: { id, companyId, deletedAt: null },
      select: { id: true, assigneeId: true, status: true },
    });
    if (!existing) {
      throw new NotFoundException("Task not found");
    }

    const held = new Set(caller.permissions ?? []);
    const privileged =
      held.has("tasks.edit") ||
      ["admin", "super_admin", "platform_admin", "owner"].includes(
        String(caller.role ?? "").toLowerCase(),
      );

    if (!privileged && existing.assigneeId !== userId) {
      throw new ForbiddenException(
        "You can only change the status of tasks assigned to you",
      );
    }

    if (
      !privileged &&
      existing.status === "in_review" &&
      status.trim().toLowerCase() === "done" &&
      !held.has("tasks.approve")
    ) {
      throw new ForbiddenException(
        "Approval permission is required to complete a task in review",
      );
    }

    return this.update(companyId, userId, id, { status } as UpdateTaskDto);
  }

  /**
   * Tell the assignee a task landed on them. The message text matches the
   * pattern the frontend's notification localizer parses for task_assigned.
   * A notification failure must never fail the task write itself.
   */
  private async notifyTaskAssigned(
    companyId: string,
    actorId: string,
    actorName: string | undefined,
    task: { id: string; title: string; assigneeId?: string | null },
  ) {
    const assigneeId = task.assigneeId;
    if (!this.notifications || !assigneeId || assigneeId === actorId) return;
    try {
      const actor =
        actorName?.trim() ||
        (await this.prisma.user.findUnique({
          where: { id: actorId },
          select: { name: true },
        }))?.name ||
        "A teammate";
      await this.notifications.create({
        companyId,
        userId: assigneeId,
        type: "task_assigned",
        title: `Task assigned: ${task.title}`,
        message: `The task "${task.title}" was assigned by ${actor}.`,
        link: `/tasks/${task.id}`,
      });
    } catch {
      // notifications are best-effort
    }
  }

  async remove(companyId: string, id: string) {
    const existing = await this.prisma.departmentTask.findFirst({
      where: { id, companyId, deletedAt: null },
    });

    if (!existing) {
      throw new NotFoundException("Task not found");
    }

    await this.prisma.departmentTask.update({
      where: { id },
      data: { deletedAt: new Date() },
    });

    return { success: true, removed: true };
  }

  // -------------------------------------------------------------------------
  // Contract-to-Task Conversion (Concurrency-Guaranteed & Idempotent)
  // -------------------------------------------------------------------------
  async convertContractToTasks(
    companyId: string,
    userId: string,
    dto: ConvertContractTasksDto
  ) {
    return this.prisma.$transaction(async (tx) => {
      // 1. Pessimistic row-level lock on the CrmContract to serialize concurrent conversion attempts
      if (typeof (tx as any).$queryRawUnsafe === "function") {
        const lockedRows: any[] = await tx.$queryRawUnsafe(
          `SELECT id FROM "CrmContract" WHERE id = $1 AND "companyId" = $2 AND "deletedAt" IS NULL FOR UPDATE`,
          dto.contractId,
          companyId
        );

        if (!lockedRows || lockedRows.length === 0) {
          throw new NotFoundException({
            code: "CONTRACT_NOT_FOUND",
            message: "Contract not found or does not belong to your company.",
          });
        }
      }

      // 2. Fetch fresh contract state within the locked transaction
      const contract = await tx.crmContract.findFirst({
        where: { id: dto.contractId, companyId, deletedAt: null },
        include: { contact: true, deal: true },
      });

      if (!contract) {
        throw new NotFoundException({
          code: "CONTRACT_NOT_FOUND",
          message: "Contract not found or does not belong to your company.",
        });
      }

      const form = contract.form as any;
      const services = Array.isArray(form?.services) ? form.services : [];

      if (services.length === 0) {
        throw new BadRequestException("The referenced contract has no service items to convert.");
      }

      let targetServices = services;
      if (dto.selectedServiceIds && dto.selectedServiceIds.length > 0) {
        targetServices = services.filter((s: any) => dto.selectedServiceIds!.includes(s.id));
      }

      const pendingServices = targetServices.filter((s: any) => !s.isConverted || !s.convertedTaskId);

      if (pendingServices.length === 0) {
        return {
          success: true,
          message: "All selected service items have already been converted to tasks.",
          alreadyConverted: true,
          createdCount: 0,
          tasks: [],
        };
      }

      const userIdsToCheck = pendingServices
        .map((s: any) => s.responsibleUserId?.trim())
        .filter(Boolean);

      if (userIdsToCheck.length > 0) {
        const activeMembers = await tx.companyMembership.findMany({
          where: { userId: { in: userIdsToCheck }, companyId, status: "ACTIVE" },
          select: { userId: true },
        });
        const validUserIds = new Set(activeMembers.map((m) => m.userId));

        for (const s of pendingServices) {
          if (s.responsibleUserId && !validUserIds.has(s.responsibleUserId)) {
            throw new BadRequestException(
              `Assigned responsible user '${s.responsibleUserId}' does not belong to this company.`
            );
          }
        }
      }

      const createdMainTasks: any[] = [];
      const allCreatedIds: string[] = Array.isArray(contract.createdTaskIds)
        ? (contract.createdTaskIds as string[])
        : [];
      const updatedServices = [...services];

      for (const service of pendingServices) {
        const responsibleId = service.responsibleUserId?.trim() || null;
        const contactName = contract.contact
          ? (contract.contact.accountName ||
              `${contract.contact.firstName || ""} ${contract.contact.lastName || ""}`.trim())
          : "";
        const clientName = form?.client?.name || contactName || contract.title;

        const mainDesc = [
          `📌 مهمة رئيسية مرحلة من العقد رقم: ${form?.contractNumber || contract.id}`,
          `معرف العقد: ${contract.id}`,
          `العميل: ${clientName}`,
          `القسم المختص: ${service.department || "عام"}`,
          service.description ? `التفاصيل: ${service.description}` : "",
          `المدة المقدرة: ${service.durationDays || 7} أيام (${service.estimatedHours || 0} ساعة)`,
        ]
          .filter(Boolean)
          .join("\n");

        let mainTask;
        try {
          mainTask = await tx.departmentTask.create({
            data: {
              companyId,
              title: `${service.name} — ${clientName}`,
              description: mainDesc,
              status: "todo",
              priority: "high",
              type: "task",
              department: service.department || "operations",
              estimatedHours: service.estimatedHours || 0,
              contractId: contract.id,
              dealId: contract.dealId,
              contactId: contract.contactId,
              serviceItemId: service.id,
              assigneeId: responsibleId,
              reporterId: userId,
              history: {
                create: {
                  companyId,
                  action: "created",
                  userId,
                  field: "contractId",
                  newValue: contract.id,
                },
              },
            },
          });
        } catch (createErr: any) {
          if (
            createErr.code === "P2002" ||
            (createErr.message && createErr.message.includes("unique constraint"))
          ) {
            // Already created concurrently by another transaction
            continue;
          }
          throw createErr;
        }

        createdMainTasks.push(mainTask);
        allCreatedIds.push(mainTask.id);

        const subtasks = Array.isArray(service.subtasks)
          ? [...service.subtasks].sort((a, b) => (a.sequenceOrder || 0) - (b.sequenceOrder || 0))
          : [];

        for (let idx = 0; idx < subtasks.length; idx++) {
          const sub = subtasks[idx];
          const seqNum = sub.sequenceOrder || idx + 1;

          const subtask = await tx.departmentTask.create({
            data: {
              companyId,
              title: sub.title,
              description: `مهمة فرعية مرحلة من بند: ${service.name}\nالتسلسل التنفيذي: #${seqNum}\nالقسم: ${service.department || "عام"}\nالعقد: ${contract.id}`,
              status: "todo",
              priority: "medium",
              type: "subtask",
              parentId: mainTask.id,
              sequenceOrder: seqNum,
              department: service.department || "operations",
              estimatedHours: sub.estimatedHours || 0,
              contractId: contract.id,
              dealId: contract.dealId,
              contactId: contract.contactId,
              serviceItemId: service.id,
              assigneeId: responsibleId,
              reporterId: userId,
            },
          });

          allCreatedIds.push(subtask.id);
        }

        const sIndex = updatedServices.findIndex((s: any) => s.id === service.id);
        if (sIndex !== -1) {
          updatedServices[sIndex] = {
            ...updatedServices[sIndex],
            isConverted: true,
            convertedTaskId: mainTask.id,
          };
        }
      }

      if (createdMainTasks.length === 0) {
        return {
          success: true,
          message: "All selected service items have already been converted to tasks.",
          alreadyConverted: true,
          createdCount: 0,
          tasks: [],
        };
      }

      const allConverted = updatedServices.every((s: any) => s.isConverted && s.convertedTaskId);

      await tx.crmContract.update({
        where: { id: contract.id },
        data: {
          form: {
            ...form,
            services: updatedServices,
          },
          convertedToTasks: allConverted,
          createdTaskIds: allCreatedIds,
        },
      });

      return {
        success: true,
        message: `Successfully converted ${createdMainTasks.length} services to department tasks.`,
        createdCount: createdMainTasks.length,
        tasks: createdMainTasks.map(mapTaskToResponse),
      };
    });
  }

  // -------------------------------------------------------------------------
  // Comments
  // -------------------------------------------------------------------------
  async findComments(companyId: string, taskId: string) {
    const task = await this.prisma.departmentTask.findFirst({
      where: { id: taskId, companyId, deletedAt: null },
    });
    if (!task) throw new NotFoundException("Task not found");

    const comments = await this.prisma.taskComment.findMany({
      where: { taskId, companyId, deletedAt: null },
      orderBy: { createdAt: "asc" },
      include: { author: true },
    });

    return comments.map((c) => ({
      id: c.id,
      taskId: c.taskId,
      authorId: c.authorId,
      author: c.author
        ? {
            id: c.author.id,
            name: c.author.name,
            nameAr: c.author.nameAr,
            email: c.author.email,
            avatar: c.author.avatar,
          }
        : undefined,
      content: c.content,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
    }));
  }

  async createComment(companyId: string, userId: string, taskId: string, dto: CreateCommentDto) {
    const task = await this.prisma.departmentTask.findFirst({
      where: { id: taskId, companyId, deletedAt: null },
    });
    if (!task) throw new NotFoundException("Task not found");

    const [comment] = await this.prisma.$transaction([
      this.prisma.taskComment.create({
        data: {
          companyId,
          taskId,
          authorId: userId,
          content: dto.content.trim(),
        },
        include: { author: true },
      }),
      this.prisma.departmentTask.update({
        where: { id: taskId },
        data: { commentsCount: { increment: 1 } },
      }),
    ]);

    return {
      id: comment.id,
      taskId: comment.taskId,
      authorId: comment.authorId,
      author: comment.author
        ? {
            id: comment.author.id,
            name: comment.author.name,
            nameAr: comment.author.nameAr,
            email: comment.author.email,
            avatar: comment.author.avatar,
          }
        : undefined,
      content: comment.content,
      createdAt: comment.createdAt.toISOString(),
      updatedAt: comment.updatedAt.toISOString(),
    };
  }

  async updateComment(companyId: string, userId: string, commentId: string, dto: UpdateCommentDto) {
    const comment = await this.prisma.taskComment.findFirst({
      where: { id: commentId, companyId, deletedAt: null },
    });
    if (!comment) throw new NotFoundException("Comment not found");
    if (comment.authorId !== userId) {
      throw new ForbiddenException("You can only edit your own comments");
    }

    const updated = await this.prisma.taskComment.update({
      where: { id: commentId },
      data: { content: dto.content.trim() },
      include: { author: true },
    });

    return {
      id: updated.id,
      taskId: updated.taskId,
      authorId: updated.authorId,
      author: updated.author
        ? {
            id: updated.author.id,
            name: updated.author.name,
            nameAr: updated.author.nameAr,
            email: updated.author.email,
            avatar: updated.author.avatar,
          }
        : undefined,
      content: updated.content,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  async removeComment(companyId: string, userId: string, commentId: string) {
    const comment = await this.prisma.taskComment.findFirst({
      where: { id: commentId, companyId, deletedAt: null },
    });
    if (!comment) throw new NotFoundException("Comment not found");
    if (comment.authorId !== userId) {
      throw new ForbiddenException("You can only delete your own comments");
    }

    await this.prisma.$transaction([
      this.prisma.taskComment.update({
        where: { id: commentId },
        data: { deletedAt: new Date() },
      }),
      this.prisma.departmentTask.update({
        where: { id: comment.taskId },
        data: { commentsCount: { decrement: 1 } },
      }),
    ]);

    return { success: true };
  }

  // -------------------------------------------------------------------------
  // Time Logs
  // -------------------------------------------------------------------------
  async createTimeLog(companyId: string, userId: string, taskId: string, dto: CreateTimeLogDto) {
    const task = await this.prisma.departmentTask.findFirst({
      where: { id: taskId, companyId, deletedAt: null },
    });
    if (!task) throw new NotFoundException("Task not found");

    // 1.5 hours is 90 minutes: hours and minutes are normalised together
    // instead of storing the fractional part as a whole hour
    const totalMinutes = Math.round(Number(dto.hours ?? 0) * 60) + Number(dto.minutes ?? 0);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    // the project and the employee travel with the log, so project and person
    // totals do not depend on the task's current state
    const [employee, taskRow] = await Promise.all([
      this.prisma.employee.findFirst({ where: { companyId, userId, deletedAt: null }, select: { id: true } }),
      this.prisma.departmentTask.findFirst({ where: { id: taskId }, select: { projectId: true } }),
    ]);
    const timeLog = await this.prisma.taskTimeLog.create({
      data: {
        companyId,
        taskId,
        userId,
        employeeId: employee?.id ?? null,
        projectId: taskRow?.projectId ?? null,
        hours,
        minutes,
        description: dto.description || "",
        date: dto.date ? new Date(dto.date) : new Date(),
        source: "manual",
      },
    });

    await this.prisma.taskHistory.create({
      data: {
        companyId,
        taskId,
        action: "time_logged",
        field: "timeLogs",
        newValue: `${hours}h ${minutes}m`,
        userId,
      },
    });

    return {
      id: timeLog.id,
      userId: timeLog.userId,
      hours: timeLog.hours,
      minutes: timeLog.minutes,
      description: timeLog.description,
      date: timeLog.date.toISOString(),
    };
  }

  // -------------------------------------------------------------------------
  // Sprints
  // -------------------------------------------------------------------------
  async findSprints(companyId: string) {
    const sprints = await this.prisma.sprint.findMany({
      where: { companyId, deletedAt: null },
      orderBy: { startDate: "desc" },
    });

    return sprints.map((s) => ({
      id: s.id,
      name: s.name,
      // the screen groups sprints by project, so the project has to travel with
      // every row instead of being implied by the call that fetched it
      projectId: s.projectId ?? null,
      startDate: s.startDate.toISOString(),
      endDate: s.endDate.toISOString(),
      status: s.status as any,
      scope: s.scope as any,
      goal: s.goal ?? undefined,
      createdAt: s.createdAt.toISOString(),
      updatedAt: s.updatedAt.toISOString(),
    }));
  }

  async createSprint(companyId: string, dto: CreateSprintDto) {
    assertStateValues("Sprint", dto);
    if (dto.projectId) {
      const project = await this.prisma.project.findFirst({
        where: { id: dto.projectId, companyId, deletedAt: null },
        select: { id: true },
      });
      if (!project) {
        throw new BadRequestException("Referenced project not found in your company.");
      }
    }
    const sprint = await this.prisma.sprint.create({
      data: {
        companyId,
        projectId: dto.projectId ?? null,
        name: dto.name.trim(),
        startDate: new Date(dto.startDate),
        endDate: new Date(dto.endDate),
        status: dto.status || "planned",
        scope: dto.scope || "company",
        goal: dto.goal || null,
      },
    });

    return {
      id: sprint.id,
      name: sprint.name,
      startDate: sprint.startDate.toISOString(),
      endDate: sprint.endDate.toISOString(),
      status: sprint.status as any,
      scope: sprint.scope as any,
      goal: sprint.goal ?? undefined,
      projectId: sprint.projectId ?? null,
      createdAt: sprint.createdAt.toISOString(),
      updatedAt: sprint.updatedAt.toISOString(),
    };
  }

  async updateSprint(companyId: string, id: string, dto: UpdateSprintDto) {
    assertStateValues("Sprint", dto);
    const existing = await this.prisma.sprint.findFirst({
      where: { id, companyId, deletedAt: null },
    });
    if (!existing) throw new NotFoundException("Sprint not found");

    const updateData: any = {};
    if (dto.name !== undefined) updateData.name = dto.name.trim();
    if (dto.startDate !== undefined) updateData.startDate = new Date(dto.startDate);
    if (dto.endDate !== undefined) updateData.endDate = new Date(dto.endDate);
    if (dto.status !== undefined) updateData.status = dto.status;
    if (dto.scope !== undefined) updateData.scope = dto.scope;
    if (dto.goal !== undefined) updateData.goal = dto.goal;

    const updated = await this.prisma.sprint.update({
      where: { id },
      data: updateData,
    });

    return {
      id: updated.id,
      name: updated.name,
      startDate: updated.startDate.toISOString(),
      endDate: updated.endDate.toISOString(),
      status: updated.status as any,
      scope: updated.scope as any,
      goal: updated.goal ?? undefined,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    };
  }
}
