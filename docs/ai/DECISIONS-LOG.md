# Decisions log

Append one entry per decision made while building (newest at the bottom). Product-level decisions also go into `01-master-context.md` §4 after the founder confirms.

| # | Date | Feature | Decision | Why | Alternatives considered | Decided by |
|---|---|---|---|---|---|---|
| 0 | 2026-11-29 | — | Prompt pack v1 adopted: India-first, AWS ap-south-1, MVP Blueprints agency + D2C, own double-entry ledger, proposals with risk tiers, email approvals via confirm-page (no GET actions). | See `01-master-context.md` §4 | See the MBA R&D report and App Structure plan | Founder |
| 1 | 2026-11-30 | F01 | Persist each ping as one operational receipt keyed by a digest of organization ID and idempotency key. Acknowledge the SQS delivery after the insert commits. | Concurrent deliveries and acknowledgement loss must both preserve one durable effect. | Process-memory deduplication loses receipts on restart. | F01 implementation |
| 2 | 2026-11-30 | F01 | Store the landing page theme in a cookie and serve English and Hindi through next-intl. | The server can render the chosen theme and language on reload. | A browser-only preference requires a second render. | F01 implementation |
| 3 | 2026-12-01 | F02 | Preserve F01 receipt keys and timestamps in place, keep legacy rows without a tenant hidden, and enforce a tenant on new rows. | F01 retained a digest, so the originating organization cannot be recovered. | Guessing a tenant or removing existing receipts would compromise isolation or duplicate suppression. | F02 implementation |
| 4 | 2026-12-01 | F02 | Split integer minor units by largest remainder, breaking ties by original index. Use whole-number percentages in percentOf and integer ratios for fractional rates. | Allocations conserve every minor unit and remain deterministic for positive and negative amounts. | Floating point would lose precision on large balances. | F02 implementation |
| 5 | 2026-12-03 | Infra | Host MBA on Vercel (compute, region bom1) and Supabase (Postgres 17, Auth, Storage, Queues, pg_cron) while the AWS account awaits service activation. Free tiers for dev; paid tiers need founder approval. See `03b-hosting-vercel-supabase.md`. | AWS services were not yet activated; the founder chose Vercel + Supabase to keep building. | Wait for AWS activation; Supabase Edge Functions for logic (rejected: harder to move back to AWS). | Founder |
