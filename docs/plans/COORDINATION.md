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

## Subscription choices

Codex is aligning subscription access, quote display and upgrade timing on `feat/shop-plan-fit`. No migration or change to existing mandates.

## Supplier review

Codex included linked supplier sticker validation at catalogue entry and checkout in the scan round-trip change (#135). No migration.

Codex connected shop and ERP records with a read-only reconciliation view on `feat/shop-reconciliation`. No migration.

Codex implemented read-only GSTR-2B exception review on `feat/erp-gst-review`. No migration.

## AWS infrastructure

Codex scaffolded [optional Vercel API access to Bedrock](../../infra/VERCEL-BEDROCK.md) on `feat/vercel-bedrock-cdk`. No deployment, application changes or migration.

## Migrations

| Number | Feature                | Status        |
| ------ | ---------------------- | ------------- |
| 0021   | Franchise sales        | live verified |
| 0022   | Stock count            | live verified |
| 0023   | Loyalty points         | live verified |
| 0024   | Shopper consent        | live verified |
| 0025   | Offline counter        | live verified |
| 0026   | Card and UPI payouts   | live verified |
| 0027   | Shopper privacy        | live verified |
| 0028   | One item list          | live verified |
| 0029   | Data breach register   | live verified |
| 0030   | Salespeople            | live verified |
| 0031   | Warehouse bins         | live verified |
| 0032   | E-invoice addresses    | live verified |
| 0033   | Connections            | live verified |
| 0034   | Payment links          | live verified |
| 0035   | WhatsApp messages      | live verified |
| 0036   | Shipments              | live verified |
| 0037   | Website sales in ERP   | live verified |
| 0038   | Billing counter in ERP | live verified |
| 0039   | Shared workspace       | live verified |
| 0040   | GST set-up and staff   | live verified |
| 0041   | ERP items on website   | live verified |
| 0042   | WhatsApp inbox         | live          |
| 0043   | party codes            | live          |
| 0044   | setup orders           | live          |
| 0045   | bill before stock      | live          |

## WhatsApp for every shop

Claude added [Connect with Facebook](../erp/whatsapp-connect.md) for WhatsApp on `feat/whatsapp-connect`. No migration. Claude added the Meta webhook and WhatsApp chats inbox on `feat/whatsapp-inbox`, migration `0042_erp_whatsapp_inbox` (live).

## Shop trial and manual

Codex connected the bilingual landing page to the sample shop tools and documented printer checks and assisted WhatsApp setup on `fix/trader-landing`. No migration.

Codex corrected narrow Hindi navigation and added English and Hindi phone checks for the trial button on `fix/compact-trial-nav`.

Codex added the 14-day sign-up path, [shop-specific Settings manual](../erp/shop-manual.md), isolated sample bill and comparison by task on `feat/trader-trial-guide`. No migration or new charges.

## Scheduled reports

Codex implemented opt-in daily POS exports on `feat/erp-daily-exports`. No migration.

Codex unified role-aware shop links across the workspace and console on `fix/shop-navigation`. No migration.

## In progress

Codex refined purchase costing, row photos, channel listing, product copy, multi-page input and print recovery in [#141](https://github.com/riya782007/mba/pull/141) from 6cdcbe9. No migration. An authorized pilot is still needed for the real AI provider, photo storage, public storefront, printer and scanner.

Codex added the [purchase worksheet](../erp/purchase-worksheet.md), article-only review, batch tools, local cropping, sticker layout preview and saved-row reprint in `feat/purchase-review-grid` on top of reader fixes #138. No migration or live AI calls. Test on physical stock before rollout.

Codex verified QR packets against printed artwork and checkout, added a usable width guard for printer rolls and stacked the thermal invoice header on `fix/scan-receipt-review`. No migration. Physical printer and scanner tests remain separate.

Codex added shortcuts for stock and reports, customer consent filtering and CSV checks on `fix/shop-report-review`. No migration.

Codex reviewed the five billing style steps on `fix/counter-billing-review`, based on #129 after #127 and #128. Scope is shop privacy, estimate safety, party import accuracy and compact bilingual controls. No new migration.

Codex is comparing Rungnna and Blythe Diva workflows and improving the ten-shop jewellery pilot on `feat/ten-shop-pilot`. Focus on label compatibility, staff and customer records, stock history, sharing and messaging. No migration claimed.

Codex implemented [automatic routing for bill reading and dashboard assistance](../erp/aws-assistance.md) on `feat/approved-shop-ai`. Existing Bedrock-only permissions stay unchanged until the owner approves external processing. No migration.

Codex fixed signed webhook routing and checks number ownership, shop isolation and customer drafts on `fix/whatsapp-inbox-isolation`. Tested with synthetic owners and local providers. No migration or usage meter changes. Verify live 0042, Meta onboarding and delivery separately. PR 118 counts do not determine charges.

Codex implemented the [store trial](../erp/store-trial.md) on `fix/store-pilot-labels`. Includes printer alignment and margin checks, interrupted carton runs, rack labels, reader diagnostics, ERP and catalogue layout, selected-shop plans and offline export tests. No migration. Real hardware, a second independent login, provider access and payment lifecycle checks remain open.

Codex implemented atomic offline receipts across browser tabs on `fix/erp-offline-queue`. No migration.

Codex implemented [AWS-only bill and dashboard assistance plus local shop checks](../erp/aws-assistance.md) on `feat/aws-erp-assistance`. No migration. Keep money, tax, stock and printing behind the existing reviews. Bedrock access, handwriting accuracy and printer hardware need pilot verification before release.

Codex stabilized supplier product identity across catalogue imports on `fix/catalogue-identity`. No migration.

| Item                                | Agent  | Branch                       |
| ----------------------------------- | ------ | ---------------------------- |
| Billing POS workspace implemented   | Codex  | `feat/pos-workspace`         |
| Command bar and report links        | Codex  | `feat/erp-command-bar`       |
| WhatsApp connect with Facebook      | Claude | `feat/whatsapp-connect`      |
| WhatsApp webhook and chats inbox    | Claude | `feat/whatsapp-inbox`        |
| Stockout-aware planning implemented | Codex  | `feat/erp-availability-plan` |
| Print labels from ERP items         | Claude | `feat/erp-print-labels`      |
| Data breach register (DPDP rule 7)  | Claude | `feat/erp-breach-register`   |

Codex has implemented keyboard line entry on `feat/erp-entry-keys`. The `fix/erp-line-focus` follow-up moves focus to quantity as soon as the selected row appears. No migration.

Codex implemented purchase review, packet barcodes and printer calibration on `feat/purchase-review-desk`. No migration.

Claude finished, all merged on 26 December 2026, no further migrations:
#91 bill photos read inline like rungnna (Bedrock in India is the reader once `AI_PROVIDER=bedrock`),
#92 free setup call, status colours, less scrolling on labels and the counter, first-letter search,
#93 Plan and billing page per shop, ERP plans priced and on the Plans page, ERP in the 14-day trial,
terms tick at checkout, and draft Terms, Privacy and Refund pages. Codex's POS workspace and purchase
desk work should build on the counter and labels changes in #92 rather than redo them.

Claude linked the shop's billing and label items to the ERP item master (#62, merged). Migration 0028 (one unique index) still needs to run on production.

Claude is adding label printing from ERP items and goods receipts on `feat/erp-print-labels`. It uses the Labels print queue (`print_job`, `counter_printer`). No migration.

Codex connected ERP and Catalogue to the selected Labels queue on `feat/shop-print-queue`. No migration.

## Lanes for what's next

Codex implemented marketplace stock simulation (test orders and spreadsheet snapshots) in `feat/erp-channel-stock`. No migration.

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

Verified through 0041 on Neon main (0028–0033 run 23 December 2026, 0034 on 24 December, 0035 to 0040 on 25 December, 0041 on 26 December with a backup branch first, each with the owner's approval). On 31 December a read-only journal check confirmed all 46 entries through 0045 in order. Files 0000–0002 and 0004–0008 match with CRLF line endings and the remaining hashes match the checkout directly. A subsequent read-only check confirmed 47 entries through 0046, including the exact 0046 file hash.

Codex stabilized bank statement fixture identity and verified the charge expense account on `test/erp-bank-fixture`. No migration.

Codex implemented simulated invoice registration recovery in `feat/erp-irp-recovery`. No provider calls or migration.

## AI reliability and usage

Codex is checking malformed replies, retries and accounting on `fix/reader-reliability`, based on the Vertex, diagnostics and Cloud Run work through e168e47. Global and shop-wide daily caps are reserved separately as migration 0047. Owner approval, a backup and an isolated rehearsal are required before applying it. Leave production settings and credentials untouched.
