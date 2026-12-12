/**
 * Central module-key taxonomy and usage-limit semantics.
 *
 * These keys are the ACTUAL catalog keys used by @RequireModule / PlanEntitlement.
 * Product display names may differ; do not equate them with keys.
 *
 * Approved product decisions (2026-12-06):
 * - Core modules are available on ALL plans (STARTER/PRO/ENTERPRISE).
 * - Real Estate + Agency are optional per-company add-ons.
 * - Chat/Meetings/Notifications are shared capabilities.
 * - Facilities/Automation/Custom Modules remain unclassified (no guards yet).
 */

export const REAL_ESTATE_MODULE_KEY = "real_estate";
export const AGENCY_MODULE_KEY = "agency";

/** Core company-management modules — required on every plan. */
export const CORE_MODULE_KEYS = [
  "crm",
  "tasks",
  "hr_core", // HR/People + Attendance (attendance shares hr_core; no separate key)
  "finance",
  "projects",
] as const;

/** Optional, independently-enabled per-company add-ons. */
export const OPTIONAL_ADDON_MODULE_KEYS = [REAL_ESTATE_MODULE_KEY, AGENCY_MODULE_KEY] as const;

/** Shared capabilities — not paid add-ons. */
export const SHARED_MODULE_KEYS = ["chat", "meetings", "notifications"] as const;

/** Unclassified — preserve current behavior; do NOT add @RequireModule yet. */
export const UNCLASSIFIED_MODULE_KEYS = ["facilities", "automation", "custom_modules"] as const;

export type LimitKind = "UNSET" | "UNLIMITED" | "LIMITED";

export interface ResolvedLimit {
  kind: LimitKind;
  /** Numeric value when kind === "LIMITED"; otherwise null. */
  value: number | null;
}

/**
 * Explicit usage-limit semantics (never treat missing data as unlimited):
 * - null / undefined  -> UNSET  (not configured; callers must fail closed)
 * - 0                 -> UNLIMITED (explicit)
 * - > 0               -> LIMITED (numeric)
 * - < 0 (invalid)     -> UNSET
 */
export function resolveLimit(value: number | null | undefined): ResolvedLimit {
  if (value === null || value === undefined) return { kind: "UNSET", value: null };
  if (value === 0) return { kind: "UNLIMITED", value: null };
  if (value > 0) return { kind: "LIMITED", value };
  return { kind: "UNSET", value: null };
}

export function isCoreModule(key: string): boolean {
  return (CORE_MODULE_KEYS as readonly string[]).includes(key);
}

export function isOptionalAddon(key: string): boolean {
  return (OPTIONAL_ADDON_MODULE_KEYS as readonly string[]).includes(key);
}

export function isSharedModule(key: string): boolean {
  return (SHARED_MODULE_KEYS as readonly string[]).includes(key);
}

export function isUnclassifiedModule(key: string): boolean {
  return (UNCLASSIFIED_MODULE_KEYS as readonly string[]).includes(key);
}

/** Standard plan codes; every one of these MUST include all core modules. */
export const STANDARD_PLAN_CODES = ["STARTER", "PRO", "ENTERPRISE"] as const;
export type StandardPlanCode = (typeof STANDARD_PLAN_CODES)[number];

export function isStandardPlanCode(code: string | null | undefined): boolean {
  return !!code && (STANDARD_PLAN_CODES as readonly string[]).includes(code.toUpperCase());
}

/**
 * D2 core rule, enforced in calculation (not only in stored data):
 * a module is plan-entitled when it is a core module — on EVERY plan —
 * or when an included PlanEntitlement row names it.
 */
export function planIncludesModule(
  entitlements: readonly { moduleKey: string; isIncluded: boolean }[] | null | undefined,
  moduleKey: string,
): boolean {
  if (isCoreModule(moduleKey)) return true;
  return !!entitlements?.some((e) => e.moduleKey === moduleKey && e.isIncluded);
}

/** Union of core modules with the included entitlement keys (deduped, core first). */
export function effectivePlanModuleKeys(
  entitlements: readonly { moduleKey: string; isIncluded: boolean }[] | null | undefined,
): string[] {
  const out: string[] = [...CORE_MODULE_KEYS];
  for (const e of entitlements ?? []) {
    if (e.isIncluded && !out.includes(e.moduleKey)) out.push(e.moduleKey);
  }
  return out;
}

export interface PlanCapabilitySummary {
  coreModules: string[];
  includedModules: string[];
  optionalAddonsIncluded: string[];
  sharedModulesIncluded: string[];
  unclassifiedModulesIncluded: string[];
}

/** Limits + capabilities view of a plan, with core modules guaranteed present. */
export function summarizePlan(
  plan: {
    maxUsers?: number | null;
    maxBranches?: number | null;
    storageQuotaMb?: number | null;
    trialDays?: number | null;
    entitlements?: readonly { moduleKey: string; isIncluded: boolean }[] | null;
  },
): {
  limits: {
    maxUsers: ResolvedLimit;
    maxBranches: ResolvedLimit;
    storageQuotaMb: ResolvedLimit;
    storageQuotaBytes: ResolvedLimit;
    trialDays: ResolvedLimit;
  };
  capabilities: PlanCapabilitySummary;
} {
  const included = effectivePlanModuleKeys(plan.entitlements);
  const storageMb = resolveLimit(plan.storageQuotaMb ?? null);
  return {
    limits: {
      maxUsers: resolveLimit(plan.maxUsers ?? null),
      maxBranches: resolveLimit(plan.maxBranches ?? null),
      storageQuotaMb: storageMb,
      storageQuotaBytes:
        storageMb.kind === "LIMITED" && storageMb.value !== null
          ? { kind: "LIMITED", value: storageMb.value * 1024 * 1024 }
          : storageMb,
      trialDays: resolveLimit(plan.trialDays ?? null),
    },
    capabilities: {
      coreModules: [...CORE_MODULE_KEYS],
      includedModules: included,
      optionalAddonsIncluded: included.filter((k) => isOptionalAddon(k)),
      sharedModulesIncluded: included.filter((k) => isSharedModule(k)),
      unclassifiedModulesIncluded: included.filter((k) => isUnclassifiedModule(k)),
    },
  };
}

/**
 * Subscription lifecycle gate shared by every entitlement calculation.
 * Returns the deterministic block reason, or null when modules are usable.
 * SUSPENDED/EXPIRED always block; CANCELLED blocks once the paid period ends
 * (access continues until currentPeriodEnd, preserving historical rights).
 */
export function subscriptionBlockReason(
  status: string | null | undefined,
  currentPeriodEnd: Date | null | undefined,
  now: Date = new Date(),
): string | null {
  if (!status) return "NO_SUBSCRIPTION";
  if (status === "SUSPENDED" || status === "EXPIRED") return `SUBSCRIPTION_${status}`;
  if (status === "CANCELLED" && currentPeriodEnd && currentPeriodEnd <= now) {
    return "SUBSCRIPTION_EXPIRED";
  }
  return null;
}

export function isSubscriptionUsable(
  status: string | null | undefined,
  currentPeriodEnd: Date | null | undefined,
  now: Date = new Date(),
): boolean {
  return subscriptionBlockReason(status, currentPeriodEnd, now) === null;
}