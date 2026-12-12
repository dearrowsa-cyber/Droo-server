import { ProvisioningService } from "./provisioning.service.js";

/**
 * Provisioning must be consistent, transactional (caller tx) and idempotent:
 * no duplicate subscriptions, no duplicate CompanyModule rows, and never
 * auto-grant optional add-ons.
 */
describe("ProvisioningService", () => {
  function makeTx(overrides: any = {}) {
    return {
      subscriptionPlan: {
        findFirst: jest.fn().mockResolvedValue({ id: "plan-starter", code: "STARTER", trialDays: 14 }),
      },
      subscription: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: "sub-1" }),
      },
      planEntitlement: {
        findMany: jest.fn().mockResolvedValue([{ moduleKey: "crm" }, { moduleKey: "tasks" }]),
        upsert: jest.fn(),
      },
      companyModule: { upsert: jest.fn().mockResolvedValue({}) },
      ...overrides,
    } as any;
  }

  it("returns NO_ACTIVE_PLAN and creates nothing when no plan exists", async () => {
    const tx = makeTx({
      subscriptionPlan: { findFirst: jest.fn().mockResolvedValue(null) },
    });
    const svc = new ProvisioningService();
    const res = await svc.provisionCompany(tx, "c1");
    expect(res.provisioned).toBe(false);
    expect(res.reason).toBe("NO_ACTIVE_PLAN");
    expect(tx.subscription.create).not.toHaveBeenCalled();
  });

  it("is idempotent: existing subscription -> ALREADY_PROVISIONED, no create", async () => {
    const tx = makeTx({
      subscription: { findUnique: jest.fn().mockResolvedValue({ id: "sub-existing" }), create: jest.fn() },
    });
    const svc = new ProvisioningService();
    const res = await svc.provisionCompany(tx, "c1");
    expect(res.reason).toBe("ALREADY_PROVISIONED");
    expect(tx.subscription.create).not.toHaveBeenCalled();
    expect(tx.companyModule.upsert).not.toHaveBeenCalled();
  });

  it("creates one subscription + CompanyModule per core module (union with plan entitlements, no add-ons)", async () => {
    const tx = makeTx();
    const svc = new ProvisioningService();
    const res = await svc.provisionCompany(tx, "c1");
    expect(res.provisioned).toBe(true);
    expect(tx.subscription.create).toHaveBeenCalledTimes(1);
    expect(tx.companyModule.upsert).toHaveBeenCalledTimes(5);
    expect(res.modules).toEqual(["crm", "tasks", "hr_core", "finance", "projects"]);
    // add-ons are never auto-granted
    const granted = tx.companyModule.upsert.mock.calls.map((c: any[]) => c[0].create.moduleKey);
    expect(granted).not.toContain("real_estate");
    expect(granted).not.toContain("agency");
  });

  it("ensureCoreEntitlements upserts every core module", async () => {
    const tx = makeTx();
    const svc = new ProvisioningService();
    const keys = await svc.ensureCoreEntitlements(tx, "plan-1");
    expect(keys).toEqual(["crm", "tasks", "hr_core", "finance", "projects"]);
    expect(tx.planEntitlement.upsert).toHaveBeenCalledTimes(5);
  });
});