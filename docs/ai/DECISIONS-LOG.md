# Decisions log

Append one entry per decision made while building (newest at the bottom). Product-level decisions also go into `01-master-context.md` §4 after the founder confirms.

| # | Date | Feature | Decision | Why | Alternatives considered | Decided by |
|---|---|---|---|---|---|---|
| 0 | 2026-11-29 | — | Prompt pack v1 adopted: India-first, AWS ap-south-1, MVP Blueprints agency + D2C, own double-entry ledger, proposals with risk tiers, email approvals via confirm-page (no GET actions). | See `01-master-context.md` §4 | See the MBA R&D report and App Structure plan | Founder |
| 1 | 2026-11-30 | F01 | Persist each ping as one operational receipt keyed by a digest of organization ID and idempotency key. Acknowledge the SQS delivery after the insert commits. | Concurrent deliveries and acknowledgement loss must both preserve one durable effect. | Process-memory deduplication loses receipts on restart. | F01 implementation |
| 2 | 2026-11-30 | F01 | Store the landing page theme in a cookie and serve English and Hindi through next-intl. | The server can render the chosen theme and language on reload. | A browser-only preference requires a second render. | F01 implementation |
| 3 | 2026-12-01 | F02 | Preserve F01 receipt keys and timestamps in place, keep legacy rows without a tenant hidden, and enforce a tenant on new rows. | F01 retained a digest, so the originating organization cannot be recovered. | Guessing a tenant or removing existing receipts would compromise isolation or duplicate suppression. | F02 implementation |
| 4 | 2026-12-01 | F02 | Split integer minor units by largest remainder, breaking ties by original index. Use whole-number percentages in percentOf and integer ratios for fractional rates. | Allocations conserve every minor unit and remain deterministic for positive and negative amounts. | Floating point would lose precision on large balances. | F02 implementation |
| 5 | 2026-12-03 | F03 | Use Cognito managed login with a public authorization-code client, PKCE and encrypted server-issued session cookies. | Cognito owns the sign-in challenge UI. The application can check nonce, token audience, expiry and authentication age before creating an application session. | A custom OTP sign-in UI would duplicate identity-provider behavior. | F03 implementation |
| 6 | 2026-12-03 | F03 | Anonymize and detach accounts transactionally, then complete Cognito deletion with durable retries. The worker verifies the stored subject before deleting a directory identity. | Account deletion spans PostgreSQL and Cognito. An upstream outage must not restore an anonymized account or cause a subsequent identity to be deleted. | A single best-effort Cognito call leaves partial failures unresolved. | F03 implementation |
| 7 | 2026-12-03 | Infra | Host MBA on Vercel (compute, region bom1) and Supabase (Postgres 17, Auth, Storage, Queues, pg_cron) while the AWS account awaits service activation. Free tiers for dev; paid tiers need founder approval. See `03b-hosting-vercel-supabase.md`. | AWS services were not yet activated; the founder chose Vercel + Supabase to keep building. | Wait for AWS activation; Supabase Edge Functions for logic (rejected: harder to move back to AWS). | Founder |
| 8 | 2026-12-03 | AI | `@mba/ai` exposes one `AiProvider` (generate + 1024-dim embed). `AI_PROVIDER=fake` (default; offline, no data leaves the process) or `bedrock`. Bedrock defaults: text `in.anthropic.claude-haiku-4-5-20251001-v1:0` (India inference profile), embeddings `amazon.titan-embed-text-v2:0` in ap-south-1. Config refuses non-Indian regions or `global.`/`us.`/`apac.` profiles unless `AI_ALLOW_CROSS_REGION=true`. Every call enforces the org's `ai_access_level` before data leaves. On Vercel, credentials come from OIDC (`AWS_ROLE_ARN`), never stored keys. | Master context D9 and rules 15–16; Bedrock usable from Vercel once the AWS account is activated. | Calling Bedrock directly from features; long-lived IAM access keys in Vercel env (rejected). | Founder |
| 9 | 2026-12-03 | Infra | Hybrid hosting: Vercel + Supabase (free tiers) for app and database; AWS only for Bedrock AI, SES email and S3 files via CloudFormation stack `mba-dev-hybrid` and role `mba-dev-vercel` (Vercel OIDC, production and preview of `mba-web`, least privilege). Account-wide budget guard $15/month. Full AWS CDK deploy deferred. | Founder asked to minimise cost: full AWS dev costs ~$110–200/month against $180 credit, while the hybrid has no idle charges. | Full AWS dev (deferred until revenue); Vercel + Supabase only (no Bedrock/SES). | Founder |
| 10 | 2026-12-03 | Infra | Keep **Cognito** (F03 as built) for sign-in instead of Supabase Auth. Its user pool, managed login domain and web client live in the hybrid auth stack `mba-dev-auth`. Supersedes the auth row of #7/03b. | The AWS account was verified after #7, and Cognito Essentials has no idle cost. Keeping it preserves the reviewed F03 implementation. | Rewriting F03 on Supabase Auth (rejected: duplicate work, no cost benefit). | Founder |
| 11 | 2026-12-03 | F03 | Run delayed Cognito deletions in a separate Mumbai Vercel worker function called by Supabase Cron. Grant its production OIDC identity two admin operations on the dev pool. | An interrupted deletion needs a retry after the user has signed out. The API and web can operate with user-scoped permissions. | The AWS deployment uses the same reconciliation logic in its ECS worker. | F03 implementation |

## 2026-12-06 — Pivot to CEO
- Product renamed CEO: shop software for artificial/imitation jewellery traders, built from the best of Rungnna (labels, AI bill reader, companies), Blythe Diva/Yogendra (billing, sales, menu, websites) and Aggarwal (box QR, counter speed, Hindi).
- F04–F18 superseded by `docs/ceo/features/C00–C14`, built strictly in that order.
- Third AI key is Groq. Cognito stays for sign-in. Websites: one multi-tenant storefront on Vercel Pro with the Vercel domains API.
- No WhatsApp integration and no promises of unbuilt features to vendors. No hidden or reduced amounts anywhere.
- Billing (C06) combines the best of all three apps; all document types incl. cash memo on by default for every shop (owner, 6 Dec 2026). UI quality bar: see `docs/ceo/06-design.md`.

## 2026-12-12 — New Era Jewels: three paid features
- Build order is now P0 (plans, locks, Razorpay, owner console) → P1 AI Labels (port Rungnna) → P2 Billing POS (port Blythe Diva) → P3 Catalogue/inventory/stock (port Blythe Diva); websites later.
- Prices per shop per month + GST: Labels ₹2,000; Labels+Billing ₹5,000; all three ₹8,000; website add-on ₹2,000/mo + ₹15,000 build.
- One stock core built in P1; plans only lock screens and endpoints.
- Codex builds, Claude specifies and reviews (docs/nej/WORK-SPLIT.md).

## 2026-12-12 — P0 owner approval

- Newvora operators provision platform admins manually against a verified Cognito-backed account. Shop seats never imply platform access. Staff and the relevant shop owner may start checkout.
- Default trial is 14 days across the three core features without a mandate. Website retail and trade share one build fee and monthly add-on. Require paid build before website subscription.
- Pending preserves existing access. Halted gives seven days. Cancellation, completion and pause retain paid time. Keep overlapping grants independent.
- Prevent overlapping manual and provider periods. Use provider proration for supported upgrades and cycle-end downgrades. If the mandate cannot be updated, require a new mandate after reconciling the old one. Never automatically open a second mandate.
- P0 tests the feature boundary. P1–P3 must bind actual endpoints, server actions, menus and authorized historical reads/exports as they land.

## 2026-12-12 — P1 owner approval

- Preserve supplier-printed and manually confirmed selling rates to the paise. Apply rounding only to calculated prices. New coded costs preserve paise.
- Match a missing article by shop, supplier, normalized item, colour and exact purchase rate. Retain ordered, separate lines and serials. Keep supplier articles verbatim.
- Store integer pieces, confirmed pack conversions, exact line totals and allocation remainders. Existing pieces and existing packets are distinct units.
- Default to shop owners only. Delegate read, save, print, design and cost visibility independently per shop role. Both purchase read and save require cost visibility.
- Require explicit external processing consent and approved deployment settings. Meter every provider attempt, including retries. Allow 30 per trial and a configurable paid allowance. Try OpenAI, Gemini, then Groq.

## 2026-12-13 — P2 owner approval

The owner approved all six [P2 decisions](../plans/P2.md#decisions-needed-before-implementation). Keep issued documents immutable and link replacements. Default GST counter prices to inclusive with explicit exclusive pricing and one final round-off. Reject shortages and keep offline sales provisional. Record payments against named shop accounts and confirm advances. Cap returns by delivered line, reconcile GST, and prevent duplicate credit or payout. Default billing actions to the owner, grant staff actions separately and verify label prices against tenant history.

## 2026-12-13 — P3 owner approval

The owner approved all four [P3 decisions](../plans/P3.md#decisions-needed-before-implementation). Physical counts include holds. Reverse only traceable available pieces and their goods value. Record explicit supplier payments and credits without automatic refunds. Delegate actions independently and provide basic barcodes without AI Labels. Use editable shop pricing with Yogendra source defaults.

## 2026-12-13 — P4 owner approval

The owner approved all five [P4 decisions](../plans/P4.md#decisions-needed-before-implementation). Use inclusive tax where applicable, editable ₹80 shipping and ₹3,000 trade minimum, prepaid retail on the shop's keys and owner-issued refunds. Deduct stock and post the exact paid bill once on acceptance, including website-only access to that operation. Owners opt into publishing and manage sites. Trade accepts quotes from approved dealers and supports read-only signed shares.
