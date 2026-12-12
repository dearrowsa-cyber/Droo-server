# Droo Platform API — Postman Testing Suite

This directory contains the complete Postman testing suite for the Droo Backend Platform Module.

## Files

| File | Description |
|------|-------------|
| `Droo-Platform.postman_collection.json` | Complete Postman Collection (v2.1) with all Platform API endpoints |
| `Droo-Platform-Environment.template.json` | Environment template (no secrets — safe to share/commit) |
| `Droo-Platform-Local.postman_environment.json` | Local environment with test credentials (**gitignored — never commit**) |
| `README.md` | This file |

## How to Import

1. Open Postman.
2. Click **Import** → **Upload Files**.
3. Select `Droo-Platform.postman_collection.json`.
4. Import `Droo-Platform-Environment.template.json` as an environment.
5. Create a local copy: `Droo-Platform-Local.postman_environment.json` and fill in credentials (see below).

## How to Set Up Environment

### Option A: Local Development

Create `Droo-Platform-Local.postman_environment.json` from the template and set:

| Variable | Value (Local) |
|----------|---------------|
| `baseUrl` | `http://localhost:3001` |
| `apiPrefix` | `/api/v1` |
| `platformAdminEmail` | `platform-admin@d-arrow.local` |
| `platformAdminPassword` | *(from `.local-test-credentials.txt`)* |
| `companyAdminEmail` | `demo-admin@d-arrow.local` |
| `companyAdminPassword` | *(from `.local-test-credentials.txt`)* |
| `demoCompanyId` | `demo-company-cf1db04a` |

> ⚠️ The local environment file contains test credentials. It is **gitignored** and must never be committed to GitHub.

### Option B: Production (Railway)

| Variable | Value |
|----------|-------|
| `baseUrl` | `https://droo-server-production.up.railway.app` |
| `apiPrefix` | `/api/v1` |
| `platformAdminEmail` | *(your production platform admin)* |
| `platformAdminPassword` | *(your production password)* |

> ⚠️ **Never run write operations (POST/PUT/PATCH/DELETE) against Production.** Use read-only GET requests only on Production.

## Authentication Flow

1. Run **Login — Platform Admin** → extracts `accessToken` into collection variable.
2. All subsequent Platform requests automatically use `Bearer {{accessToken}}`.
3. Run **Login — Company Admin** to compare authorization boundaries.
4. Run **GET /auth/me** to verify current user profile.

## Recommended Execution Order

1. **Authentication**: Login (Platform Admin) → GET /auth/me → GET /auth/my-entitlements
2. **Analytics & Overview**: GET /platform/analytics, /platform/health, /platform/usage, /platform/onboarding, /platform/invoices
3. **Companies & Tenants**: GET /platform/companies → extract `companyId` → GET /platform/companies/:id, /entitlements, /effective-access, /subscription-history
4. **Plans & Subscriptions**: GET /platform/plans → extract `planId` → POST /platform/plans → PUT /platform/plans/:id → entitlements CRUD → DELETE (negative test)
5. **Module Catalog**: GET /platform/modules → POST → PUT → DELETE (negative test)
6. **Company Modules**: GET /platform/company-modules/:companyId → POST enable → POST disable
7. **Overrides**: GET /platform/overrides → POST /platform/overrides → extract `overrideId`
8. **Audit**: GET /platform/audit
9. **Staff**: GET /platform/staff → PATCH /platform/staff/:id/role → PATCH /platform/staff/:id/status
10. **Sessions**: GET /platform/sessions → DELETE /platform/sessions/:id (negative test)
11. **Impersonation**: GET /platform/impersonation → POST /platform/impersonation → extract `sessionId` → POST /platform/impersonation/:id/stop
12. **Jobs**: GET /platform/jobs → GET /platform/jobs/runs → POST /platform/jobs/:key/run → POST /platform/jobs/:key/enable
13. **Trials**: GET /platform/trials
14. **Notifications**: GET /platform/notifications → POST /platform/notifications/:id/read → POST /platform/notifications/read-all
15. **Roles & Permissions**: GET /platform/roles
16. **Negative Tests**: No token → Invalid token → Non-existent resource → Company Admin attempting Platform Admin actions

## Running Collection Runner

1. Open the collection in Postman.
2. Click **Collection Runner** (or **Runner** button).
3. Select environment: `Droo-Platform-Local`.
4. Set iterations: 1.
5. Click **Start Run**.
6. Review results: all requests should pass (200/201 for valid operations, expected error codes for negative tests).

## Variables Reference

| Variable | Description |
|----------|-------------|
| `baseUrl` | Backend base URL |
| `apiPrefix` | API path prefix (`/api/v1`) |
| `accessToken` | JWT access token (auto-extracted) |
| `companyId` | Company/tenant ID (auto-extracted from companies list) |
| `moduleKey` | Catalog module key (default: `crm`) |
| `planId` | Subscription plan ID (auto-extracted from plans list) |
| `userId` | User ID (auto-extracted from users list) |
| `jobKey` | Platform job key (default: `trial_expiration`) |
| `notificationId` | Notification ID (set manually) |
| `sessionId` | Impersonation session ID (auto-extracted) |
| `overrideId` | Platform override ID (auto-extracted) |
| `jobKey` | Platform job key |

## Safety Rules

- ❌ No POST/PUT/PATCH/DELETE against Production
- ❌ No credentials committed to Git
- ❌ No database migrations via Postman
- ✅ Read-only GET requests only on Production
- ✅ Write operations only on local Test Database

## Test Coverage

Each request includes test scripts that verify:
- HTTP Status Code (expected values per endpoint)
- Response JSON structure
- Presence of required fields
- Pagination metadata (for list endpoints)
- Variable extraction for dependent requests
- Negative scenarios (401, 403, 404, 400)

## Folder Structure

```
postman/
├── Droo-Platform.postman_collection.json        # Main collection
├── Droo-Platform-Environment.template.json       # Template (commit-safe)
├── Droo-Platform-Local.postman_environment.json  # Local (gitignored)
└── README.md                                     # This file
```
