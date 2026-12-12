import { EntitlementService } from "./entitlement.service.js";

/** Deterministic precedence + reasons for explainAccess. */
describe("EntitlementService.explainAccess", () => {
  function makePrisma(sub: any, override: any = null, companyModule: any = null) {
    return {
      subscription: { findUnique: jest.fn().mockResolvedValue(sub) },
      platformModuleOverride: { findUnique: jest.fn().mockResolvedValue(override) },
      companyModule: { findUnique: jest.fn().mockResolvedValue(companyModule) },
      moduleCatalog: { findMany: jest.fn().mockResolvedValue([]) },
    } as any;
  }

  const activeSub = (entitled: boolean) => ({
    status: "ACTIVE",
    currentPeriodEnd: new Date(Date.now() + 86400000),
    plan: { entitlements: entitled ? [{ moduleKey: "real_estate", isIncluded: true }] : [] },
  });

  it("NO_SUBSCRIPTION when company has no subscription", async () => {
    const svc = new EntitlementService(makePrisma(null));
    expect(await svc.explainAccess("c1", "crm")).toEqual({
      moduleKey: "crm",
      allowed: false,
      reason: "NO_SUBSCRIPTION",
    });
  });

  it("PLATFORM_DENY takes precedence over plan entitlement", async () => {
    const svc = new EntitlementService(
      makePrisma(activeSub(true), { overrideType: "DENY", startsAt: null, expiresAt: null }),
    );
    expect((await svc.explainAccess("c1", "real_estate")).reason).toBe("PLATFORM_DENY");
  });

  it("PLAN_NOT_INCLUDED when plan lacks the module (fail closed)", async () => {
    const svc = new EntitlementService(makePrisma(activeSub(false)));
    const r = await svc.explainAccess("c1", "real_estate");
    expect(r.allowed).toBe(false);
    expect(r.reason).toBe("PLAN_NOT_INCLUDED");
  });

  it("COMPANY_DISABLED when tenant toggle is off", async () => {
    const svc = new EntitlementService(makePrisma(activeSub(true), null, { isEnabled: false }));
    expect((await svc.explainAccess("c1", "real_estate")).reason).toBe("COMPANY_DISABLED");
  });

  it("ALLOWED when plan entitled and enabled", async () => {
    const svc = new EntitlementService(makePrisma(activeSub(true)));
    expect(await svc.explainAccess("c1", "real_estate")).toEqual({
      moduleKey: "real_estate",
      allowed: true,
      reason: "ALLOWED",
    });
  });

  it("PLATFORM_GRANT allows a module the plan lacks (subject to toggle)", async () => {
    const svc = new EntitlementService(
      makePrisma(activeSub(false), { overrideType: "GRANT", startsAt: null, expiresAt: null }),
    );
    expect(await svc.explainAccess("c1", "agency")).toEqual({
      moduleKey: "agency",
      allowed: true,
      reason: "PLATFORM_GRANT",
    });
  });

  it("CORE_ON_ALL_PLANS: every core module is allowed even with no PlanEntitlement row", async () => {
    const svc = new EntitlementService(makePrisma(activeSub(false)));
    for (const key of ["crm", "tasks", "hr_core", "finance", "projects"]) {
      const r = await svc.explainAccess("c1", key);
      expect(r.allowed).toBe(true);
      expect(r.reason).toBe("CORE_ON_ALL_PLANS");
    }
  });

  it("core modules ignore the tenant toggle (cannot be deactivated)", async () => {
    const svc = new EntitlementService(makePrisma(activeSub(true), null, { isEnabled: false }));
    expect((await svc.explainAccess("c1", "crm")).allowed).toBe(true);
  });

  it("suspended/expired subscriptions block even core modules", async () => {
    const suspended = { ...activeSub(true), status: "SUSPENDED" };
    const svc = new EntitlementService(makePrisma(suspended));
    expect(await svc.explainAccess("c1", "crm")).toEqual({
      moduleKey: "crm",
      allowed: false,
      reason: "SUBSCRIPTION_SUSPENDED",
    });
    const expired = { ...activeSub(true), status: "EXPIRED" };
    const svc2 = new EntitlementService(makePrisma(expired));
    expect((await svc2.explainAccess("c1", "crm")).reason).toBe("SUBSCRIPTION_EXPIRED");
  });

  it("cancelled subscription keeps access until period end, then blocks", async () => {
    const cancelledPast = {
      ...activeSub(true),
      status: "CANCELLED",
      currentPeriodEnd: new Date(Date.now() - 1000),
    };
    const svc = new EntitlementService(makePrisma(cancelledPast));
    expect((await svc.explainAccess("c1", "crm")).allowed).toBe(false);
  });
});