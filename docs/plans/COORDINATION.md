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

## Migrations

| Number | Feature              | Status                     |
| ------ | -------------------- | -------------------------- |
| 0021   | Franchise sales      | merged, live not confirmed |
| 0022   | Stock count          | merged, live not confirmed |
| 0023   | Loyalty points       | merged, live not confirmed |
| 0024   | Shopper consent      | merged, live not confirmed |
| 0025   | Offline counter      | merged, live not confirmed |
| 0026   | Card and UPI payouts | claimed by Claude          |
| 0027   | Shopper privacy      | claimed by Claude          |
| 0028   | next free            |                            |

## Scheduled reports

Codex implemented opt-in daily POS exports on `feat/erp-daily-exports`. No migration.

## In progress

| Item                 | Agent  | Branch                 |
| -------------------- | ------ | ---------------------- |
| Card and UPI payouts | Claude | `feat/erp-settlements` |
| Shopper privacy      | Claude | `feat/erp-privacy`     |

## Lanes for what's next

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
- Search that stays fast with 50,000+ items.

**Needs the owner first:** e-invoice and e-way bill (a GSP account), marketplace
orders (seller API access), WhatsApp messages (a WhatsApp Business account).

## Waiting on the owner

- Run migrations 0021 to 0025 on the live database, in order (0026 and 0027 once those branches merge).
