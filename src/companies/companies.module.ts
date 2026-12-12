import { Module } from "@nestjs/common";
import { PrismaService } from "../common/prisma.service.js";
import { CompaniesController } from "./companies.controller.js";
import { CompaniesService } from "./companies.service.js";
import { CompanyInvitationsController } from "./invitations.controller.js";
import { CompanyInvitationsService } from "./invitations.service.js";
import { EntitlementsModule } from "../entitlements/entitlements.module.js";
import { AuditModule } from "../audit/audit.module.js";

@Module({
  imports: [EntitlementsModule, AuditModule],
  controllers: [CompaniesController, CompanyInvitationsController],
  providers: [CompaniesService, CompanyInvitationsService, PrismaService],
  exports: [CompaniesService, CompanyInvitationsService],
})
export class CompaniesModule {}
