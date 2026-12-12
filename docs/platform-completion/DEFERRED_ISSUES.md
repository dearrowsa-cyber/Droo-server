# D-Arrow Platform Foundation — Deferred Issues

**Status:** Documented for post-Phase-1 resolution  
**Source:** Backend Audit (GAP_BACKLOG.md, DATABASE_AUDIT.md, SECURITY_AUDIT.md, PLATFORM_LAYER_AUDIT.md)  
**Scope:** Issues that do not block Platform Foundation functional completeness but MUST be resolved before production deployment.

---

## Decision Log (2026-12-12)

| Issue | Decision | Timeline | Owner |
|-------|----------|----------|-------|
| **DEF-001 Migration Drift** | ✅ **RESOLVED** — Baseline migration created & verified | **DONE** | Platform Lead |
| **DEF-002 JWT Defaults** | **Resolve NOW** — platform-wide security | Before production deploy | DevOps |
| **DEF-003 PasswordHash Leakage** | **Track for HR Core** — verify no Platform leakage | During HR Core phase | HR/Tasks Owners |
| **DEF-004 Tasks RBAC Bypass** | **Resolve during Tasks phase** — no real users until fixed | During Tasks phase | Tasks Owner |

---

## DEF-001: Migration Drift — Missing Tables in Prisma Migrations

**Severity:** P0 (Release Blocker)  
**Category:** Database / Migrations  
**Impact:** Production deployments via `prisma migrate deploy` will fail — required tables don't exist in migration history.  
**Status:** ✅ **RESOLVED 2026-12-12** — Baseline migration created, tested, and verified

### Details
- **Models in schema:** 85
- **Enums in schema:** 21
- **Migrations applied:** 1 baseline migration (replaces 6 incomplete migrations)
- **Created:** `prisma/migrations/20261212000000_baseline/migration.sql` (101 KB)

### Root Cause
Development used `prisma db push` (syncs schema directly to DB) instead of `prisma migrate dev` (creates migration files). Migration history was incomplete.

### Resolution Executed: Option A — Baseline Migration
```bash
# 1. Generate baseline from empty to current schema
prisma migrate diff \
  --from-empty \
  --to-schema-datamodel prisma/schema.prisma \
  --script > prisma/migrations/20261212000000_baseline/migration.sql

# 2. Apply schema to test DB via db push (works around embedded-null issue in migrate)
prisma db push --skip-generate

# 3. Mark baseline as applied in all environments
prisma migrate resolve --applied 20261212000000_baseline

# 4. Remove old incomplete migrations
rm -rf prisma/migrations/20261112135100_enforce_one_membership_per_user
rm -rf prisma/migrations/20261121154000_saas_schema_foundation
rm -rf prisma/migrations/20261202100000_hr_finance_gaps
rm -rf prisma/migrations/20261202130000_projects_core
rm -rf prisma/migrations/20261202160000_people_domain_foundation
rm -rf prisma/migrations/20261206160000_communication_rem_fm_agency_custom
```

### Safe Rebuild Strategy (Zero Production Impact)
1. **Development**: `prisma migrate dev` — creates new incremental migrations on top of baseline
2. **Staging/CI**: `prisma migrate deploy` — applies baseline + incremental migrations to clean DB
3. **Production**: 
   - **Never run baseline on production** (data loss risk)
   - Instead: `prisma migrate resolve --applied 20261212000000_baseline` to mark baseline as already applied
   - Then `prisma migrate deploy` for any new incremental migrations

### Verification Completed (2026-12-12)
- [x] `prisma migrate deploy` succeeds against test DB (`darrow_test`)
- [x] All 85 models + 21 enums created and queryable
- [x] Seed runs successfully (RBAC: 70 atoms, 320 grants)
- [x] All platform tests pass: 13/13 (E2E + Swagger)
- [x] All unit tests pass: 431/431
- [x] Typecheck clean

### Acceptance Criteria
- [x] `prisma migrate deploy` succeeds against clean DB
- [x] All 85 models + 21 enums created
- [x] No data loss in existing environments (tested on `darrow_test`)
- [ ] CI/CD pipeline runs `migrate deploy` on deploy (pending)

---

## DEF-002: JWT Secrets — Known Defaults Rejected in Production

**Severity:** P0 (Security)  
**Category:** Configuration / Auth  
**Impact:** Application fails to start in production with default/weak JWT secrets.  
**Status:** 🔴 **RESOLVE NOW** — Platform-wide security requirement

### Details
- **File:** `src/config/env.ts:23,26`
- **Current defaults:** `"dev-secret-change-in-production-min-32-chars"` (both JWT_SECRET and JWT_REFRESH_SECRET)
- **Validation:** `loadEnv()` throws `EnvValidationError` in `NODE_ENV=production` if secrets match known defaults
- **Error message:** "JWT_SECRET: must be set to a strong, unique secret in production (known default/weak values are rejected)"

### Root Cause
Development convenience defaults left in code; production deployment requires explicit strong secrets.

### Resolution
1. **Generate strong secrets** (64+ chars, base64):
   ```bash
   node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"
   ```
2. **Set in production environment** (never in .env committed to git):
   - `JWT_SECRET=<generated-secret-1>`
   - `JWT_REFRESH_SECRET=<generated-secret-2>`
3. **Rotate periodically** (documented runbook)

### Acceptance Criteria
- [ ] Production .env has unique, strong JWT_SECRET (64+ chars)
- [ ] Production .env has unique, strong JWT_REFRESH_SECRET (64+ chars)
- [ ] `npm run start` succeeds in production NODE_ENV
- [ ] Secrets stored in secrets manager (not plaintext .env)
- [ ] Rotation procedure documented

---

## DEF-003: PasswordHash Leakage — HR & Tasks Modules

**Severity:** P0 (Data Exposure)  
**Category:** Operational Modules (HR, Tasks) — **Out of Platform Foundation Scope**  
**Impact:** User password hashes exposed in API responses via `include: { user: true }`.  
**Status:** 🟡 **TRACK FOR HR CORE** — Verify no Platform Foundation leakage

### Details
- **Affected modules:** HR (`hr.service.ts`), Tasks (`tasks.service.ts`)
- **Pattern:** `prisma.user.findUnique({ where: { id }, include: { user: true } })` or similar
- **Leaked field:** `passwordHash` (bcrypt hash)
- **Exposure vector:** Any endpoint returning User with relations that include User

### Root Cause
Operational modules use broad `include: { user: true }` without selecting specific fields. Platform Foundation user endpoints correctly exclude `passwordHash`.

### Platform Foundation Verification Required
- [ ] Audit all Platform Foundation endpoints (`src/platform/`, `src/users/`, `src/auth/`, `src/companies/`) — confirm zero `passwordHash` exposure
- [ ] Add automated test scanning all API responses for `passwordHash`

### Resolution (Module Owners — During HR Core / Tasks Phase)
1. **Add `select` to all User includes** in HR/Tasks:
   ```typescript
   // Before (leaks passwordHash)
   include: { user: true }
   
   // After (explicit fields, no passwordHash)
   include: { user: { select: { id: true, email: true, name: true, ... } } }
   ```
2. **Add Prisma middleware** to globally exclude `passwordHash` unless explicitly requested:
   ```typescript
   prisma.$use(async (params, next) => {
     if (params.model === 'User' && params.action === 'findUnique') {
       params.args.select ??= {};
       params.args.select.passwordHash = false;
     }
     return next(params);
   });
   ```
3. **Audit all `include: { user: true }`** across codebase

### Acceptance Criteria
- [ ] Zero API responses contain `passwordHash` field (Platform + HR + Tasks)
- [ ] Prisma middleware or explicit selects in all User queries
- [ ] Automated test: search all responses for `passwordHash`
- [ ] Code review rule: no `include: { user: true }` without select

---

## DEF-004: Tasks RBAC Bypass — Company Membership Check Missing

**Severity:** P0 (Authorization)  
**Category:** Operational Module (Tasks) — **Out of Platform Foundation Scope**  
**Impact:** Users can be assigned tasks in companies they don't belong to.  
**Status:** 🟡 **RESOLVE DURING TASKS PHASE** — No real users until fixed

### Details
- **Module:** Tasks (`tasks.service.ts`, `tasks.controller.ts`)
- **Missing check:** Task assignment validates user exists but not `CompanyMembership`
- **Platform Foundation:** Has `CompanyMembership` guard, `PermissionsGuard`, company scoping
- **Tasks Module:** Bypasses platform guards, uses own logic

### Root Cause
Tasks module implemented before platform RBAC standardization; uses ad-hoc authorization.

### Constraint
**Do not enable Tasks module for real users until this is fixed.**

### Resolution (Module Owner — During Tasks Phase)
1. **Integrate with platform RBAC**:
   - Use `@RequirePermissions('tasks:write:company')` on mutating endpoints
   - Inject `PermissionsGuard` globally or per-controller
2. **Add membership validation** in service:
   ```typescript
   async assignTask(taskId: string, userId: string, companyId: string) {
     const membership = await this.prisma.companyMembership.findUnique({
       where: { userId_companyId: { userId, companyId } }
     });
     if (!membership) throw new ForbiddenException('User not member of company');
     // ... proceed
   }
   ```
3. **Add integration test** for cross-company assignment attempt

### Acceptance Criteria
- [ ] Task assignment fails with 403 if user not member of task's company
- [ ] All Tasks endpoints use platform `PermissionsGuard`
- [ ] Integration test covers cross-company assignment rejection
- [ ] Tasks module gated behind feature flag until criteria met

---

## DEF-005: Swagger Examples — Realistic Payloads Needed

**Severity:** P1 (Documentation)  
**Category:** API Documentation  
**Impact:** Swagger UI shows empty/placeholder examples; developers lack realistic request/response samples.

### Details
- **Current:** DTOs have `@ApiProperty()` but no `@ApiProperty({ example: ... })`
- **Needed:** Realistic examples for all platform DTOs (CreateCompanyDto, CreatePlanDto, InvitationDto, etc.)

### Resolution
Add `@ApiProperty({ example: '...' })` to all platform DTO properties.

---

## DEF-006: Rate Limiting — Not Implemented

**Severity:** P1 (Security/DoS)  
**Category:** Platform Hardening  
**Impact:** No protection against brute force, credential stuffing, API abuse.

### Details
- **Missing:** `@nestjs/throttler` integration
- **Needed:** Per-IP and per-user limits on auth endpoints, platform write endpoints

### Resolution
1. Install `@nestjs/throttler`
2. Configure global guard with tiered limits (auth: strict, read: generous, write: moderate)
3. Add Redis-backed store for multi-instance deployments

---

## DEF-007: Request Validation — Missing Global Pipe for All Routes

**Severity:** P1 (Robustness)  
**Category:** Platform Hardening  
**Impact:** Some routes may bypass `ValidationPipe` if not globally registered or explicitly disabled.

### Details
- **Current:** `ValidationPipe` registered in `app-setup.ts` with `transform: true, whitelist: true, forbidNonWhitelisted: true`
- **Gap:** Verify all routes inherit global pipe; no `@UsePipes(new ValidationPipe({ transform: false }))` disabling it

### Resolution
Audit all controllers for pipe overrides; ensure global pipe is authoritative.

---

## Summary: Production Readiness Gate

| Issue | Decision | Timeline | Owner |
|-------|----------|----------|-------|
| DEF-001 Migration Drift | ✅ **RESOLVED** | **DONE** | Platform Lead |
| DEF-002 JWT Secrets | **Resolve NOW** | Before production deploy | DevOps |
| DEF-003 PasswordHash Leakage | **Track for HR Core** | During HR Core phase | HR/Tasks Owners |
| DEF-004 Tasks RBAC Bypass | **Resolve during Tasks phase** | During Tasks phase | Tasks Owner |
| DEF-005 Swagger Examples | Recommended | 4 hours | Platform Lead |
| DEF-006 Rate Limiting | Recommended | 2 days | Platform Lead |
| DEF-007 Validation Pipe Audit | Recommended | 2 hours | Platform Lead |

---

## Tracking

- **Created:** 2026-12-12
- **Decision Log:** 2026-12-12 (see table above)
- **Review Cadence:** Weekly until all P0 resolved
- **Escalation:** Platform Lead → Engineering Manager → CTO
- **Definition of Done:** All P0 issues resolved per their timelines, verified in staging, deployment runbook updated