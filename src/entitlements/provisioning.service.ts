import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { CORE_MODULE_KEYS } from "./entitlement-keys.js";

export interface ProvisionResult {
  provisioned: boolean;
  reason:
    | "PROVISIONED"
    | "ALREADY_PROVISIONED"
    | "NO_ACTIVE_PLAN"
    | "NO_PLAN_ENTITLEMENTS";
  planCode?: string;
  subscriptionId?: string;
  modules?: string[];
}

/**
 * Reusable, idempotent company provisioning.
 *
 * Guarantees every new company gets a consistent subscription + CompanyModule
 * state derived from its plan entitlements. Safe to call inside an existing
 * transaction (uses the caller's tx). Never grants optional add-ons unless the
 * plan itself includes them.
 */
@Injectable()
export class ProvisioningService {
  /** Resolve the plan to use: explicit code, else STARTER, else first active. */
  async resolvePlan(
    tx: Prisma.TransactionClient,
    planCode?: string,
  ): Promise<{ id: string; code: string; trialDays: number } | null> {
    const select = { id: true, code: true, trialDays: true } as const;
    if (planCode) {
      return tx.subscriptionPlan.findFirst({
        where: { code: planCode, isActive: true },
        select,
      });
    }
    const starter = await tx.subscriptionPlan.findFirst({
      where: { code: "STARTER", isActive: true },
      select,
    });
    if (starter) return starter;
    return tx.subscriptionPlan.findFirst({ where: { isActive: true }, select });
  }

  async provisionCompany(
    tx: Prisma.TransactionClient,
    companyId: string,
    planCode?: string,
  ): Promise<ProvisionResult> {
    const plan = await this.resolvePlan(tx, planCode);
    if (!plan) return { provisioned: false, reason: "NO_ACTIVE_PLAN" };

    const existing = await tx.subscription.findUnique({
      where: { companyId },
      select: { id: true },
    });
    if (existing) {
      return { provisioned: false, reason: "ALREADY_PROVISIONED", subscriptionId: existing.id };
    }

    const now = new Date();
    const trialEnd = new Date(now.getTime() + plan.trialDays * 86400000);
    const sub = await tx.subscription.create({
      data: {
        companyId,
        planId: plan.id,
        status: "TRIALING",
        currentPeriodStart: now,
        currentPeriodEnd: trialEnd,
        trialStartedAt: now,
        trialEndsAt: trialEnd,
      },
      select: { id: true },
    });

    const ents = await tx.planEntitlement.findMany({
      where: { planId: plan.id, isIncluded: true },
      select: { moduleKey: true },
    });

    // D2: core modules are provisioned on every plan, even when stored
    // PlanEntitlement rows are incomplete (calculation also enforces this).
    const moduleKeys: string[] = [...CORE_MODULE_KEYS];
    for (const e of ents) {
      if (!moduleKeys.includes(e.moduleKey)) moduleKeys.push(e.moduleKey);
    }
    // Only upsert CompanyModules for catalogued keys when a catalog is
    // reachable (FK safety); with no catalog handle (unit mocks) use all keys.
    let keysToProvision = moduleKeys;
    try {
      const catalog: any =
        typeof (tx as any).moduleCatalog?.findMany === "function"
          ? await (tx as any).moduleCatalog.findMany({
              where: { key: { in: moduleKeys } },
              select: { key: true },
            })
          : null;
      if (Array.isArray(catalog)) {
        const present = new Set(catalog.map((m: any) => m.key));
        keysToProvision = moduleKeys.filter((k) => present.has(k));
      }
    } catch {
      keysToProvision = moduleKeys;
    }

    for (const moduleKey of keysToProvision) {
      await tx.companyModule.upsert({
        where: { companyId_moduleKey: { companyId, moduleKey } },
        create: { companyId, moduleKey, isEnabled: true },
        update: { isEnabled: true },
      });
    }

    return {
      provisioned: true,
      reason: ents.length > 0 || keysToProvision.length > 0 ? "PROVISIONED" : "NO_PLAN_ENTITLEMENTS",
      planCode: plan.code,
      subscriptionId: sub.id,
      modules: keysToProvision,
    };
  }

  /**
   * Ensure all CORE module entitlements exist (isIncluded=true) on a plan.
   * Idempotent. Does not remove other entitlements (e.g. add-ons).
   */
  async ensureCoreEntitlements(tx: Prisma.TransactionClient, planId: string): Promise<string[]> {
    for (const moduleKey of CORE_MODULE_KEYS) {
      await tx.planEntitlement.upsert({
        where: { planId_moduleKey: { planId, moduleKey } },
        create: { planId, moduleKey, isIncluded: true },
        update: { isIncluded: true },
      });
    }
    return [...CORE_MODULE_KEYS];
  }
}