import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from "@nestjs/swagger";
import { IsEnum, IsInt, IsOptional, IsString, Max, Min } from "class-validator";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard.js";
import { PermissionsGuard } from "../auth/guards/permissions.guard.js";
import { RequirePermission } from "../auth/decorators/require-permission.decorator.js";
import { CurrentUser } from "../auth/decorators/current-user.decorator.js";
import { ResponseMessage } from "../common/decorators/response-message.decorator.js";
import { PrismaService } from "../common/prisma.service.js";
import { EntitlementService, planRank } from "./entitlement.service.js";
import {
  CORE_MODULE_KEYS,
  OPTIONAL_ADDON_MODULE_KEYS,
  isCoreModule,
  isOptionalAddon,
  summarizePlan,
} from "./entitlement-keys.js";

export class TenantChangePlanDto {
  @IsOptional()
  @IsString()
  planId?: string;

  @IsOptional()
  @IsString()
  planCode?: string;

  @IsOptional()
  @IsEnum(["MONTHLY", "YEARLY"])
  billingInterval?: "MONTHLY" | "YEARLY";

  @IsOptional()
  @IsString()
  reason?: string;
}

export class TenantRenewSubscriptionDto {
  @IsOptional()
  @IsEnum(["MONTHLY", "YEARLY"])
  billingInterval?: "MONTHLY" | "YEARLY";

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(12)
  periods?: number;

  @IsOptional()
  @IsString()
  reason?: string;
}

export class TenantSubscriptionReasonDto {
  @IsOptional()
  @IsString()
  reason?: string;
}

/**
 * Tenant self-service for plans, subscription and entitlements.
 * Tenant scope is ALWAYS the authenticated membership's companyId
 * (@CurrentUser user, resolved by PermissionsGuard) — never a client
 * supplied companyId, so cross-tenant access is impossible by construction.
 */
@ApiTags("Entitlements")
@ApiBearerAuth("bearer")
@Controller()
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class EntitlementsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: EntitlementService,
  ) {}

  private normalizePlan(plan: any) {
    const { limits, capabilities } = summarizePlan(plan);
    return { ...plan, limits, capabilities };
  }

  // -------------------------------------------------------------------------
  // Plans (available = active + public)
  // -------------------------------------------------------------------------

  @Get("plans")
  @RequirePermission("pricing.view")
  @ResponseMessage("Available plans listed")
  @ApiOperation({ summary: "List available plans (active, public) with limits and capabilities" })
  async listAvailablePlans() {
    const plans = await this.prisma.subscriptionPlan.findMany({
      where: { isActive: true, isPublic: true },
      include: { entitlements: true },
      orderBy: [{ priceMonthly: "asc" }, { createdAt: "asc" }],
    });
    return plans.map((p) => this.normalizePlan(p));
  }

  @Get("plans/:id")
  @RequirePermission("pricing.view")
  @ResponseMessage("Plan retrieved")
  @ApiOperation({ summary: "Get an available plan by id or code, with limits and capabilities" })
  @ApiParam({ name: "id", description: "Plan id or plan code (e.g. STARTER)", type: String })
  async getAvailablePlan(@Param("id") id: string) {
    const plan = await this.prisma.subscriptionPlan.findFirst({
      where: {
        isActive: true,
        isPublic: true,
        OR: [{ id }, { code: id }, { code: id.toUpperCase() }],
      },
      include: { entitlements: true },
    });
    if (!plan) throw new NotFoundException("Plan not found");
    return this.normalizePlan(plan);
  }

  @Post("plans/:id/validate-change")
  @RequirePermission("pricing.view")
  @ResponseMessage("Plan change validated")
  @ApiOperation({ summary: "Validate changing the current subscription to a target plan (no persistence)" })
  @ApiParam({ name: "id", description: "Target plan id or code", type: String })
  async validatePlanChange(@CurrentUser() user: any, @Param("id") id: string, @Body() _body?: TenantSubscriptionReasonDto) {
    const companyId = user.companyId;
    const target = await this.prisma.subscriptionPlan.findFirst({
      where: {
        isActive: true,
        isPublic: true,
        OR: [{ id }, { code: id }, { code: id.toUpperCase() }],
      },
      include: { entitlements: true },
    });
    if (!target) throw new NotFoundException("Target plan not found or not available");

    const sub: any = await this.entitlements.getSubscription(companyId);
    const errors: string[] = [];
    const warnings: string[] = [];
    let direction: string | null = null;

    if (!sub) {
      errors.push("Company has no subscription to change; create one via platform or registration");
    } else {
      if (target.id === sub.planId) errors.push("Company is already on this plan");
      const delta = planRank(target) - planRank(sub.plan);
      direction = delta > 0 ? "UPGRADE" : delta < 0 ? "DOWNGRADE" : "SAME";
      const usage = await this.entitlements.getUsageLimits(companyId);
      if (target.maxUsers > 0 && usage.usage.users > target.maxUsers) {
        warnings.push(`Target maxUsers (${target.maxUsers}) is below current users (${usage.usage.users})`);
      }
      if (target.maxBranches > 0 && usage.usage.branches > target.maxBranches) {
        warnings.push(`Target maxBranches (${target.maxBranches}) is below current branches (${usage.usage.branches})`);
      }
      if (target.storageQuotaMb > 0 && usage.usage.storageQuotaMb > target.storageQuotaMb) {
        warnings.push(`Target storageQuotaMb (${target.storageQuotaMb}) is below current usage (${usage.usage.storageQuotaMb.toFixed(2)} MB)`);
      }
    }

    const { limits, capabilities } = summarizePlan(target);
    return {
      valid: errors.length === 0,
      errors,
      warnings,
      direction,
      currentPlanCode: sub?.plan?.code ?? null,
      targetPlan: this.normalizePlan(target),
      targetLimits: limits,
      targetCapabilities: capabilities,
      coreModulesGuaranteed: [...CORE_MODULE_KEYS],
    };
  }

  // -------------------------------------------------------------------------
  // Current subscription + history + status validation
  // -------------------------------------------------------------------------

  @Get("subscription")
  @RequirePermission("company.view")
  @ResponseMessage("Current subscription retrieved")
  @ApiOperation({ summary: "Retrieve the current company subscription with entitlement validation" })
  async getCurrentSubscription(@CurrentUser() user: any) {
    const companyId = user.companyId;
    const sub: any = await this.entitlements.getSubscription(companyId);
    const entitlements = await this.entitlements.getMyEntitlements(companyId);
    return {
      companyId,
      subscription: sub,
      plan: sub?.plan ? this.normalizePlan(sub.plan) : null,
      statusValidation: entitlements.statusValidation,
      entitlements,
    };
  }

  @Get("subscription/history")
  @RequirePermission("company.view")
  @ResponseMessage("Subscription history retrieved")
  @ApiOperation({ summary: "Subscription history for the current company (historical records preserved)" })
  async getSubscriptionHistory(@CurrentUser() user: any) {
    return this.prisma.subscriptionHistory.findMany({
      where: { companyId: user.companyId },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
  }

  @Get("subscription/validate")
  @RequirePermission("company.view")
  @ResponseMessage("Subscription status validated")
  @ApiOperation({ summary: "Validate current subscription status and module availability" })
  async validateCurrentSubscription(@CurrentUser() user: any) {
    const [validation, entitlements] = await Promise.all([
      this.entitlements.validateSubscription(user.companyId),
      this.entitlements.getMyEntitlements(user.companyId),
    ]);
    return { ...validation, modules: entitlements.modules, quotas: entitlements.quotas, limits: entitlements.limits };
  }

  // -------------------------------------------------------------------------
  // Subscription lifecycle (tenant-initiated, pricing.manage)
  // -------------------------------------------------------------------------

  @Post("subscription/change-plan")
  @RequirePermission("pricing.manage")
  @ResponseMessage("Subscription plan changed")
  @ApiOperation({ summary: "Change plan (any direction) for the current company" })
  async changePlan(@CurrentUser() user: any, @Body() body: TenantChangePlanDto) {
    return this.entitlements.changePlan(
      user.companyId,
      { ...body, requirePublic: true },
      user.userId || user.id,
    );
  }

  @Post("subscription/upgrade")
  @RequirePermission("pricing.manage")
  @ResponseMessage("Subscription upgraded")
  @ApiOperation({ summary: "Upgrade to a higher-ranked plan" })
  async upgrade(@CurrentUser() user: any, @Body() body: TenantChangePlanDto) {
    return this.entitlements.changePlan(
      user.companyId,
      { ...body, direction: "UPGRADE", requirePublic: true },
      user.userId || user.id,
    );
  }

  @Post("subscription/downgrade")
  @RequirePermission("pricing.manage")
  @ResponseMessage("Subscription downgraded")
  @ApiOperation({ summary: "Downgrade to a lower-ranked plan" })
  async downgrade(@CurrentUser() user: any, @Body() body: TenantChangePlanDto) {
    return this.entitlements.changePlan(
      user.companyId,
      { ...body, direction: "DOWNGRADE", requirePublic: true },
      user.userId || user.id,
    );
  }

  @Post("subscription/renew")
  @RequirePermission("pricing.manage")
  @ResponseMessage("Subscription renewed")
  @ApiOperation({ summary: "Renew the current subscription period (extends or reactivates)" })
  async renew(@CurrentUser() user: any, @Body() body: TenantRenewSubscriptionDto) {
    return this.entitlements.renewSubscription(user.companyId, body ?? {}, user.userId || user.id);
  }

  // -------------------------------------------------------------------------
  // Entitlements (calculated from plan + add-ons)
  // -------------------------------------------------------------------------

  @Get("entitlements")
  @RequirePermission("company.view")
  @ResponseMessage("Company entitlements retrieved")
  @ApiOperation({ summary: "Retrieve calculated company entitlements (core on all plans + entitled add-ons)" })
  async getEntitlements(@CurrentUser() user: any) {
    return this.entitlements.getMyEntitlements(user.companyId);
  }

  @Get("entitlements/usage")
  @RequirePermission("company.view")
  @ResponseMessage("Entitlement usage retrieved")
  @ApiOperation({ summary: "Current usage vs plan limits (users, branches, storage)" })
  async getEntitlementUsage(@CurrentUser() user: any) {
    return this.entitlements.getUsageLimits(user.companyId);
  }

  @Get("entitlements/effective-access")
  @RequirePermission("company.view")
  @ResponseMessage("Effective module access retrieved")
  @ApiOperation({ summary: "Per-module backend access explanation for the current company" })
  async getEffectiveAccess(@CurrentUser() user: any) {
    return this.entitlements.getEffectiveAccess(user.companyId);
  }

  // -------------------------------------------------------------------------
  // Optional module activation (tenant toggle; core is not toggleable)
  // -------------------------------------------------------------------------

  @Get("company-modules")
  @RequirePermission("company.view")
  @ResponseMessage("Company modules listed")
  @ApiOperation({ summary: "List CompanyModule toggles for the current company" })
  async listCompanyModules(@CurrentUser() user: any) {
    return this.prisma.companyModule.findMany({
      where: { companyId: user.companyId },
      include: { module: true },
      orderBy: { moduleKey: "asc" },
    });
  }

  private assertTenantToggleable(moduleKey: string, action: "activate" | "deactivate") {
    if (isCoreModule(moduleKey)) {
      throw new BadRequestException(
        `Core module "${moduleKey}" cannot be ${action === "activate" ? "toggled" : "deactivated"}; core modules are always available on all plans`,
      );
    }
    if (!isOptionalAddon(moduleKey)) {
      throw new BadRequestException(
        `Module "${moduleKey}" is not an optional add-on (allowed: ${OPTIONAL_ADDON_MODULE_KEYS.join(", ")})`,
      );
    }
  }

  @Post("company-modules/:moduleKey/enable")
  @RequirePermission("company.manage")
  @ResponseMessage("Optional module activated")
  @ApiOperation({ summary: "Activate an optional add-on module (real_estate, agency) when entitled" })
  @ApiParam({ name: "moduleKey", description: "Optional add-on module key", type: String })
  async enableModule(@CurrentUser() user: any, @Param("moduleKey") moduleKey: string) {
    this.assertTenantToggleable(moduleKey, "activate");
    return this.entitlements.activateModule(user.companyId, moduleKey, user.userId || user.id);
  }

  @Post("company-modules/:moduleKey/activate")
  @RequirePermission("company.manage")
  @HttpCode(HttpStatus.OK)
  @ResponseMessage("Optional module activated")
  @ApiOperation({ summary: "Alias of enable: activate an optional add-on module" })
  @ApiParam({ name: "moduleKey", description: "Optional add-on module key", type: String })
  async activateModule(@CurrentUser() user: any, @Param("moduleKey") moduleKey: string) {
    return this.enableModule(user, moduleKey);
  }

  @Post("company-modules/:moduleKey/disable")
  @RequirePermission("company.manage")
  @ResponseMessage("Optional module deactivated")
  @ApiOperation({ summary: "Deactivate an optional add-on module safely (company data is preserved)" })
  @ApiParam({ name: "moduleKey", description: "Optional add-on module key", type: String })
  async disableModule(@CurrentUser() user: any, @Param("moduleKey") moduleKey: string) {
    this.assertTenantToggleable(moduleKey, "deactivate");
    const updated: any = await this.entitlements.deactivateModule(
      user.companyId,
      moduleKey,
      user.userId || user.id,
    );
    return { ...updated, dataPreserved: true };
  }

  @Post("company-modules/:moduleKey/deactivate")
  @RequirePermission("company.manage")
  @HttpCode(HttpStatus.OK)
  @ResponseMessage("Optional module deactivated")
  @ApiOperation({ summary: "Alias of disable: deactivate an optional add-on module safely" })
  @ApiParam({ name: "moduleKey", description: "Optional add-on module key", type: String })
  async deactivateModule(@CurrentUser() user: any, @Param("moduleKey") moduleKey: string) {
    return this.disableModule(user, moduleKey);
  }
}
