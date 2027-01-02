import { Module } from "@nestjs/common";
import { StorageModule } from "../storage/storage.module.js";
import { AuditModule } from "../audit/audit.module.js";
import { EntitlementsModule } from "../entitlements/entitlements.module.js";
import { NotificationsModule } from "../notifications/notifications.module.js";
import { TasksController } from "./tasks.controller.js";
import { TasksService } from "./tasks.service.js";
import { TaskValidationService } from "./tasks-validator.service.js";
import { CommentsController } from "./comments.controller.js";
import { SprintsController } from "./sprints.controller.js";
import { TaskAttachmentsController } from "./task-attachments.controller.js";
import { TasksCompatController } from "./tasks-compat.controller.js";
import { TimeTrackingController } from "./time-tracking.controller.js";
import { TimeTrackingService } from "./time-tracking.service.js";

@Module({
  imports: [StorageModule, AuditModule, EntitlementsModule, NotificationsModule],
  controllers: [
    TasksCompatController,
    TasksController,
    CommentsController,
    SprintsController,
    TaskAttachmentsController,
    TimeTrackingController,
  ],
  providers: [
    TasksService,
    TaskValidationService,
    TimeTrackingService,
  ],
  exports: [TasksService],
})
export class TasksModule {}
