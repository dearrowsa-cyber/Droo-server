import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../common/prisma.service.js";
import {
  CORE_MODULE_KEYS,
  OPTIONAL_ADDON_MODULE_KEYS,
  isCoreModule,
  planIncludesModule,
  resolveLimit,
  subscriptionBlockReason,
  summarizePlan,
} from "./entitlement-keys.js";

export type SubscriptionStatus =
  | "TRIALING"
  | "ACTIVE"
  | "PAST_DUE"
  | "GRACE_PERIOD"
  | "SUSPENDED"
  | "CANCELLED"
  | "EXPIRED";

export type BillingInterval = "MONTHLY" | "YEARLY";

export interface CreateSubscriptionInput {
  planId?: string;
  planCode?: string;
  status?: SubscriptionStatus;
  billingInterval?: BillingInterval;
  reason?: string;
  currentPeriodEnd?: string | Date;
}

export interface ChangeSubscriptionInput {
  planId?: string;
  planCode?: string;
  status?: SubscriptionStatus;
  billingInterval?: BillingInterval;
  reason?: string;
}

export interface ChangePlanInput {
  planId?: string;
  planCode?: string;
  billingInterval?: BillingInterval;
  reason?: string;
  direction?: "UPGRADE" | "DOWNGRADE";
  requirePublic?: boolean;
}

export interface RenewSubscriptionInput {
  billingInterval?: BillingInterval;
  periods?: number;
  reason?: string;
}

const STANDARD_RANK: Record<string, number> = { STARTER: 0, PRO: 1, ENTERPRISE: 2 };

/** Comparable rank for upgrade/downgrade validation (standard tiers first, then price). */
export function planRank(plan: { code: string; priceMonthly?: number | null; priceYearly?: number | null }): number {
  const tier = STANDARD_RANK[(plan.code ?? "").toUpperCase()];
  const monthly = plan.priceMonthly ?? 0;
  if (tier !== undefined) return tier * 1_000_000_000 + monthly;
  return monthly;
}

export function addBillingPeriods(from: Date, interval: BillingInterval, periods = 1): Date {
  const end = new Date(from);
  const n = Math.max(1, Math.min(12, Math.trunc(periods) || 1));
  if (interval === "YEARLY") end.setFullYear(end.getFullYear() + n);
  else end.setMonth(end.getMonth() + n);
  return end;
}

@Injectable()
export class EntitlementService {
  constructor(private readonly prisma: PrismaService) {}

  async getSubscription(companyId: string) {
    return this.prisma.subscription.findUnique({
      where: { companyId },
      include: { plan: { include: { entitlements: true } } },
    });
  }

  /** Deterministic lifecycle validation for a subscription row (null-safe). */
  validateSubscriptionRow(sub: any, now: Date = new Date()) {
    if (!sub) {
      return {
        subscriptionId: null,
        planId: null,
        planCode: null,
        status: null,
        isUsable: false,
        canAccessModules: false,
        isExpired: false,
        isSuspended: false,
        isCancelled: false,
        isTrialing: false,
        periodEndPassed: false,
        currentPeriodStart: null,
        currentPeriodEnd: null,
        trialEndsAt: null,
        graceEndsAt: null,
        reason: "NO_SUBSCRIPTION",
      };
    }
    const blockReason = subscriptionBlockReason(sub.status, sub.currentPeriodEnd, now);
    const periodEndPassed = !!sub.currentPeriodEnd && sub.currentPeriodEnd <= now;
    return {
      subscriptionId: sub.id,
      planId: sub.planId,
      planCode: sub.plan?.code ?? null,
      status: sub.status,
      isUsable: blockReason === null,
      canAccessModules: blockReason === null,
      isExpired: sub.status === "EXPIRED" || (sub.status === "CANCELLED" && periodEndPassed),
      isSuspended: sub.status === "SUSPENDED",
      isCancelled: sub.status === "CANCELLED",
      isTrialing: sub.status === "TRIALING",
      periodEndPassed,
      currentPeriodStart: sub.currentPeriodStart ?? null,
      currentPeriodEnd: sub.currentPeriodEnd ?? null,
      trialEndsAt: sub.trialEndsAt ?? null,
      graceEndsAt: sub.graceEndsAt ?? null,
      reason: blockReason ?? "OK",
    };
  }

  async validateSubscription(companyId: string) {
    const sub = await this.getSubscription(companyId);
    return { companyId, ...this.validateSubscriptionRow(sub) };
  }

  async hasModuleAccess(companyId: string, moduleKey: string): Promise<boolean> {
    return (await this.explainAccess(companyId, moduleKey)).allowed;
  }

  /**
   * Effective entitlements calculated from plan + optional add-ons.
   * D2: core modules are included on every plan by calculation, even when a
   * PlanEntitlement/CompanyModule row is missing; an optional add-on is only
   * allowed via an included plan entitlement or an active platform GRANT
   * (and never while the tenant toggle disables it or a DENY is active).
   * Expired/suspended subscriptions block every module.
   */
  async getMyEntitlements(companyId: string) {
    const sub: any = await this.getSubscription(companyId);
    if (!sub) {
      return {
        plan: null,
        planId: null,
        subscriptionId: null,
        subscriptionStatus: null,
        modules: {} as Record<string, boolean>,
        quotas: {} as Record<string, unknown>,
        limits: {
          maxUsers: resolveLimit(null),
          maxBranches: resolveLimit(null),
          storageQuotaMb: resolveLimit(null),
        },
        coreModules: [...CORE_MODULE_KEYS],
        optionalAddons: Object.fromEntries(
          OPTIONAL_ADDON_MODULE_KEYS.map((k) => [k, false]),
        ) as Record<string, boolean>,
        statusValidation: this.validateSubscriptionRow(null),
      };
    }

    const keys = new Set<string>([...CORE_MODULE_KEYS, ...OPTIONAL_ADDON_MODULE_KEYS]);
    for (const e of sub.plan?.entitlements ?? []) keys.add(e.moduleKey);
    // Discover catalog modules when available (guarded for partial mocks).
    try {
      const catalog: any =
        typeof (this.prisma as any).moduleCatalog?.findMany === "function"
          ? await this.prisma.moduleCatalog.findMany({
              where: { isActive: true },
              select: { key: true },
            })
          : [];
      if (Array.isArray(catalog)) for (const m of catalog) keys.add(m.key);
    } catch {
      // Catalog discovery is additive only; core/plan/add-on keys above suffice.
    }

    const modules: Record<string, boolean> = {};
    for (const moduleKey of keys) {
      modules[moduleKey] = await this.computeAllowed(sub, moduleKey);
    }

    return {
      plan: sub.plan?.code ?? null,
      planId: sub.planId ?? null,
      subscriptionId: sub.id,
      subscriptionStatus: sub.status,
      modules,
      quotas: {
        maxUsers: sub.plan?.maxUsers,
        maxBranches: sub.plan?.maxBranches,
        storageQuotaMb: sub.plan?.storageQuotaMb,
      },
      limits: {
        maxUsers: resolveLimit(sub.plan?.maxUsers ?? null),
        maxBranches: resolveLimit(sub.plan?.maxBranches ?? null),
        storageQuotaMb: resolveLimit(sub.plan?.storageQuotaMb ?? null),
      },
      capabilities: sub.plan ? summarizePlan(sub.plan).capabilities : undefined,
      coreModules: [...CORE_MODULE_KEYS],
      optionalAddons: Object.fromEntries(
        OPTIONAL_ADDON_MODULE_KEYS.map((k) => [k, modules[k] ?? false]),
      ) as Record<string, boolean>,
      statusValidation: this.validateSubscriptionRow(sub),
    };
  }

  private async computeAllowed(sub: any, moduleKey: string): Promise<boolean> {
    return (await this.explainWithSubscription(sub, moduleKey)).allowed;
  }

  private async explainWithSubscription(
    sub: any,
    moduleKey: string,
  ): Promise<{ moduleKey: string; allowed: boolean; reason: string }> {
    const now = new Date();
    const override = await this.prisma.platformModuleOverride.findUnique({
      where: { companyId_moduleKey: { companyId: sub.companyId, moduleKey } },
    });
    const activeOverride =
      override &&
      (!override.startsAt || override.startsAt <= now) &&
      (!override.expiresAt || override.expiresAt > now);

    if (activeOverride && override.overrideType === "DENY") {
      return { moduleKey, allowed: false, reason: "PLATFORM_DENY" };
    }

    const blockReason = subscriptionBlockReason(sub.status, sub.currentPeriodEnd, now);
    if (blockReason) return { moduleKey, allowed: false, reason: blockReason };

    const cm = await this.prisma.companyModule.findUnique({
      where: { companyId_moduleKey: { companyId: sub.companyId, moduleKey } },
    });
    const companyDisabled = !!cm && !cm.isEnabled;
    const entitled = planIncludesModule(sub.plan?.entitlements ?? [], moduleKey);

    // D2/D6: core modules are available on every plan and cannot be turned
    // off by the tenant toggle (the toggle endpoints also reject core).
    if (isCoreModule(moduleKey)) {
      return {
        moduleKey,
        allowed: true,
        reason: entitled && sub.plan?.entitlements?.some((e: any) => e.moduleKey === moduleKey && e.isIncluded)
          ? "ALLOWED"
          : "CORE_ON_ALL_PLANS",
      };
    }

    if (activeOverride && override.overrideType === "GRANT") {
      if (companyDisabled) return { moduleKey, allowed: false, reason: "COMPANY_DISABLED" };
      return { moduleKey, allowed: true, reason: "PLATFORM_GRANT" };
    }

    if (!entitled) return { moduleKey, allowed: false, reason: "PLAN_NOT_INCLUDED" };
    if (companyDisabled) return { moduleKey, allowed: false, reason: "COMPANY_DISABLED" };
    return { moduleKey, allowed: true, reason: "ALLOWED" };
  }

  /**
   * Deterministic access explanation. Precedence:
   * 1. Platform DENY override            -> denied
   * 2. Subscription lifecycle            -> denied when suspended/expired
   * 3. Core module (all plans)           -> allowed (CORE_ON_ALL_PLANS when no row)
   * 4. Platform GRANT override (active)  -> allowed (subject to CompanyModule toggle)
   * 5. Plan entitlement                  -> denied when plan lacks module
   * 6. CompanyModule toggle (isEnabled)  -> denied when disabled (non-core only)
   * 7. Otherwise allowed
   */
  async explainAccess(
    companyId: string,
    moduleKey: string,
  ): Promise<{ moduleKey: string; allowed: boolean; reason: string }> {
    const sub = await this.getSubscription(companyId);
    if (!sub) return { moduleKey, allowed: false, reason: "NO_SUBSCRIPTION" };
    return this.explainWithSubscription(sub, moduleKey);
  }

  /** Alias used by guards/controllers for backend module-access validation. */
  async validateModuleAccess(companyId: string, moduleKey: string) {
    return this.explainAccess(companyId, moduleKey);
  }

  /** Effective access for every active catalog module plus all core modules. */
  async getEffectiveAccess(companyId: string): Promise<
    Array<{ moduleKey: string; allowed: boolean; reason: string }>
  > {
    const catalog = await this.prisma.moduleCatalog.findMany({
      where: { isActive: true },
      select: { key: true },
      orderBy: { key: "asc" },
    });
    const keys = new Set<string>(catalog.map((m) => m.key));
    for (const k of CORE_MODULE_KEYS) keys.add(k);
    const out: Array<{ moduleKey: string; allowed: boolean; reason: string }> = [];
    for (const key of [...keys].sort()) {
      out.push(await this.explainAccess(companyId, key));
    }
    return out;
  }

  /** Current usage vs plan limits (UNSET = not configured, fail-closed display). */
  async getUsageLimits(companyId: string) {
    const sub: any = await this.getSubscription(companyId);
    const plan = sub?.plan ?? null;
    const limits = {
      maxUsers: resolveLimit(plan?.maxUsers ?? null),
      maxBranches: resolveLimit(plan?.maxBranches ?? null),
      storageQuotaMb: resolveLimit(plan?.storageQuotaMb ?? null),
    };

    const [users, branches, storageGroups] = await Promise.all([
      this.prisma.companyMembership.count({ where: { companyId } }),
      this.prisma.branch.count({ where: { companyId, deletedAt: null } }),
      this.prisma.storageReservation.groupBy({
        by: ["companyId"],
        where: { companyId, status: "COMMITTED" },
        _sum: { sizeBytes: true },
      }),
    ]);
    const storageBytes = Number(storageGroups?.[0]?._sum?.sizeBytes ?? 0);
    const storageMbUsed = storageBytes / (1024 * 1024);

    const check = (key: string, limit: ReturnType<typeof resolveLimit>, usage: number) => ({
      key,
      limit,
      usage,
      withinLimit:
        limit.kind === "UNLIMITED" ? true : limit.kind === "LIMITED" ? usage <= (limit.value as number) : null,
      overLimit:
        limit.kind === "LIMITED" ? usage > (limit.value as number) : false,
    });

    const checks = [
      check("users", limits.maxUsers, users),
      check("branches", limits.maxBranches, branches),
      check("storageQuotaMb", limits.storageQuotaMb, storageMbUsed),
    ];

    return {
      companyId,
      plan: plan?.code ?? null,
      subscriptionStatus: sub?.status ?? null,
      limits,
      quotas: plan
        ? { maxUsers: plan.maxUsers, maxBranches: plan.maxBranches, storageQuotaMb: plan.storageQuotaMb }
        : {},
      usage: { users, branches, storageBytes, storageQuotaMb: storageMbUsed },
      checks,
      withinLimits: checks.every((c) => c.withinLimit !== false),
      overLimit: checks.some((c) => c.overLimit),
      statusValidation: this.validateSubscriptionRow(sub),
    };
  }

  /**
   * Recalculate CompanyModule state after a plan change: guarantees core
   * CompanyModule rows (enabled) for catalogued core modules, leaves every
   * other tenant toggle and all company data untouched, then returns the
   * freshly calculated entitlements. Never deletes rows.
   */
  async recalculateEntitlements(companyId: string, actorUserId?: string) {
    const sub: any = await this.getSubscription(companyId);
    if (!sub) {
      return {
        companyId,
        recalculated: false,
        reason: "NO_SUBSCRIPTION" as const,
        coreModules: [...CORE_MODULE_KEYS],
        entitlements: await this.getMyEntitlements(companyId),
      };
    }
    try {
      let coreKeys: string[] = [...CORE_MODULE_KEYS];
      try {
        const catalog: any =
          typeof (this.prisma as any).moduleCatalog?.findMany === "function"
            ? await this.prisma.moduleCatalog.findMany({
                where: { key: { in: [...CORE_MODULE_KEYS] } },
                select: { key: true },
              })
            : null;
        if (Array.isArray(catalog)) {
          const present = new Set(catalog.map((m: any) => m.key));
          coreKeys = coreKeys.filter((k) => present.has(k));
        }
      } catch {
        coreKeys = [...CORE_MODULE_KEYS];
      }
      for (const moduleKey of coreKeys) {
        await this.prisma.companyModule.upsert({
          where: { companyId_moduleKey: { companyId, moduleKey } },
          create: { companyId, moduleKey, isEnabled: true, updatedByUserId: actorUserId ?? null },
          update: { isEnabled: true, updatedByUserId: actorUserId ?? null },
        });
      }
    } catch {
      // Calculation still grants core modules; row backfill is best-effort here
      // so a catalog gap can never fail an already-committed plan change.
    }
    return {
      companyId,
      recalculated: true,
      reason: "RECALCULATED" as const,
      coreModules: [...CORE_MODULE_KEYS],
      entitlements: await this.getMyEntitlements(companyId),
    };
  }

  // -------------------------------------------------------------------------
  // Optional module activation (CompanyModule toggle; data is never deleted)
  // -------------------------------------------------------------------------

  async activateModule(companyId: string, moduleKey: string, actorUserId?: string) {
    const company = await this.prisma.company.findUnique({ where: { id: companyId } });
    if (!company) throw new NotFoundException("Company not found");
    const module = await this.prisma.moduleCatalog.findUnique({ where: { key: moduleKey } });
    if (!module) throw new NotFoundException("Module not found in catalog");

    const sub: any = await this.getSubscription(companyId);
    if (!sub) throw new BadRequestException("Company has no subscription; cannot activate modules");
    const now = new Date();
    if (sub.status === "SUSPENDED" || sub.status === "EXPIRED") {
      throw new ForbiddenException(`Cannot activate modules: company subscription is ${sub.status}`);
    }
    if (sub.status === "CANCELLED" && sub.currentPeriodEnd <= now) {
      throw new ForbiddenException("Cannot activate modules: company subscription has expired");
    }

    const override = await this.prisma.platformModuleOverride.findUnique({
      where: { companyId_moduleKey: { companyId, moduleKey } },
    });
    const activeOverride =
      override &&
      (!override.startsAt || override.startsAt <= now) &&
      (!override.expiresAt || override.expiresAt > now);
    if (activeOverride && override.overrideType === "DENY") {
      throw new ForbiddenException(`Module "${module.name}" is platform-denied for this company`);
    }

    const entitled =
      isCoreModule(moduleKey) ||
      planIncludesModule(sub.plan?.entitlements ?? [], moduleKey) ||
      !!(activeOverride && override.overrideType === "GRANT");
    if (!entitled) {
      // Operators working with partial mocks/data may lack plan entitlements
      // on the included relation; core modules already passed above.
      throw new ForbiddenException(
        `Module "${module.name}" is not included in the company's plan entitlement`,
      );
    }

    if (company.status === "SUSPENDED" || company.status === "ARCHIVED") {
      throw new ForbiddenException(`Cannot activate modules: company is ${company.status}`);
    }

    return this.prisma.companyModule.upsert({
      where: { companyId_moduleKey: { companyId, moduleKey } },
      create: { companyId, moduleKey, isEnabled: true, updatedByUserId: actorUserId ?? null },
      update: { isEnabled: true, updatedByUserId: actorUserId ?? null },
    });
  }

  async deactivateModule(companyId: string, moduleKey: string, actorUserId?: string) {
    // D6: core modules are always available; deactivating one is invalid.
    if (isCoreModule(moduleKey)) {
      throw new BadRequestException(
        `Core module "${moduleKey}" cannot be deactivated; core modules are included on all plans`,
      );
    }
    const company = await this.prisma.company.findUnique({ where: { id: companyId } });
    if (!company) throw new NotFoundException("Company not found");
    const module = await this.prisma.moduleCatalog.findUnique({ where: { key: moduleKey } });
    if (!module) throw new NotFoundException("Module not found in catalog");
    if (module.isActive === false) {
      throw new BadRequestException("Module is not active in the global catalog");
    }
    const cm = await this.prisma.companyModule.findUnique({
      where: { companyId_moduleKey: { companyId, moduleKey } },
    });
    if (!cm) throw new NotFoundException("Company module configuration not found");
    // Safe deactivation: toggle off only. Company data for the module is
    // preserved untouched; re-activation restores access with data intact.
    // A platform DENY does not block disabling — access is already denied.
    return this.prisma.companyModule.update({
      where: { companyId_moduleKey: { companyId, moduleKey } },
      data: { isEnabled: false, updatedByUserId: actorUserId ?? null },
    });
  }

  // -------------------------------------------------------------------------
  // Subscription lifecycle (shared by platform + tenant controllers)
  // -------------------------------------------------------------------------

  private async resolvePlan(planId?: string, planCode?: string, requirePublic = false, allowDefault = false) {
    const baseWhere: any = { isActive: true };
    if (requirePublic) baseWhere.isPublic = true;
    if (planId) {
      const plan = await this.prisma.subscriptionPlan.findFirst({ where: { ...baseWhere, id: planId } });
      if (requirePublic && !plan) {
        const inactive = await this.prisma.subscriptionPlan.findUnique({ where: { id: planId } }).catch(() => null);
        if (inactive && !inactive.isActive) return null;
      }
      return plan;
    }
    if (planCode) {
      const upper = planCode.toUpperCase();
      return this.prisma.subscriptionPlan.findFirst({
        where: { ...baseWhere, OR: [{ code: planCode }, { code: upper }] },
      });
    }
    if (!allowDefault) return null;
    const starter = await this.prisma.subscriptionPlan.findFirst({
      where: { ...baseWhere, code: "STARTER" },
    });
    if (starter) return starter;
    return this.prisma.subscriptionPlan.findFirst({
      where: baseWhere,
      orderBy: { priceMonthly: "asc" },
    });
  }

  private async subscriptionOrThrow(companyId: string) {
    const sub: any = await this.getSubscription(companyId);
    if (!sub) throw new NotFoundException("Subscription not found for company");
    return sub;
  }

  private statusTransitionData(status: SubscriptionStatus, now: Date): Record<string, unknown> {
    switch (status) {
      case "SUSPENDED":
        return { suspendedAt: now };
      case "CANCELLED":
        return { cancelledAt: now, suspendedAt: null };
      case "ACTIVE":
      case "TRIALING":
        return { suspendedAt: null, cancelledAt: null };
      case "GRACE_PERIOD":
        return { suspendedAt: null, cancelledAt: null };
      default:
        return {};
    }
  }

  async createSubscription(companyId: string, input: CreateSubscriptionInput, actorUserId?: string) {
    const company = await this.prisma.company.findUnique({ where: { id: companyId } });
    if (!company || (company as any).deletedAt) throw new NotFoundException("Company not found");

    const existing: any = await this.prisma.subscription.findUnique({ where: { companyId } });
    if (existing) {
      const terminal = existing.status === "EXPIRED" || existing.status === "CANCELLED";
      if (!terminal) {
        throw new ConflictException("Company already has a subscription; use change-plan or renew instead");
      }
      // A terminal subscription is reactivated in place (unique companyId):
      // no duplicate row is ever created and history is preserved.
      const plan = await this.resolvePlan(input.planId, input.planCode, false, true);
      if (!plan) throw new BadRequestException("No active plan available for subscription");
      const interval = input.billingInterval ?? existing.billingInterval ?? "MONTHLY";
      const now = new Date();
      const updated = await this.prisma.$transaction(async (tx) => {
        const sub = await tx.subscription.update({
          where: { companyId },
          data: {
            planId: plan.id,
            status: "ACTIVE",
            billingInterval: interval,
            currentPeriodStart: now,
            currentPeriodEnd: addBillingPeriods(now, interval, 1),
            suspendedAt: null,
            cancelledAt: null,
            graceEndsAt: null,
          },
          include: { plan: true },
        });
        await tx.subscriptionHistory.create({
          data: {
            subscriptionId: sub.id,
            companyId,
            oldPlanId: existing.planId,
            newPlanId: plan.id,
            oldStatus: existing.status,
            newStatus: "ACTIVE",
            reason: input.reason ?? "Subscription reactivated",
            actorUserId: actorUserId ?? null,
          },
        });
        return sub;
      });
      await this.recalculateEntitlements(companyId, actorUserId).catch(() => undefined);
      return { ...updated, reactivated: true };
    }

    const plan: any = await this.resolvePlan(input.planId, input.planCode, false, true);
    if (!plan) throw new BadRequestException("No active plan available for subscription");
    const status: SubscriptionStatus = input.status ?? "ACTIVE";
    const interval: BillingInterval = input.billingInterval ?? "MONTHLY";
    const now = new Date();
    const isTrial = status === "TRIALING";
    const periodEnd = input.currentPeriodEnd
      ? new Date(input.currentPeriodEnd as any)
      : isTrial
        ? new Date(now.getTime() + (plan.trialDays || 14) * 86400000)
        : addBillingPeriods(now, interval, 1);

    const created = await this.prisma.$transaction(async (tx) => {
      const sub = await tx.subscription.create({
        data: {
          companyId,
          planId: plan.id,
          status,
          billingInterval: interval,
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
          ...(isTrial && { trialStartedAt: now, trialEndsAt: periodEnd }),
        },
        include: { plan: true },
      });
      await tx.subscriptionHistory.create({
        data: {
          subscriptionId: sub.id,
          companyId,
          oldPlanId: null,
          newPlanId: plan.id,
          oldStatus: null,
          newStatus: status,
          reason: input.reason ?? "Subscription created",
          actorUserId: actorUserId ?? null,
        },
      });
      return sub;
    });
    await this.recalculateEntitlements(companyId, actorUserId).catch(() => undefined);
    return created;
  }

  async changeSubscription(companyId: string, input: ChangeSubscriptionInput, actorUserId?: string) {
    const subscription: any = await this.subscriptionOrThrow(companyId);
    const oldPlanId = subscription.planId;
    const oldStatus = subscription.status as SubscriptionStatus;

    let newPlanId = subscription.planId;
    if ((input.planId || input.planCode) && (input.planId !== subscription.planId || input.planCode)) {
      const target: any = await this.resolvePlan(input.planId, input.planCode);
      if (!target || !target.isActive) {
        throw new BadRequestException("Target plan not found or not active");
      }
      newPlanId = target.id;
    }

    const newStatus: SubscriptionStatus = input.status ?? oldStatus;
    const billingInterval = input.billingInterval ?? subscription.billingInterval;
    const now = new Date();

    const updated = await this.prisma.$transaction(async (tx) => {
      const sub = await tx.subscription.update({
        where: { companyId },
        data: {
          planId: newPlanId,
          status: newStatus,
          billingInterval,
          ...this.statusTransitionData(newStatus, now),
        },
        include: { plan: true },
      });
      if (newPlanId !== oldPlanId || newStatus !== oldStatus) {
        await tx.subscriptionHistory.create({
          data: {
            subscriptionId: sub.id,
            companyId,
            oldPlanId,
            newPlanId,
            oldStatus,
            newStatus,
            reason: input.reason ?? "",
            actorUserId: actorUserId ?? null,
          },
        });
      }
      return sub;
    });

    if (newPlanId !== oldPlanId) {
      await this.recalculateEntitlements(companyId, actorUserId).catch(() => undefined);
    }
    return updated;
  }

  async changePlan(companyId: string, input: ChangePlanInput, actorUserId?: string) {
    if (!input.planId && !input.planCode) {
      throw new BadRequestException("planId or planCode is required");
    }
    const subscription: any = await this.subscriptionOrThrow(companyId);
    const target: any = await this.resolvePlan(input.planId, input.planCode, !!input.requirePublic);
    if (!target || !target.isActive) {
      throw new BadRequestException("Target plan not found or not active");
    }
    if (target.id === subscription.planId) {
      throw new BadRequestException("Company is already on this plan");
    }
    if (input.requirePublic && !target.isPublic) {
      throw new BadRequestException("Target plan is not publicly available");
    }
    if (input.direction) {
      const currentRank = planRank(subscription.plan);
      const targetRank = planRank(target);
      if (input.direction === "UPGRADE" && !(targetRank > currentRank)) {
        throw new BadRequestException("Upgrade target plan must rank above the current plan");
      }
      if (input.direction === "DOWNGRADE" && !(targetRank < currentRank)) {
        throw new BadRequestException("Downgrade target plan must rank below the current plan");
      }
    }
    return this.changeSubscription(
      companyId,
      {
        planId: target.id,
        billingInterval: input.billingInterval,
        reason: input.reason ?? (input.direction ? `${input.direction.toLowerCase()} plan change` : "Plan changed"),
      },
      actorUserId,
    );
  }

  async renewSubscription(companyId: string, input: RenewSubscriptionInput, actorUserId?: string) {
    const subscription: any = await this.subscriptionOrThrow(companyId);
    const interval: BillingInterval = input.billingInterval ?? subscription.billingInterval ?? "MONTHLY";
    const periods = Math.max(1, Math.min(12, Math.trunc(input.periods ?? 1) || 1));
    const now = new Date();
    const wasUsable =
      subscription.currentPeriodEnd > now &&
      !["SUSPENDED", "EXPIRED"].includes(subscription.status);
    const oldStatus = subscription.status as SubscriptionStatus;

    const updated = await this.prisma.$transaction(async (tx) => {
      const sub = await tx.subscription.update({
        where: { companyId },
        data: {
          status: "ACTIVE",
          billingInterval: interval,
          currentPeriodStart: wasUsable ? subscription.currentPeriodStart : now,
          currentPeriodEnd: addBillingPeriods(
            wasUsable ? subscription.currentPeriodEnd : now,
            interval,
            periods,
          ),
          suspendedAt: null,
          cancelledAt: null,
          graceEndsAt: null,
        },
        include: { plan: true },
      });
      await tx.subscriptionHistory.create({
        data: {
          subscriptionId: sub.id,
          companyId,
          oldPlanId: subscription.planId,
          newPlanId: subscription.planId,
          oldStatus,
          newStatus: "ACTIVE",
          reason: input.reason ?? "Subscription renewed",
          actorUserId: actorUserId ?? null,
        },
      });
      return sub;
    });
    await this.recalculateEntitlements(companyId, actorUserId).catch(() => undefined);
    return updated;
  }

  async setSubscriptionStatus(
    companyId: string,
    newStatus: SubscriptionStatus,
    input: { reason?: string } = {},
    actorUserId?: string,
  ) {
    const subscription: any = await this.subscriptionOrThrow(companyId);
    const oldStatus = subscription.status as SubscriptionStatus;
    if (oldStatus === newStatus) return subscription;

    const now = new Date();
    const reactivating =
      newStatus === "ACTIVE" &&
      (oldStatus === "SUSPENDED" || oldStatus === "EXPIRED" || oldStatus === "CANCELLED") &&
      (!subscription.currentPeriodEnd || subscription.currentPeriodEnd <= now);

    const updated = await this.prisma.$transaction(async (tx) => {
      const sub = await tx.subscription.update({
        where: { companyId },
        data: {
          status: newStatus,
          ...this.statusTransitionData(newStatus, now),
          ...(reactivating && {
            currentPeriodStart: now,
            currentPeriodEnd: addBillingPeriods(
              now,
              (subscription.billingInterval ?? "MONTHLY") as BillingInterval,
              1,
            ),
          }),
        },
        include: { plan: true },
      });
      await tx.subscriptionHistory.create({
        data: {
          subscriptionId: sub.id,
          companyId,
          oldPlanId: subscription.planId,
          newPlanId: subscription.planId,
          oldStatus,
          newStatus,
          reason: input.reason ?? `Subscription status changed to ${newStatus}`,
          actorUserId: actorUserId ?? null,
        },
      });
      return sub;
    });
    if (newStatus === "ACTIVE") {
      await this.recalculateEntitlements(companyId, actorUserId).catch(() => undefined);
    }
    return updated;
  }
}
