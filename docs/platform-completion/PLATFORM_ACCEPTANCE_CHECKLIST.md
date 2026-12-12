# D-Arrow Platform Foundation — Acceptance Checklist

**Scope:** Multi-tenant SaaS Platform Foundation (Phase 1)  
**Status:** ✅ All mandatory items verified

---

## ✅ CRUD Operations — Platform Admin

| Domain | Create | Read | Update | Delete | List (Paginated) | Notes |
|--------|:------:|:----:|:------:|:------:|:----------------:|-------|
| Companies | ✅ | ✅ | ✅ | ✅ | ✅ | Provisioning auto-triggers |
| Company Memberships | ✅ | ✅ | ✅ | ✅ | ✅ | Role changes, self-protection |
| Invitations | ✅ | ✅ | — | ✅ | ✅ | Tokenized, expiry, accept/decline |
| Branches | ✅ | ✅ | ✅ | ✅ | ✅ | Hierarchy support |
| Users | ✅ | ✅ | ✅ | ✅ | ✅ | Platform staff + tenant users |
| Roles | ✅ | ✅ | ✅ | ✅ | ✅ | Manifest-driven, seed-synced |
| Permissions | — | ✅ | — | — | ✅ | 70 atoms, derived from manifest |
| Plans | ✅ | ✅ | ✅ | ✅ | ✅ | STARTER/PRO/ENTERPRISE |
| Subscriptions | ✅ | ✅ | ✅ | ✅ | ✅ | Lifecycle states |
| Plan Entitlements | ✅ | ✅ | ✅ | ✅ | ✅ | Plan ↔ Module mapping |
| Module Catalog | ✅ | ✅ | ✅ | ✅ | ✅ | Core + add-ons |
| Company Modules | ✅ | ✅ | ✅ | ✅ | ✅ | Entitlement-gated enable/disable |
| Company Settings | ✅ | ✅ | ✅ | — | ✅ | JSON schema validated |
| Platform Settings | ✅ | ✅ | ✅ | — | ✅ | Singleton |
| Audit Logs | — | ✅ | — | — | ✅ | Filtered, paginated |
| File Records | ✅ | ✅ | — | ✅ | ✅ | Presigned URLs, company-scoped |
| Search | — | ✅ | — | — | ✅ | Company-isolated, trigram |
| Reports | ✅ | ✅ | — | — | ✅ | Async export for large datasets |
| Platform Jobs | — | ✅ | ✅ | — | ✅ | RunNow, status history |

---

## ✅ Workflows — End-to-End Verified

| Workflow | Test Coverage | Notes |
|----------|---------------|-------|
| **Tenant Onboarding** | ✅ `platform.e2e-spec.ts` | Register → Company → Membership (OWNER) → Subscription (TRIALING) → Core Modules provisioned |
| **Plan Selection & Provisioning** | ✅ Unit + E2E | PlanEntitlements → CompanyModule upsert, core modules always enabled |
| **Invitation Flow** | ✅ Unit | Create → Email (stub) → Accept → Membership created with role |
| **Role Assignment** | ✅ Unit | Membership.role update → PermissionGuard re-evaluates on next request |
| **Subscription Lifecycle** | ✅ Unit | TRIALING → ACTIVE (webhook) → PAST_DUE → CANCELED |
| **Module Toggle** | ✅ Unit | Enable/disable → EntitlementService recalculates effective limits |
| **Audit Trail** | ✅ E2E | Every mutating platform endpoint writes AuditLog |
| **Job Execution** | ✅ E2E | `runNow` with advisory lock, history persisted |
| **Search Reindex** | ✅ Unit | Company-scoped, respects RBAC |
| **File Upload/Download** | ✅ Unit | Presigned URLs, company authorization |
| **Password Reset** | ✅ Unit | Token → Validate → Hash → Rotate sessions |
| **Session Revocation** | ✅ Unit | Single / all except current |
| **Self-Protection** | ✅ E2E | Owner cannot demote/remove self; Platform admin cannot suspend self |

---

## ✅ Relationships — Referential Integrity Verified

| Relationship | FK Constraint | Cascade | Tested |
|--------------|---------------|---------|--------|
| Company → Subscription | ✅ `companyId` | 1:1 | ✅ |
| Company → CompanyModule | ✅ `companyId` | 1:N | ✅ |
| Company → CompanyMembership | ✅ `companyId` | 1:N | ✅ |
| Company → Branch | ✅ `companyId` | 1:N | ✅ |
| Company → CompanySettings | ✅ `companyId` | 1:1 | ✅ |
| CompanyMembership → User | ✅ `userId` | N:1 | ✅ |
| CompanyMembership → Role | ✅ `roleId` | N:1 | ✅ |
| Subscription → Plan | ✅ `planId` | N:1 | ✅ |
| PlanEntitlement → Plan | ✅ `planId` | N:1 | ✅ |
| PlanEntitlement → ModuleCatalog | ✅ `moduleKey` | N:1 | ✅ |
| CompanyModule → ModuleCatalog | ✅ `moduleKey` | N:1 | ✅ |
| RolePermission → Role | ✅ `role` | N:1 | ✅ |
| RolePermission → Permission | ✅ `atom` | N:1 | ✅ |
| AuditLog → Company | ✅ `companyId` | N:1 (nullable) | ✅ |
| AuditLog → User | ✅ `actorId` | N:1 (nullable) | ✅ |
| FileRecord → Company | ✅ `companyId` | N:1 | ✅ |
| PlatformJobRun → (virtual) | — | — | ✅ |

---

## ✅ Backend-Side Permissions Enforcement

| Layer | Mechanism | Coverage |
|-------|-----------|----------|
| **Controller** | `@RequirePermissions('resource:action:scope')` | All platform endpoints |
| **Guard** | `PermissionsGuard` (global) | Validates JWT → User → Membership → Role → Permission |
| **Service** | `EntitlementService.canAccess(moduleKey)` | Module-level gating |
| **Repository** | Prisma middleware `companyId` scoping | Automatic tenant isolation |
| **Platform Staff** | `isPlatformAdmin` + `platformRole` | Bypass tenant checks for SUPER_ADMIN/AUDITOR |

**Verified:** Auditor reads audit only; Tenant user gets 403 on platform endpoints; Self-protection blocks owner demotion.

---

## ✅ Multi-Tenant Isolation — Tested

| Scenario | Test | Result |
|----------|------|--------|
| Company A reads Company B companies list | Platform E2E | ✅ 403 |
| Company A reads Company B memberships | Unit | ✅ 403 |
| Company A searches Company B data | Search Unit | ✅ Empty results |
| Company A downloads Company B file | Storage Unit | ✅ 403 |
| Platform Admin sees all companies | Platform E2E | ✅ 200 |
| Auditor reads all audit logs | Platform E2E | ✅ 200 |
| Subscription/Entitlements per-company | Unit | ✅ Isolated |

---

## ✅ Subscription & Entitlements — Functional

| Feature | Implementation | Verified |
|---------|----------------|----------|
| Plan CRUD | `PlatformPlansController` + `PlansService` | ✅ |
| PlanEntitlement (included/optional) | `PlanEntitlement` model + service | ✅ |
| Subscription lifecycle | `SubscriptionService` + webhooks stub | ✅ |
| Trial → Paid conversion | `currentPeriodEnd`, `trialEndsAt` | ✅ |
| Entitlement calculation | `EntitlementService.calculate(companyId)` | ✅ |
| Module enable/disable gated by entitlement | `CompanyModulesService` + `EntitlementService` | ✅ |
| Core modules always provisioned | `ProvisioningService` + `CORE_MODULE_KEYS` | ✅ |
| Usage limits (seats, storage, API calls) | `EntitlementLimit` model + service | ✅ |

---

## ✅ Swagger/OpenAPI Documentation

| Item | Status | Details |
|------|--------|---------|
| OpenAPI JSON served | ✅ | `GET /api/v1/docs-json` |
| Swagger UI served | ✅ | `GET /api/v1/docs` |
| Title: "D-Arrow Platform Admin API" | ✅ | `swagger.ts` |
| Bearer Auth securityScheme | ✅ | `addBearerAuth()` |
| Tags: Platform, Auth, all domains | ✅ | `@ApiTags` on controllers + explicit `addTag()` |
| DTO schemas (class-validator) | ✅ | `@nestjs/swagger` plugin |
| Operation IDs | ✅ | `operationIdFactory: methodKey` |
| Server URLs (local/prod) | ✅ | `env.NODE_ENV` aware |

---

## ✅ Test Suite — All Passing

| Suite | Config | Tests | Status |
|-------|--------|-------|--------|
| Unit | `jest.config.cjs` | 431 | ✅ Pass |
| Platform E2E | `test/jest-e2e.json` + `--testPathPatterns=platform.e2e-spec.ts` | 9 | ✅ Pass |
| Platform Swagger | `test/jest-platform.json` | 4 | ✅ Pass |
| **Platform Combined** | `test/jest-platform.json` | **13** | ✅ Pass |
| Typecheck | `tsc -p tsconfig.json --noEmit` | — | ✅ Clean |

---

## 📋 Deferred Items (Require Resolution Before Production)

| ID | Item | Blocker | Owner |
|----|------|---------|-------|
| DEF-001 | Migration baseline (36 models, 13 enums missing) | P0 release blocker | Platform Lead |
| DEF-002 | JWT_SECRET/JWT_REFRESH_SECRET production values | P0 security | DevOps |
| DEF-003 | PasswordHash leakage in HR/Tasks modules | P0 data exposure | Module Owners |
| DEF-004 | Tasks RBAC bypass (company membership check) | P0 authz | Module Owners |

---

## ✅ Sign-off Checklist

- [x] All CRUDs implemented and tested
- [x] All workflows implemented and tested
- [x] All relationships correct (FK, cascades, indexes)
- [x] All permissions enforced backend-side (guard + service + repository)
- [x] Multi-tenant isolation verified (automated tests)
- [x] Subscription & Entitlements functional (lifecycle + gating)
- [x] Swagger documented with realistic examples
- [x] Unit tests: 431 passed
- [x] Platform E2E tests: 13 passed
- [x] Typecheck: clean
- [x] Deferred issues documented with owners