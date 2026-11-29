# F02 — Database foundation: tenancy, row-level security, audit log, money

**Depends on:** F01. **Read first:** `01`, `02` (especially §5–§7), `04`.

## Goal
Establish the data-safety foundation every feature relies on: tenant isolation that cannot be bypassed by a coding mistake, an immutable audit trail, idempotency, and a correct money type.

## In scope

### 1. Database roles and extensions (migration + infra secret wiring)
- Create roles `mba_app`, `mba_system` as in `02 §5.1` (the migrator role is the owner). Grants: `mba_app` gets SELECT/INSERT/UPDATE/DELETE on application tables **except** INSERT+SELECT only on `audit_log`.
- Extensions: `pgcrypto`, `citext`, `vector` (pgvector).

### 2. Core tables
```
app_user (
  id uuid PK,                         -- UUID v7
  cognito_sub text UNIQUE NOT NULL,
  email citext UNIQUE NOT NULL,
  full_name text,
  locale text NOT NULL DEFAULT 'en-IN',
  timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
)
organization (
  id uuid PK, slug citext UNIQUE NOT NULL,   -- 3–40 chars [a-z0-9-], not starting/ending with '-'
  name text NOT NULL (1–80 chars),
  plan text NOT NULL DEFAULT 'free',
  base_currency char(3) NOT NULL DEFAULT 'INR',
  timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  ai_access_level text NOT NULL DEFAULT 'full' CHECK (ai_access_level IN ('off','structure_only','full')),
  created_at, created_by, updated_at, updated_by, version int NOT NULL DEFAULT 1,
  deleted_at timestamptz
)
org_member (
  org_id uuid NOT NULL REFERENCES organization(id),
  user_id uuid NOT NULL REFERENCES app_user(id),
  role text NOT NULL CHECK (role IN ('owner','admin','manager','accountant','member','viewer')),
  created_at, created_by, updated_at, updated_by, version,
  PRIMARY KEY (org_id, user_id)
)
audit_log (as in 02 §7)
job_execution (idempotency_key text PK, org_id uuid, job_type text, status text, result jsonb, created_at, completed_at)
idempotency_record (org_id uuid, user_id uuid, key text, request_hash text, response_status int, response_body jsonb, created_at, PRIMARY KEY (org_id, user_id, key))
```
- Invariant: every organization has **at least one owner** — enforce with a deferred constraint trigger on `org_member` (reject delete/update that leaves zero owners).

### 3. RLS
- Tenant template (`02 §5.3`) on `org_member`, `audit_log`, `job_execution`, `idempotency_record`.
- `app_user`: a user sees only their own row (`id = app.user_id`), plus a SECURITY DEFINER function `app_org_member_profiles(org_id)` returning `id, full_name, email` of members of the current org (used by team pages).
- `organization`: visible if `id = app.org_id` **or** `app_is_member(id)` where `app_is_member(org uuid)` is a `SECURITY DEFINER STABLE` function checking `org_member` for `app.user_id` (avoids recursive RLS). Updates only when `id = app.org_id`.
- Use `NULLIF(current_setting(...), '')::uuid` everywhere.

### 4. Helpers in `packages/db`
- `withTenant({orgId, userId}, fn)`, `withUser({userId}, fn)`, `withSystem({reason}, fn)` (uses `mba_system` credentials; logs reason; only importable from `apps/worker` — enforce with an ESLint `no-restricted-imports` rule).
- A guard that throws if any query runs on the raw pool outside these helpers.
- `writeAudit(tx, entry)` helper.

### 5. `packages/money`
- `Money = { amountMinor: bigint; currency: CurrencyCode }`. Functions: `add`, `subtract`, `negate`, `multiplyByRatio(m, numerator: bigint, denominator: bigint)` (half away from zero), `allocate(m, ratios)` (no lost paise — remainders distributed deterministically), `percentOf`, `compare`, `isZero`, `sum(list)`, `format(m, locale)`, `parse(input: string, currency)` (accepts "12,34,567.50", "1234567.5", rejects ambiguous input).
- Mixing currencies throws `CURRENCY_MISMATCH`.
- JSON transport: `{ "amountMinor": "123456", "currency": "INR" }` (string to avoid JS number precision loss).
- Minor-unit exponent table (INR 2, USD 2, JPY 0…) from ISO 4217 for the currencies we list; unknown currency → error.

### 6. `packages/testing`
- `expectNoCrossTenantAccess(tableName, factory)` as in `02 §5.7`.
- Org/user factories.

## Out of scope
Signup/login (F03), org creation UI (F04).

## Acceptance criteria
1. With org A context, selecting from `org_member` returns only org A rows; with no context returns **0 rows** (not an error).
2. Attempting to insert an `org_member` row with org B's id while in org A context fails with an RLS violation.
3. Deleting the last owner of an organization fails with error code `ORG_LAST_OWNER`.
4. `mba_app` cannot UPDATE or DELETE `audit_log` rows (permission denied test).
5. A query on the raw pool throws `TENANT_CONTEXT_REQUIRED`.
6. `money`: `allocate(₹100.00, [1,1,1])` = ₹33.34, ₹33.33, ₹33.33 (sum exactly ₹100.00); `add(INR, USD)` throws; `parse("12,34,567.50","INR")` = 123456750 paise; `format` prints `₹12,34,567.50` for `en-IN`.
7. Property-based tests (fast-check) prove `sum(allocate(m, r)) == m` for random inputs.
8. Leak test passes for every table created in this feature.

## Tests
Unit (money, property tests), integration (RLS, constraints, grants, helpers), leak suite.
