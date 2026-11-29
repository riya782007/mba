# 02 — Architecture & Conventions (read fully before any work)

These conventions are mandatory. If a feature file conflicts with this file, stop and ask.

---

## 1. Stack

| Layer | Choice | Notes |
|---|---|---|
| Language | TypeScript (strict mode, `noUncheckedIndexedAccess: true`) | Node.js 22 LTS |
| Monorepo | pnpm workspaces + Turborepo | |
| Web | Next.js (App Router) + React, Tailwind CSS, shadcn/ui (Radix primitives), TanStack Query, react-hook-form + zod, next-intl | Responsive; works on phones |
| API | NestJS with the Fastify adapter, REST, OpenAPI generated from zod contracts | |
| Worker | Node service consuming Amazon SQS | Same codebase conventions as API |
| Database | Amazon Aurora PostgreSQL (version 16+) with `pgvector` | Local: Docker `pgvector/pgvector:pg16` |
| ORM / migrations | Drizzle ORM + drizzle-kit; migrations are SQL files reviewed by a human | No auto-push to shared DBs |
| Auth | Amazon Cognito user pool (Essentials tier) | See F03 |
| Files | Amazon S3 (private, SSE-KMS) via pre-signed URLs | |
| Email | Amazon SES (`ap-south-1`) + React Email templates | |
| AI | Amazon Bedrock via `packages/ai` (provider-agnostic) | Model IDs from config |
| OCR / speech | Amazon Textract (incl. handwriting), Amazon Transcribe (`en-IN`, `hi-IN`) | |
| Infra as code | AWS CDK (TypeScript) in `infra/` | See `03-aws-infrastructure.md` |
| CI/CD | GitHub Actions with OIDC to AWS (no long-lived AWS keys) | |
| Tests | Vitest, Testcontainers (Postgres), Playwright | |
| Logging | pino (JSON) with redaction; OpenTelemetry traces | |

Do not add a new major dependency without listing it in the PR under "New dependencies" with a one-line reason. Prefer well-maintained, widely used libraries.

## 2. Repository layout

```
/apps
  /web            Next.js app (UI + thin BFF route handlers)
  /api            NestJS REST API
  /worker         SQS consumers, scheduled jobs
/packages
  /db             Drizzle schema, migrations (SQL), withTenant/withSystem helpers, seed
  /contracts      zod schemas + inferred types shared by web/api/worker (request/response DTOs, enums)
  /authz          can(actor, action, resource) policy + permission matrix + tests
  /money          Money type, arithmetic, formatting, rounding, tests
  /ledger         Double-entry posting service, chart-of-accounts templates, reports
  /ai             Bedrock client, prompt templates, retrieval, citation checking, cost metering
  /email          React Email templates + SES sender
  /blueprints     Blueprint registry (definitions as typed data)
  /ui             Shared React components and design tokens
  /config         Typed env loading (zod-validated), feature flags
  /testing        Test factories, Testcontainers setup, RLS leak test helpers
/infra            AWS CDK app
/docs/ai          This prompt pack
/docs/adr         Architecture decision records (one file per decision)
```

## 3. Coding standards

- ESLint (typescript-eslint strict) + Prettier. No `any`; no `@ts-ignore` without a linked issue.
- Functions small and named for intent. Business rules live in services, not controllers or React components.
- Validate every external input with zod (HTTP bodies, query params, webhook payloads, env vars, queue messages).
- Errors: API returns RFC 9457 `application/problem+json` with a stable `code` (e.g. `LEDGER_UNBALANCED`). Never leak stack traces or SQL to clients.
- Dates: store `timestamptz` in UTC. Accounting dates use `date` interpreted in the organization's timezone. Display with `Intl.DateTimeFormat` in the user's locale and org timezone.
- Money: use `packages/money` only. Format INR with Indian digit grouping (`Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })` → ₹12,34,567.00).
- IDs: UUID v7 for primary keys (generated in the app). Ventures also get a public `ref` (20 lowercase base32 chars) used in URLs.
- Every mutable business table has `created_at`, `created_by`, `updated_at`, `updated_by`, `version` (integer, for optimistic concurrency — API uses `If-Match`/`version` in body; mismatch → 409).
- Soft delete only where a feature file says so (`deleted_at`). Ledger and audit tables are never deleted or updated.
- i18n: all user-facing strings through next-intl message files (`en`, `hi`). No hard-coded UI strings.
- Comments explain *why*, not *what*. External API usage must include the official doc URL in a comment.

## 4. API conventions

- Base path `/v1`. Org-scoped: `/v1/orgs/{orgSlug}/…`. Venture-scoped: `/v1/orgs/{orgSlug}/ventures/{ventureRef}/…`.
- JSON in camelCase; DB in snake_case (Drizzle maps).
- List endpoints: cursor pagination (`?cursor=&limit=`, max 100), stable sort, `nextCursor` in response.
- POST endpoints that create financial records or trigger external effects accept an `Idempotency-Key` header; store key + response for 24 h; same key + different body → 422.
- Every endpoint declares: required permission (`can()` action), request schema, response schema, error codes. OpenAPI is generated and committed (`apps/api/openapi.json`); CI fails if stale.
- Rate limiting per user and per org on auth, AI and email-sending endpoints.

## 5. Multi-tenancy and row-level security (critical)

### 5.1 Database roles
- `mba_migrator` — owns schema, runs migrations only (CI/CD).
- `mba_app` — used by API and worker. `NOSUPERUSER NOBYPASSRLS`. DML only on application tables. **Insert-only** (INSERT + SELECT, no UPDATE/DELETE grants) on immutable tables: `audit_log`, `journal_entry`, `journal_line` (F07), `stock_movement` (F17), `usage_event` (F18).
- `mba_system` — `BYPASSRLS`, used **only** through `withSystem()` in the worker for the explicitly listed cross-tenant jobs (scheduler fan-out, usage roll-ups). Every call logs a reason.

### 5.2 Tenant context
- The API resolves the user (verified Cognito token) and the org (from `orgSlug`, then membership check) before any business query.
- All queries run inside `db.withTenant({ orgId, userId }, async (tx) => …)`, which opens a transaction and runs:
  `SELECT set_config('app.org_id', $1, true), set_config('app.user_id', $2, true);`
  (`true` = transaction-local, safe with connection pooling).
- Queries outside `withTenant`/`withUser`/`withSystem` are forbidden; add an ESLint rule or a runtime guard that throws if the pool is used directly.
- `withUser({ userId }, …)` sets only `app.user_id` — used for "list my organizations", accepting invites and account pages.

### 5.3 Policy template (every tenant table)

```sql
ALTER TABLE <t> ENABLE ROW LEVEL SECURITY;
ALTER TABLE <t> FORCE ROW LEVEL SECURITY;
CREATE POLICY <t>_tenant_isolation ON <t>
  USING      (org_id = NULLIF(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (org_id = NULLIF(current_setting('app.org_id', true), '')::uuid);
```

`NULLIF(…, '')` is required: after a transaction-local setting ends, PostgreSQL can return an empty string for the custom setting, and `''::uuid` would raise an error instead of returning no rows.

### 5.4 Keys
- `org_id` is part of every composite unique index and every foreign key between tenant tables, e.g. `FOREIGN KEY (org_id, venture_id) REFERENCES venture (org_id, id)`. This prevents cross-tenant references even if application code is wrong.

### 5.5 Venture-level restriction
- RLS enforces the org boundary. Venture restriction (org-wide vs restricted ventures) is enforced by `can()` in the service layer **and** by a second policy on venture-scoped tables using a SQL function `app_can_access_venture(venture_id)` (SECURITY DEFINER, `STABLE`, reads `venture.access_mode` and `venture_member` for `app.user_id`).

### 5.6 Non-database stores
- S3 keys always start with `org/{orgId}/…`; access only through pre-signed URLs issued after `can()`.
- Cache keys (if any) built only via `tenantKey(orgId, …)`; throws without orgId.
- Queue messages always carry `orgId`; the consumer re-establishes `withTenant` before touching data.
- Vector search queries always filter by `org_id` (and `venture_id`/notebook) in SQL — embeddings live in Postgres under the same RLS.

### 5.7 Mandatory RLS leak tests
`packages/testing` provides `expectNoCrossTenantAccess(table)`: creates two orgs, inserts rows for both, and asserts that with org A's context no query (select/update/delete/insert-with-B's-id) touches org B's rows, and that with **no** context zero rows are visible. Every new tenant table must be added to this suite in the same PR.

## 6. Authorization

- `packages/authz` exports `can(actor, action, resource): boolean` and `assertCan(...)` (throws 403 `FORBIDDEN`).
- `actor` = `{ userId, orgRole, ventureRoles: Map<ventureId, role> }`; `resource` = `{ orgId, ventureId?, ownerUserId?, kind }`.
- Actions are a closed string union (e.g. `venture.create`, `ledger.post`, `proposal.approve.high_risk`). The permission matrix lives in code as data and is unit-tested exhaustively (every role × every action).
- The UI hides what the user cannot do, but the API is the enforcement point. Never rely on the UI.

## 7. Audit log

Table `audit_log (id, org_id, actor_user_id, actor_type ['user','system','ai'], action, target_type, target_id, venture_id, summary jsonb, ip, user_agent, request_id, created_at)`. Insert-only. Written in the same transaction as the change. `summary` holds changed field names and non-sensitive before/after values (no document contents, no secrets).

## 8. Background jobs

- Producer: `enqueue(queue, message)` validates with zod, includes `orgId`, `idempotencyKey`, `requestedBy`.
- Consumer: idempotent (dedupe table `job_execution (idempotency_key unique)`), retries with exponential backoff, dead-letter queue after 5 attempts, alarm on DLQ depth > 0.
- Scheduled jobs: EventBridge Scheduler → SQS message → worker. Never run cron inside the API process.

## 9. Frontend conventions

- Layout and navigation per F05 (Supabase-style shell). Dark theme default, light theme supported, MBA's own accent colour via design tokens in `packages/ui`.
- Data fetching via TanStack Query against Next.js route handlers (BFF) that call the API with the user's token. Tokens live in `HttpOnly; Secure; SameSite=Lax` cookies; never in `localStorage`.
- CSRF: SameSite=Lax cookies + a double-submit CSRF token on every state-changing BFF request.
- Forms: react-hook-form + the same zod schema as the API. Show field-level errors. Disable submit while pending. Prevent double submission.
- Numbers: right-aligned, tabular figures, Indian grouping for INR; negative amounts in parentheses or with a minus and red colour; always show currency.
- Every page: loading skeleton, empty state with one clear primary action, error state with retry.
- Accessibility: WCAG 2.2 AA; test with axe in Playwright for every new page.

## 10. Testing standards

| Kind | Tool | Required for |
|---|---|---|
| Unit | Vitest | All business logic; `packages/money`, `authz`, `ledger` ≥ 95% line coverage |
| Integration | Vitest + Testcontainers Postgres | Every API endpoint (happy path + permission denied + validation error + cross-tenant attempt) |
| RLS leak | `expectNoCrossTenantAccess` | Every tenant table |
| E2E | Playwright | Every user-facing flow listed in a feature's acceptance criteria |
| Contract | OpenAPI diff in CI | Every API change |

Tests use factories from `packages/testing`; no shared mutable fixtures; no real network calls (mock AWS with `aws-sdk-client-mock`, mock HTTP with `msw`).

## 11. Observability

- Every request has a `requestId` (propagated to logs, audit, jobs, emails' internal metadata).
- pino redaction paths include: `*.email`, `*.phone`, `*.name`, `*.body`, `*.content`, `authorization`, `cookie`, `*.token`, `*.secret`.
- Metrics/alarms: 5xx rate, p95 latency, DLQ depth, failed webhook signature count, AI cost per org per day, email bounce/complaint rate.

## 12. Definition of Done (every feature)

- [ ] Scope implemented exactly as the feature file says; out-of-scope items not built.
- [ ] Migrations reviewed, reversible in dev, RLS + leak tests added for new tables.
- [ ] `can()` actions added to the matrix with tests.
- [ ] API documented (OpenAPI updated), errors have stable codes.
- [ ] UI has loading/empty/error states, i18n keys (en + hi placeholders), a11y checks pass.
- [ ] Audit log entries for all business writes.
- [ ] Unit, integration, e2e tests pass in CI; coverage thresholds met.
- [ ] No secrets or personal data in code, logs or fixtures.
- [ ] `docs/ai/DECISIONS-LOG.md` updated with any decision made during the feature.
- [ ] PR description follows `04-agent-workflow.md`.
