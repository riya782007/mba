> **Superseded (6 Dec 2026)** by `docs/ceo/features/`. Kept for reference only; do not build from this file.

# F13 — Advisors v1 (rules engine and findings)

**Depends on:** F07, F11 (uses F06, F10, F12 data). **Read first:** `01`, `02`, `04`.

## Goal
Like Supabase's Security/Performance Advisors, but for businesses: deterministic checks that turn problems (overspend, overdue money, compliance dates, data gaps) into a prioritized list with Errors / Warnings / Info — and feed the Owner Console, Proposals and Briefings.

Advisors v1 are **deterministic rules** (no AI judgement). Every finding shows the evidence numbers and how it was computed.

## In scope

### 1. Rule framework (`packages/advisors`)
Each rule is code + metadata:
```
{ id: 'finance.envelope_over_80', version: 1, category: 'finance'|'compliance'|'growth'|'data_quality'|'security',
  scope: 'org'|'venture', appliesTo: { blueprints?: string[], stages?: VentureStage[] },
  defaultSeverity: 'error'|'warning'|'info', titleKey, descriptionKey, remediationKey, docsUrl?,
  evaluate(ctx): Promise<Finding[]> }   // pure read-only; returns subject keys + evidence
```
- Evaluation is read-only (uses `withTenant`), idempotent, and must finish within 5 s per venture (else `ADVISOR_TIMEOUT` finding for operators, not users).
- Findings are **upserted** by `(org_id, rule_id, subject_key)`; when a rule no longer fires, the open finding auto-resolves (`resolved_at`, `resolution='auto'`).
- Org-level setting to disable a rule or change its severity (owner/admin), stored in `advisor_rule_setting`.

### 2. Tables
```
advisor_finding (id, org_id, venture_id NULL, rule_id, rule_version, subject_key text, severity, status CHECK IN ('open','resolved','dismissed','snoozed'),
  title text, description text, evidence jsonb, first_seen_at, last_seen_at, resolved_at NULL, resolution CHECK IN ('auto','manual') NULL,
  dismissed_by NULL, dismiss_reason text NULL, snoozed_until timestamptz NULL, UNIQUE (org_id, rule_id, subject_key))
advisor_rule_setting (org_id, rule_id, enabled bool, severity_override text NULL, PRIMARY KEY (org_id, rule_id))
advisor_run (id, org_id, trigger CHECK IN ('schedule','event','manual'), started_at, finished_at, rules_evaluated int, findings_open int, error text NULL)
compliance_item (id, org_id, legal_entity_id NULL, venture_id NULL, title, description, due_date date, recurrence CHECK IN ('none','monthly','quarterly','yearly'),
  source CHECK IN ('suggested','user','ca'), confirmed_by_user bool DEFAULT false, done_at NULL, created_*, version)
```

### 3. Initial rules (MVP)
| Rule id | Severity | Fires when |
|---|---|---|
| finance.envelope_over_80 | warning | Envelope used % > 80 and ≤ 100 |
| finance.envelope_over_100 | error | Envelope used % > 100 |
| finance.cash_negative | error | Any bank/cash account balance < 0 |
| finance.receivables_overdue_30 | warning | Unpaid income documents past due date by > 30 days (evidence: count, total) |
| finance.receivables_overdue_60 | error | … by > 60 days |
| finance.payables_overdue | warning | Unpaid expense documents past due date |
| finance.needs_review_backlog | warning | Integration items in "Needs review" older than 3 days |
| finance.summary_mismatch | error | F12 consistency check failed |
| growth.revenue_drop_20 | warning | Live venture: last full month revenue < 80% of the month before (and prior month revenue ≥ ₹10,000 to avoid noise) |
| growth.gross_margin_drop | warning | Gross margin % fell by ≥ 10 percentage points month over month (live ventures with revenue) |
| growth.no_activity_30d | info | Live venture with no journal entries in 30 days |
| compliance.item_due_7d | warning | A confirmed `compliance_item` is due within 7 days and not done |
| compliance.item_overdue | error | A confirmed `compliance_item` is past due and not done |
| compliance.gst_threshold_approaching | info | Aggregate revenue for a legal entity in the current FY ≥ 80% of the configured GST registration threshold and the entity has no GSTIN (thresholds are config data, labelled "verify with your CA") |
| data.live_without_entity | warning | Live venture with no legal entity and not marked "not registered yet" |
| data.expense_without_receipt | info | Expenses > ₹10,000 in the last 30 days without attachments (evidence: count) |
| security.single_owner | info | Organization has exactly one owner (continuity risk) |
| security.integration_error | warning | An integration connection is in `error` state |
Thresholds (₹10,000 etc.) live in config, overridable per org later.

**Compliance items:** a **suggested** list per legal structure (data file in `packages/advisors/compliance-suggestions/`, each item with a source link and "suggested — confirm with your CA") can be added to an entity; suggested items never trigger rules until the user ticks **Confirm**. Users and CAs can add their own items. Do not hard-code statutory due dates in rule logic.

### 4. Runs
- Scheduled hourly per org (EventBridge → `scheduler` queue → fan-out via `withSystem` listing org IDs only → one job per org under `withTenant`).
- Event-driven re-evaluation of affected rules after ledger postings / document status changes (debounced 60 s).
- Manual **Rerun** button (owner/admin/manager; rate-limited 1/min per org).

### 5. Health score (per venture)
`score = max(0, 100 − 20 × open_errors − 5 × open_warnings)`; label Healthy (≥ 80), Needs attention (50–79), At risk (< 50). Shown on Ventures list (F06 card), Owner Console (F12) and venture Overview. Tooltip lists contributing findings.

### 6. Screens
- **Venture → Advisors** and **Org → Settings → Advisors (all ventures)**: Supabase-style tabs **Errors · Warnings · Info** with counts; table columns: issue, venture, details (evidence summary), first seen, last seen; row → side panel with evidence, how it's calculated, remediation steps, and actions: **Dismiss** (reason required), **Snooze** (7/30 days), **Create proposal** (enabled after F14), **Go to record**. Filters by category/venture; **Rerun**; **Export CSV**.
- **Compliance calendar** (venture/entity): list + month view of `compliance_item`s, add suggested items, confirm, mark done (creates next occurrence for recurring items).
- Owner Console attention panel shows the top 5 open findings by severity then age.

### 7. API
`GET …/advisor-findings?status=&severity=&venture=&category=`, `POST …/advisor-findings/{id}:dismiss|snooze|reopen`, `POST …/advisors:run`, `GET/PUT …/advisor-rule-settings`, CRUD `…/compliance-items`, `POST …/compliance-items:add-suggested`.

## Out of scope
AI-written advice, external data (market, competitors), notifications other than in-app (F15 adds email).

## Acceptance criteria
1. Each rule has unit tests for fire / not-fire boundaries (e.g. exactly 80% does not fire `envelope_over_80`; 80.01% does).
2. Findings dedupe: repeated runs update `last_seen_at`, not duplicate rows; condition cleared → auto-resolved.
3. Dismissed findings stay dismissed until the condition clears and fires again with a **new** subject period (e.g. a new month), then reopen.
4. Suggested compliance items never fire until confirmed.
5. Health score matches the formula and updates after findings change.
6. A member without venture access never sees that venture's findings (API + leak test).
7. Rule disable/severity override per org works and is audit-logged.
8. Hourly run completes for 1,000 orgs × 5 ventures in staging-sized test within the schedule window (load test of fan-out with mocked rules).

## Tests
Unit (every rule, boundaries, score), integration (runs, upsert, auto-resolve, permissions), e2e (findings page, dismiss/snooze, compliance calendar).
