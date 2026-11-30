# Decisions log

Append one entry per decision made while building (newest at the bottom). Product-level decisions also go into `01-master-context.md` §4 after the founder confirms.

| # | Date | Feature | Decision | Why | Alternatives considered | Decided by |
|---|---|---|---|---|---|---|
| 0 | 2026-11-29 | — | Prompt pack v1 adopted: India-first, AWS ap-south-1, MVP Blueprints agency + D2C, own double-entry ledger, proposals with risk tiers, email approvals via confirm-page (no GET actions). | See `01-master-context.md` §4 | See the MBA R&D report and App Structure plan | Founder |
| 1 | 2026-11-30 | F01 | Persist each ping as one operational receipt keyed by a digest of organization ID and idempotency key. Acknowledge the SQS delivery after the insert commits. | Concurrent deliveries and acknowledgement loss must both preserve one durable effect. | Process-memory deduplication loses receipts on restart. | F01 implementation |
| 2 | 2026-11-30 | F01 | Store the landing page theme in a cookie and serve English and Hindi through next-intl. | The server can render the chosen theme and language on reload. | A browser-only preference requires a second render. | F01 implementation |
