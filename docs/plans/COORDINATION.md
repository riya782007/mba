# Working together on the ERP (Claude and Codex)

Two coding agents build this repo for the same owner. Read this file before
starting a new piece of work, and update it in the same pull request when you
start or finish one.

## Rules

1. **One feature per branch and pull request.** Branch from the latest `main`.
   Merge `main` into your branch before asking for review; never rewrite the
   other agent's branch.
2. **Claim before you start.** Add your item under "In progress" with your
   name and branch. Don't start an item someone else has claimed.
3. **Migrations are numbered once.** Take the next free number from the list
   below and write it here in your first commit. Migrations apply by their
   journal `when`, so each new one needs a later `when` than the last.
4. **Shared files are append-only where possible:** `packages/erp-core/src/index.ts`,
   `docs/erp/README.md`, `apps/web/e2e/fixtures/identity-server.mjs`,
   `apps/web/e2e/erp.spec.ts`, `packages/contracts/src/erp.ts`. Add your block
   at the end of the relevant list so merges stay simple.
5. **Live database changes are the owner's step.** Neither agent runs
   migrations on production. List each one under "Waiting on the owner".
6. **Money and tax stay deterministic.** AI suggests; rules in
   `@mba/erp-core` compute and post.

## Supplier review

Codex implemented read-only GSTR-2B exception review on `feat/erp-gst-review`. No migration.

## Migrations

| Number | Feature                | Status                           |
| ------ | ---------------------- | -------------------------------- |
| 0021   | Franchise sales        | live verified                    |
| 0022   | Stock count            | live verified                    |
| 0023   | Loyalty points         | live verified                    |
| 0024   | Shopper consent        | live verified                    |
| 0025   | Offline counter        | live verified                    |
| 0026   | Card and UPI payouts   | live verified                    |
| 0027   | Shopper privacy        | live verified                    |
| 0028   | One item list          | live verified                    |
| 0029   | Data breach register   | live verified                    |
| 0030   | Salespeople            | live verified                    |
| 0031   | Warehouse bins         | live verified                    |
| 0032   | E-invoice addresses    | Claude, `feat/erp-einvoice-json` |
| 0033   | Connections            | Claude, `feat/erp-connections`   |
| 0034   | Payment links          | Claude, `feat/erp-payment-links` |
| 0035   | WhatsApp messages      | Claude, `feat/erp-whatsapp-send` |
| 0036   | Shipments              | Claude, `feat/erp-shiprocket`    |
| 0037   | Website sales in ERP   | Claude, `feat/erp-channel-sales` |
| 0038   | Billing counter in ERP | Claude, `feat/erp-billing-sales` |
| 0039   | next free              |                                  |

## Scheduled reports

Codex implemented opt-in daily POS exports on `feat/erp-daily-exports`. No migration.

## In progress

| Item                                | Agent  | Branch                       |
| ----------------------------------- | ------ | ---------------------------- |
| Command bar and report links        | Codex  | `feat/erp-command-bar`       |
| Stockout-aware planning implemented | Codex  | `feat/erp-availability-plan` |
| Print labels from ERP items         | Claude | `feat/erp-print-labels`      |
| Data breach register (DPDP rule 7)  | Claude | `feat/erp-breach-register`   |

Codex has implemented keyboard line entry on `feat/erp-entry-keys`.

Claude linked the shop's billing and label items to the ERP item master (#62, merged). Migration 0028 (one unique index) still needs to run on production.

Claude is adding label printing from ERP items and goods receipts on `feat/erp-print-labels`. It uses the Labels print queue (`print_job`, `counter_printer`). No migration.

## Lanes for what's next

Codex implemented a synthetic provider test lab in `feat/erp-integration-lab`. It has no live connections or migrations.

Proposed split, so the two agents rarely touch the same screens. The owner
can change it.

**Claude:** store counter and customers, and the rules behind them.

- Shopper consent record for India's DPDP rules (notice, marketing consent,
  erasure that keeps GST invoices).
- Offline counter: bills queue in the browser when the internet drops and
  post once it returns (client references already make resends safe).
- UPI and card charges (MDR) in the day end, so bank credits match sales.

**Codex:** reports, dashboards and back-office speed.

- Ctrl+K command bar and links that keep report filters in the address.
- Keyboard-first entry grids for purchase and sales documents.
- Search that stays fast with 50,000+ items. Codex implemented this in `perf/erp-catalog-search`.

**Needs the owner first:** e-invoice and e-way bill (a GSP account), marketplace
orders (seller API access), WhatsApp messages (a WhatsApp Business account).

## Production status

Verified through 0037 on Neon main (0028–0033 run 23 December 2026, 0034 on 24 December, 0035, 0036 and 0037 on 25 December, each with the owner's approval). 0038 is on `feat/erp-billing-sales`; the next free number is 0039.

Codex stabilized bank statement fixture identity and verified the charge expense account on `test/erp-bank-fixture`. No migration.

Codex implemented simulated invoice registration recovery in `feat/erp-irp-recovery`. No provider calls or migration.
