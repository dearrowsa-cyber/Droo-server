import { Module } from "@nestjs/common";
import { PrismaService } from "../common/prisma.service.js";
import { BranchesController } from "./branches.controller.js";
import { BranchesService } from "./branches.service.js";
import { AuditModule } from "../audit/audit.module.js";

@Module({
  imports: [AuditModule],
  controllers: [BranchesController],
  providers: [BranchesService, PrismaService],
  exports: [BranchesService],
})
export class BranchesModule {}
