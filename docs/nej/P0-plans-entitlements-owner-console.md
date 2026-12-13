# P0 — Plans, feature locks, Razorpay subscriptions, owner console

**Depends on:** F01–F03 (merged). **Read:** `docs/nej/README.md`, `docs/ai/02-architecture-and-conventions.md`, `docs/ai/04-agent-workflow.md`.

## Goal

Each shop can open only what it has paid for (or what the owner granted). The owner (Riya / Newvora staff) controls every shop from one console.

## 1. Feature locks

- `feature` enum: `ai_labels`, `billing`, `catalogue_stock`, `website_retail`, `website_trade`.
- `shop_entitlement` (org_id, feature, source `plan`|`grant`|`trial`, starts_at, ends_at, granted_by, note). A feature is ON when any non-expired row exists.
- `assertFeature(ctx, feature)` on every API endpoint and server action of P1–P3; returns 402 `feature_locked` with the plan that unlocks it. Menu, search and dashboard hide locked features; a locked page shows a friendly "Unlock" card (never a crash).
- Plan bundles: `labels` → ai_labels; `labels_billing` → ai_labels + billing; `combo` → all three. Website add-on adds website_retail/website_trade.

## 2. Plans and payments (Razorpay, Newvora's account)

- `plan` table seeded: Labels ₹2,000/mo, Labels+Billing ₹5,000/mo, Combo ₹8,000/mo, Website add-on ₹2,000/mo; website build fee ₹15,000 one-time. Prices exclude 18% GST; store paise; owner can edit prices in the console (affects new subscriptions only).
- Razorpay **Subscriptions** for monthly plans (UPI AutoPay or card; all amounts are under ₹15,000 incl. GST, so UPI AutoPay works). Razorpay **Payment Link / Order** for the ₹15,000 website build fee.
- Server-only keys `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` (the owner adds them in Vercel; never in code).
- Webhook `/api/webhooks/razorpay`: verify signature; idempotent by event id (`razorpay_event` table); handle `subscription.activated|charged|pending|halted|cancelled|completed`, `payment_link.paid`. On charged → extend entitlement to period end + 3 days grace. On halted → 7 days grace, then features lock (read-only access to past bills/stock always stays; export always allowed).
- Upgrade/downgrade: change subscription plan at period end (downgrade) or now with proration (upgrade).
- Trials: owner sets trial days per shop (default 14); trial = `shop_entitlement` rows with source `trial`; reminder banners at 3 days and 1 day left.

## 3. Owner console (`/console`, Newvora staff only)

Separate role `platform_admin` (not a shop role). Pages:

1. **Shops**: list with plan, status (trial/active/grace/locked), trial end, MRR, last activity, bills this month, stickers this month, AI reads this month.
2. **Shop detail**: grant/revoke a feature with an end date and note (e.g. "free for Diwali demo"), extend trial, change plan, pause, add a manual payment (cash/bank transfer) that activates a period, impersonate in read-only "view as shop" mode (audited).
3. **Plans & prices**.
4. **Payments**: Razorpay events and invoices per shop; failed charges.
5. **Usage & AI cost**: AI calls per shop per provider with cost; stickers printed; storage.
6. **Leads** (for the CP sales push): shop name, area, phone, status (called / meeting / trial / paying / lost), next follow-up, notes.
   Every console action is audited (who, when, before → after).

## Acceptance

- Table-driven test: for each plan, each P1–P3 endpoint allows/locks correctly; locked returns 402.
- Razorpay test mode e2e: create subscription → webhook activated → features on; replayed webhook = no-op; halted → grace → locked; payment link paid → website build marked paid.
- Console grant with end date turns a feature on immediately and off after the end date (job test).
- No shop user can reach `/console` (API + UI tests).
