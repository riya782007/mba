# C03 — Onboarding: sign up → plan and payment → five questions → your software

**Depends on:** C02. **Read:** `docs/ceo/02-menu-and-onboarding.md` §3–4, `docs/ai/features/F11-integrations-razorpay.md` and `F18-usage-plans-billing.md` (reuse their Razorpay and usage-metering design where it fits; CEO's plans replace theirs).

## Goal

A shop owner goes from the landing page to a working, personalised menu in under 5 minutes, paying (or starting a trial) on the way.

## Scope

1. **Wizard** at `/start` with steps saved server-side (`onboarding_state`: org, step, answers json). Closing and returning resumes. Every step has Back.
2. **Plan & payment**: plan cards from `plan` table (Free, Basic, Pro, Business; monthly and yearly; limits json: users, counters, stickers/month, AI reads/month, websites, companies). Razorpay Subscriptions on Newvora's Razorpay account: create customer + subscription with a 14-day trial (`start_at`), open Checkout (UPI AutoPay / card). Webhooks `subscription.activated|charged|pending|halted|cancelled|completed` (verify signature, idempotent by event id) update `shop_subscription`. Yearly Business (> ₹15,000) offers card/netbanking only. Free skips payment.
3. **Shop basics** screen (name, market/city, phone, GST yes/no, GSTIN with checksum + state code, logo optional).
4. **Five question cards** + optional "current software" card, as config (`onboarding_questions.ts`) so the Explain.ai-inspired layout can change later. Each answer maps to: feature flags (C01), document defaults (C04), label template defaults (C07), units (C05), preset roles/counter PIN mode (C10), website flags (C14).
5. **Printer check** step (skippable): print a test sticker using the default template (uses C07's renderer once it exists; until then, a browser-print test page).
6. **First-run dashboard** with the "Get started" checklist (add designs or import, print labels, first bill, add staff), each item ticked by real events.
7. **Plan limits enforced** server-side (`assertWithinPlan`), with a friendly upgrade sheet. Grace: failed renewal → 7 days → read-only; data never deleted; export always allowed.
8. Settings › Plan & payment: current plan, next charge, invoices (Razorpay), upgrade now / downgrade at period end, cancel.

## Acceptance

- e2e: new owner → Free plan → answers (wholesale, QR, PCS+DOZEN, 2–5 people, no website) → menu shows Billing, Labels, Stock, People, Reports, Settings, Roles; no Website.
- e2e with Razorpay **test mode**: Pro trial subscription created; webhook `subscription.activated` marks shop Pro; replayed webhook is a no-op.
- Plan limit: Free shop's 201st sticker in a month returns `plan_limit` and shows the upgrade sheet.
- Resume: closing at question 3 and signing in again lands on question 3 with earlier answers kept.

## Out of scope

Website domains (C14), data import (later feature), Explain.ai visual refresh (after the owner shares the reference).
