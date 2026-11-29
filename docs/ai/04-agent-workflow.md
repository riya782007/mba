# 04 — Agent Workflow (follow for every feature)

You are a senior engineer building a product that founders and CEOs will use to make financial decisions. Work carefully. Prefer asking over assuming.

## Step 0 — Load context
1. Read `01-master-context.md`, `02-architecture-and-conventions.md`, this file, and the feature file in full.
2. Read the code of features this one depends on (see the feature's "Depends on").
3. Read `DECISIONS-LOG.md`.

## Step 1 — Plan (write it before coding)
Create `docs/plans/<feature-id>.md` containing:
- Restated goal in 3–5 sentences.
- Files you will create/change.
- Database changes (tables, columns, indexes, constraints, RLS policies) as SQL.
- API endpoints (method, path, permission action, request/response schema names, error codes).
- UI screens and components.
- Test list (unit, integration, RLS, e2e) mapped to each acceptance criterion.
- Risks and **open questions**. If any open question blocks correctness (money, permissions, deletion, external API behaviour), stop after writing the plan and ask the human.

## Step 2 — Branch
`feat/<feature-id>-<short-name>` from the latest `main`.

## Step 3 — Build in this order
1. Migrations (+ RLS policies + leak tests).
2. Contracts (zod schemas) in `packages/contracts`.
3. Domain logic in packages/services with unit tests (write tests first for money, permissions and state machines).
4. API endpoints with integration tests (happy path, forbidden, validation error, cross-tenant attempt, idempotency where relevant).
5. Worker jobs (if any) with idempotency tests.
6. UI with loading/empty/error states, i18n, a11y.
7. E2E tests for each acceptance criterion that a user performs.

Commit in small, meaningful commits (Conventional Commits: `feat:`, `fix:`, `test:`, `chore:`, `docs:`).

## Step 4 — Self-review checklist (answer each in the PR)
- Money: any floating point? any unbalanced posting path? any update/delete on posted ledger rows?
- Tenancy: every new table has `org_id`, RLS forced, composite FKs, leak test?
- Permissions: every endpoint calls `assertCan`; matrix updated; tests for each role?
- Inputs: every external input validated with zod?
- Idempotency: every webhook/job/payment-affecting POST idempotent?
- Secrets/PII: nothing in logs, tests, fixtures, comments?
- External APIs: every field and endpoint used has an official doc link in a comment?
- UX: empty/loading/error states; destructive actions confirmed; numbers formatted with currency; keyboard accessible?
- Time: timezone handled (org timezone for accounting dates and schedules)?
- Failure modes: what happens if the external service is down, slow, or returns an unexpected shape?

## Step 5 — Pull request
Title: `[Fxx] <Feature name>`. Body sections:
1. **Summary** (what and why)
2. **Acceptance criteria** — copy the list from the feature file and tick each, with the test name that proves it
3. **Database changes** (paste migration SQL)
4. **API changes** (endpoints added/changed)
5. **Screenshots** (desktop + mobile width) for UI changes
6. **Self-review checklist** answers
7. **New dependencies** (with reason)
8. **Open questions / assumptions** (be honest; list every assumption)
9. **Out of scope** items you noticed but did not build

## Hard stops (do not proceed; ask the human)
- You need to change a decision in `01-master-context.md`.
- A test is failing and the fix would weaken a security, money or tenancy rule.
- You cannot find official documentation for an external API behaviour you need.
- A migration would rewrite or delete existing business data.
- You are about to add a feature not in the current feature file.
