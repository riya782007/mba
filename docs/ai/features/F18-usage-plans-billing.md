> **Superseded (6 Dec 2026)** by `docs/ceo/features/`. Kept for reference only; do not build from this file.

# F18 — Usage metering, plans and MBA's own subscription billing

**Depends on:** F04 (uses F06, F08, F15 usage). **Read first:** `01` (D12), `02`, `04`.
Note: this feature bills **MBA's customers for MBA**, using MBA's own Razorpay account. It is separate from F11 (customers' own Razorpay).

## Goal
Supabase-style Usage and Billing pages: transparent meters, plan limits that never trap a customer's data, GST-compliant invoices for MBA's subscription, and an AI spend cap.

## In scope

### 1. Plans (configuration data in `packages/config/plans.ts` — prices are hypotheses; change without code edits to logic)
| Plan | Price (INR / month, excl. GST) | Billable ventures | Seats | AI runs / month | Sources per notebook | Storage |
|---|---|---|---|---|---|---|
| `free` (Idea) | 0 | 0 (unlimited Idea-stage ventures and Idea Lab notebooks) | 1 | 50 | 50 | 1 GB |
| `launch` | 1,999 | 1 | 2 | 300 | 300 | 10 GB |
| `portfolio` | 5,999 | 3 (+1,500 each extra) | 10 | 900 | 300 | 50 GB |
| `group` | 17,999 | 10 (+1,200 each extra) | 30 | 3,000 | 300 | 200 GB |
Annual billing: 2 months free (configurable).
Definitions:
- **Billable venture** = stage `validation` or `live`. `idea`, `paused`, `archived` are free.
- **Seat** = an org member with any role except `viewer`. Client-portal users and contacts are never seats.
- **AI run** = one notebook chat answer, one Studio generation, one AI-worded proposal, or one AI briefing paragraph (each counted once, even if retried internally). Embedding and OCR jobs are not runs but are metered for cost monitoring.

### 2. Metering
```
usage_counter (org_id, metric CHECK IN ('ai_runs','storage_bytes','emails_sent','sources'), period_start date, value bigint, updated_at, PRIMARY KEY (org_id, metric, period_start))
usage_event (id, org_id, metric, delta bigint, ref_type, ref_id, created_at)   -- append-only, idempotent by (ref_type, ref_id, metric)
```
- AI runs incremented by `packages/ai` after a successful call (idempotent on message/output ID). Storage recomputed nightly from S3 inventory/object sizes per `org/{orgId}/` prefix plus DB estimates.
- Live counts (ventures, seats) computed on read.

### 3. Enforcement (clear, never punitive)
- Creating/moving a venture into `validation`/`live` beyond the plan → `PLAN_LIMIT_VENTURES` with an upgrade dialog (or "add extra venture" for plans that allow it).
- Inviting a non-viewer beyond seats → `PLAN_LIMIT_SEATS`.
- AI runs exhausted → AI features show "Monthly AI limit reached" with options: upgrade, buy an AI top-up (if enabled), or wait for reset date. **AI spend cap** (org setting, default ON) prevents any overage charge.
- **Never** block reading data, exporting data, accessing the ledger or receiving briefings because of plan limits or non-payment.
- Non-payment: grace period 7 days (banner) → then org becomes **read-only** for writes that are plan-gated (create/modify business data), but exports, reports and account settings remain available. Restoring payment restores access immediately.
- Downgrade: takes effect at the end of the billing period; if usage exceeds the new plan, the user must choose which ventures to pause (no automatic pausing without a choice; if no choice by period end, the most recently created extra ventures are paused and the owner is emailed).

### 4. Subscription billing (MBA's Razorpay)
- Use Razorpay **Plans + Subscriptions** for recurring billing and a Razorpay-hosted checkout/authentication flow; verify every API call, webhook event and mandate rule in Razorpay's official docs and link them in code. **Check the current RBI e-mandate rules for recurring card/UPI payments (amount limits that need additional authentication per debit and pre-debit notifications)** and document how plans above that limit are handled (e.g. per-debit authentication or annual invoice payment). Do not guess.
- Webhooks via the F11 webhook ingress pattern (separate internal connection owned by MBA, not any customer org) for subscription activated/charged/halted/cancelled and payment failed; idempotent.
- **Billing details** (owner): legal name, billing address with state, optional GSTIN (validated as in F06). Required before first paid charge.
- **MBA's own GST invoices** for every charge: gapless numbering per MBA legal entity per FY; supplier = MBA's entity (config); CGST+SGST when the customer's state equals MBA's state, IGST otherwise; SAC code and rate from config (have MBA's CA confirm); PDF stored and emailed; listed on the Billing page. (MBA's own books are outside this product.)
- Upgrades apply immediately (proration only if supported by the verified Razorpay flow; otherwise charge the difference via a one-time payment link and document); downgrades at period end; cancellation at period end with data kept (free plan limits then apply; nothing deleted).

### 5. Screens (org rail)
- **Usage** (Supabase-style): billing-cycle selector, meters grid (Billable ventures, Seats, AI runs, Storage, Emails sent) with used / included and a ring or bar; per-venture breakdown for AI runs and storage; "How billing works" link.
- **Billing**: Subscription plan card (plan, price, next charge date, change/cancel), **AI spend cap** toggle with explanation, Billing details, Payment method (managed via Razorpay), Upcoming charge estimate, Invoices list (number, date, amount incl. GST, status, PDF). Only owners can change billing; admins and accountants can view.
- Plan comparison page with clear definitions (billable venture, seat, AI run).

### 6. API
`GET /v1/orgs/{slug}/usage?period=`, `GET /v1/orgs/{slug}/billing`, `PUT …/billing/details`, `POST …/billing/checkout` (start subscription), `POST …/billing/change-plan`, `POST …/billing/cancel`, `PUT …/billing/ai-spend-cap`, `GET …/billing/invoices`, `GET …/billing/invoices/{id}/pdf`; webhook route for MBA's subscription events.

## Out of scope
USD/international billing, coupons/referrals, reseller/partner billing, usage-based overage charging beyond optional AI top-ups.

## Acceptance criteria
1. Moving a 2nd venture to `live` on `launch` returns `PLAN_LIMIT_VENTURES`; paused/idea ventures don't count.
2. Viewers don't consume seats; a 3rd non-viewer on `launch` returns `PLAN_LIMIT_SEATS`.
3. AI runs stop at the limit when the spend cap is on, with the reset date shown; counting is idempotent under retries.
4. Non-payment → after 7 days the org is read-only for gated writes, while exports, reports and briefings still work (e2e).
5. A charge for a customer in a different state than MBA's entity produces an IGST invoice; same state → CGST+SGST; numbering gapless (concurrency test).
6. Duplicate subscription webhooks don't create duplicate invoices.
7. Downgrade below current usage requires the owner to choose ventures to pause; nothing is deleted.
8. Only owners can change billing (403 for admin); accountants can view invoices.

## Tests
Unit (limit checks, plan maths, GST split, numbering), integration (metering idempotency, webhook handling with verified fixtures, read-only mode), e2e (upgrade/downgrade flows with Razorpay mocked; usage page).
