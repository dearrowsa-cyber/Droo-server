import { Module } from "@nestjs/common";
import { PrismaService } from "../common/prisma.service.js";
import { EntitlementService } from "./entitlement.service.js";
import { EntitlementGuard } from "./entitlement.guard.js";
import { ProvisioningService } from "./provisioning.service.js";
import { EntitlementsController } from "./entitlements.controller.js";

@Module({
  controllers: [EntitlementsController],
  providers: [PrismaService, EntitlementService, EntitlementGuard, ProvisioningService],
  exports: [EntitlementService, EntitlementGuard, ProvisioningService],
})
export class EntitlementsModule {}
