import { Module } from "@nestjs/common";
import { PrismaService } from "../common/prisma.service.js";
import { AuditModule } from "../audit/audit.module.js";
import { PermissionsController } from "./permissions.controller.js";
import { PermissionsService } from "./permissions.service.js";

@Module({
  imports: [AuditModule],
  controllers: [PermissionsController],
  providers: [PermissionsService, PrismaService],
  exports: [PermissionsService],
})
export class PermissionsModule {}
