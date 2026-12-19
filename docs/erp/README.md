# Newvora Retail ERP — a Ginesys One–class ERP (working name)

**Who it is for:** apparel, footwear and lifestyle chains, distributors and manufacturers
who need Ginesys-level depth but find its premium plans too expensive.

**Price:** ₹10,000/month (₹1,14,000/year) on its own, or ₹12,000/month (₹1,20,000/year)
with the rest of Newvora (AI labels, billing, catalogue, websites). Ginesys's published entry
points for comparison: Retail ERP ₹14,000/month for 2 users, POS + ERP ₹21,000–22,000/month,
annual commitment, no free trial. We offer a trial.

**What "same as Ginesys" means here.** Ginesys is closed-source and its name is a trademark.
We rebuild the documented behaviour: the nine modules, the menu tree, the documents, the
controls and the algorithms in `Genesys ERP Complete System Analysis`. We do not copy their
code, name, logos or screens.

## Two corrections to the research document

The research document has two statutory rules that are out of date. The engine uses the current ones:

| Rule                    | Document says             | Law today                                                                          |
| ----------------------- | ------------------------- | ---------------------------------------------------------------------------------- |
| Apparel GST (HSN 61/62) | 5% up to ₹1,000, else 12% | 5% up to ₹2,500 per piece, else 18% (from 22 Sep 2025)                             |
| E-way bill validity     | 1 day per 100 km          | 1 day per 200 km; 20 km for over-dimensional cargo (Rule 138(10), from 1 Jan 2021) |

Tax rates are dated data (`RateRule` in `@mba/erp-core`), never hard-coded in screens, so the
next GST Council change is a data update.

## Architecture decisions

Ginesys keeps its ledger and stock in one transactional core and puts the edges on Kafka.
We do the same with a cheaper stack:

- **Core of record:** the existing Postgres (Neon) with `org_id` + RLS. A shop tenant is
  one _company account_; inside it live **Organization Units** (each GSTIN / legal entity)
  and **Sites** (HO, warehouse, DC, COCO store, FOFO store, SIS counter, unmanaged site).
- **Every money and stock rule lives in `@mba/erp-core`** (pure, tested). API handlers and
  Postgres functions only load data, call the engine and write results in one transaction.
- **Event spine without Kafka:** a transactional _outbox_ table written in the same
  transaction as the document, drained by `apps/worker`. Same isolation (a slow marketplace or
  SMS never blocks the counter) at a fraction of the cost. Kafka/MSK only if one tenant
  exceeds ~200 documents/second.
- **AWS (Mumbai) does the heavy, scheduled work:** SQS + the worker container for Final COGS
  runs, period closure, Excel imports, report exports and scheduled report emails; S3 for
  documents and exports; EventBridge Scheduler for month-end jobs. Web and API stay on Vercel.
- **Offline POS** reuses the existing billing PWA (IndexedDB queue + idempotent sync),
  matching GPOS's offline-first behaviour.

## Engines already built (`packages/erp-core`)

| Ginesys algorithm (doc §)                     | Module                   | Notes                                                                                 |
| --------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------- |
| 1. FIFO + Provisional/Final COGS              | `fifo.ts`                | Value-conserving layers; backdated receipts and late costs restated; variance journal |
| 2. BOM shrinkage, landing cost, projected RSP | `production.ts`          | Multi-level explosion, rounds up, markup or margin pricing                            |
| 3. B2B price list priority                    | `pricelist.ts`           | Fixed / markup / markdown on RSP or WSP; conflicts caught when saved                  |
| 4. Slab + Buy/Get promotions, exchange parity | `promotions.ts`          | Discount spread exact to the paisa per line (keeps HSN taxable bases right)           |
| 5. GST split, EWB, GSTR-2B                    | `gst.ts`, `reconcile.ts` | GSTIN check digit, dated HSN bands, MRP-inclusive back-calculation, 180/360-day rules |
| 6. Till-to-bank + MDR                         | `reconcile.ts`           | Cash and digital settlement variance                                                  |
| Double-entry posting                          | `journal.ts`             | Sale, GRC, purchase invoice (rate difference + TDS), COGS variance; never unbalanced  |

Units everywhere: money in integer paise, quantity in integer thousandths, rates in basis points.

## Build order

Each phase ships behind the `erp` entitlement and is usable on its own.

| Phase                              | Ginesys module         | Scope                                                                                                                                                                                                         | Why this order                            |
| ---------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| **E0 Foundation** ✅ #15           | Admin                  | Organization Units (GSTIN), Sites (HO/WH/DC/COCO/FOFO/SIS), style × size × colour item matrix with HSN, numbering series, roles + maker-checker, post/un-post rights, period locks, Excel import with dry run | Everything references these               |
| **E1 Stock & procurement** ✅ #16  | Procurement, Inventory | Vendors, vendor price lists, PO, GRC (incl. alternate item), purchase invoice/return, debit/credit notes, FIFO layer table, transfer out/in, stock book                                                       | Stock and cost must be right before money |
| **E2 Finance** ✅ #17              | Finance                | Chart of accounts, auto-posting from every document, vouchers, TDS, BRS, ledgers, P&L, balance sheet, period closure, Final COGS job on AWS                                                                   | Buyers switch only when accounts close    |
| **E3 Retail management** ✅ #18    | Retail Mgmt, POS       | Master policy per site, store security, MOP/reason masters, petty cash heads, promotions with HQ test mode and cluster allocation, reference-bill exchange, day-end settlement, till-to-bank                  | Multi-store chains are the target buyer   |
| **E4 Sales & distribution** ✅ #19 | S&D                    | Customers, price lists, credit limits, SO → picklist → challan → invoice, sale of service invoice, secondary sales (SIS)                                                                                      | Distributors and franchisees              |
| **E5 GST compliance**              | EaseMyGST              | GSTR-1/3B data, 2B reconciliation workbench, e-invoice (IRN) and e-way bill through a licensed GST provider                                                                                                   | Needs a GSP partner account               |
| **E6 Production**                  | Production             | Cost sheet, BOM versions, route groups, process rates, job orders and cancellation, jobber issue/receipt, wastage, landing cost                                                                               | Manufacturers                             |
| **E7 Reports & channels**          | BI, OMS                | Register / express / cross-tab reports, scheduled emails, dashboards; marketplace OMS last                                                                                                                    | Marketplace APIs need seller approvals    |

## Needs from the owner (not code)

1. **GST provider (GSP/ASP) account** for e-invoice and e-way bill APIs (E5).
2. **Marketplace developer access** (Amazon, Flipkart, Myntra, Shopify) for OMS (E7).
3. **Card/UPI terminal partner** (Pine Labs, Ezetap, Paytm) if stores want integrated EDC.
4. **AWS connector signed in again** so the worker, queues and buckets can be created.

## Rules for whoever writes the modules (Antigravity, Codex or Claude)

1. Work on a branch and open a pull request. Never push to `main`: it deploys to production.
2. Every amount, quantity, tax, discount, cost or journal comes from `@mba/erp-core`.
   If the engine lacks a rule, add it there with tests first.
3. One document = one Postgres transaction: document rows, stock layers, journal lines and
   outbox event together, or nothing.
4. Migrations are additive and must be run on production before the PR deploys.
5. Each phase lists its menu paths (mirroring the Ginesys tree in the research doc), its
   documents, and an acceptance test per control (maker-checker, period lock, negative stock).
6. Run the database integration tests locally (`MBA_TEST_POSTGRES=local`) before asking for review.

## Status notes

- **E0 (PR #15):** Excel import with dry run and fine-grained post/un-post rights are deferred to E2, where vouchers make them meaningful. Roles today: owner and admin write; only the owner reopens a period.
- **E1 (PR #16):** vendors, purchase orders (maker-checker: an admin cannot approve their own PO, the owner can), goods receipts against a PO or direct, intra-entity transfers with shortages, FIFO cost layers and the signed movement ledger, stock book. Every document writes an outbox event so E2 can post its journals, including for documents posted before finance existed. Moved to E2 because they post to accounts: purchase invoice, purchase return, debit/credit notes, vendor price lists, alternate-item receipt. Negative stock stays blocked until E3 (POS) brings deficit settlement through the final COGS run.
- **E2 (PR #17):** chart of accounts (19 system accounts + your own), journals that are insert-only and balanced at commit (deferred database trigger), automatic entries for goods receipts and transfers (with goods-in-transit and shortage accounts) posted in the same transaction, a one-click backfill of everything posted before finance was on, vendor bills against goods receipts (GST per HSN and state, TDS, duplicate-bill guard, purchase price variance), vendor payments, journal vouchers with reversal, trial balance with profit and balance-sheet totals, and account/vendor ledgers. `erp_inventory_gap()` proves the Inventory account equals the stock book. Still to come in finance: purchase returns and debit/credit notes, bank reconciliation, GSTR-1/3B data, TDS returns, period closing entries and the final COGS run (with POS sales in E3).
- **E3 (PR #18):** promotions (slab and buy/get pools by style, percent or amount, priority order, a line takes one promotion, HQ test mode applied only to simulations, allocation to chosen stores, go live / stop), the billing counter (scan or search, live server pricing, manual discount capped by the store policy, GST back-calculated per line from the MRP-inclusive price with CGST = SGST exactly, rupee rounding, split tenders limited to the store's payment modes, change, idempotent bills for offline resend), returns and exchanges against a reference bill from any store of the same GST entity (reason required, proportional value so a fully returned line nets to zero, same-article exchange at the paid price), negative stock where the store allows it (the shortfall is costed by the next receipt at that store), store day open / petty cash / close with expected cash, counted cash, bank deposit, float and a variance that needs a note. Journals: tenders to cash, card/UPI settlements, gift vouchers or customer receivables; sales, output GST, rounding, COGS and inventory; petty expenses; cash to bank and cash short/excess. Store security: cashiers (member) and managers bill, managers close the day, the rest is owner/admin. Still open for later phases: gift voucher issue, loyalty, per-user store restriction, card/UPI terminal integration (needs a partner).
- **E4 (PR #19):** customers (GSTIN or state, credit limit and days, price list), B2B price lists (fixed, markup or markdown on RSP/WSP; conflicts refused on save), sales orders priced from the customer's list with exclusive GST, credit hold when outstanding + open orders + this order exceed the limit (owner/admin release), pick list per order, delivery challans that move stock at FIFO cost (COGS posted at dispatch), one GST invoice for one or more challans (CGST+SGST or IGST by place of supply, rupee rounding, due date from credit days, e-way bill flag above ₹50,000), service invoices with SAC and rate, customer receipts into cash/bank, credit notes against invoice lines (proportional, stock back at cost), and a customer sub-ledger (receivable locked to documents). Secondary sales for shop-in-shop counters and the e-invoice IRN (needs a GSP) are left for E5.
- **E5 (PR #20):** GSTR-1 prepared from invoices, store bills and credit notes (4A B2B, 5 B2C large above ₹1 lakh inter-state from 1 Aug 2024, 7 B2C small by place of supply and rate, 9B credit notes, 12 HSN summary split B2B/B2C, 13 documents issued) with CSV downloads; GSTR-3B (3.1(a) outward, 4(A)(5) credit from vendor bills, set-off in the legal order of Sections 49/49A/49B and Rule 88A, cash to pay); GSTR-2B reconciliation from the portal's JSON file (or a CSV) with fuzzy invoice-number matching. Filing, e-invoice IRN and e-way bill generation through the government APIs need a GSP account and are not part of this PR.
- **E6 (PR #21):** versioned bills of materials (per-piece quantity with wastage %, job charge per piece), job orders to job workers with the material requirement rounded up, material issue capped at the requirement (FIFO cost, held in "Material at job workers"), material returns at the average issue cost, finished goods received at landed cost (share of material + job charges payable to the job worker), cancellation of pending pieces (requirement shrinks by the BOM), and closure that writes off material not returned as production wastage. Multi-process routes and in-house processes stay in the engine for a later screen; the cost sheet has its own screen (see below).
- **E7 (PR #22):** sales register with cost and margin (store bills + invoices − credit notes) by day, month, store, style, brand or category with CSV; store × month cross-tab; stock ageing (0–30 … 180+ days, by style, store, brand or category); customer and vendor dues ageing with receipts, credit notes and payments applied oldest first; profit & loss for a period and the balance sheet to date (always balances). Still to come: marketplace order management (needs seller API access), scheduled report emails, purchase returns and debit notes, bank reconciliation, year-end closing entries and the final COGS job on AWS.
- **E8 (PR #23):** vendor bill lines are now kept, so goods can go back on a **debit note** (billed value comes off the vendor, input GST reversed, TDS share returned, stock out at FIFO, the gap to price variance); **bank reconciliation** (statement CSV import that ignores re-imports, auto-matching by amount within 7 days with UTR/cheque preference, manual match and unmatch, booking charges or interest straight from the statement, and the reconciliation statement); **year-end closing** (income and expense to retained earnings, the year locked for accounts and stock, owner only, once).
- **E9 (PR #24):** gift vouchers sold at the counter (cash, card or UPI; no GST at sale, as GST is charged on the goods when the voucher is redeemed; random 12-character codes; expiry), redeemed as a tender with the code (balance and expiry checked, locked per voucher, never used for refunds), voucher cash counted in the day-end; store access for staff (a cashier or manager ticked for some stores can bill and run the day only there; owner/admin assign it).
- **E10 (PR #25):** item master import from Excel, with a dry run. Save the sheet as CSV or paste copied cells; one row per size × colour (style code, size, colour and MRP required; name and HSN on at least one row of a new style; RSP defaults to MRP and WSP to RSP). Common column names from other software are recognised. The server checks every row (codes, HSN, unit, prices WSP ≤ RSP ≤ MRP, duplicate rows, SKU clashes, barcodes already in use, Excel's 8.9E+12 barcodes) and lists every problem at once; Import is offered only when nothing is wrong, and writes everything in one transaction. Existing styles and items are never changed by an import. Owner/admin only, dry runs included. Up to 1,000 rows per file. Rules in `@mba/erp-core` (`import.ts`). Still to come: opening stock import (needs the account the opening value is credited to), and reading .xlsx directly.
- **E11 (PR #26):** vendor price lists. Owner or admin sets a vendor's agreed purchase rate (before GST) for a whole style or for one SKU, from a date; rates are insert-only, so a change is a new rate from a later date and every order can be traced to its rate. An SKU rate beats a style rate; the rate in force on the order date applies. Purchase orders fill the list rate when an item is added, a line sent without a rate takes it (or is refused with `RATE_REQUIRED` if the vendor has none), and every line keeps the list rate so the order list flags orders above it for the approver. Migration `0018_erp_vendor_prices.sql` (additive) must run on production before merging. Rules in `@mba/erp-core` (`purchase.ts`).
- **E12 (PR #27):** TDS return (Form 26Q data) on the GST returns screen. For a quarter of the financial year it lists every vendor bill with TDS (and every debit note that gave TDS back, as a negative row) with the vendor's PAN taken from its GSTIN, the section, amount, rate and tax; the TDS to deposit per month and section with its due date (7th of the next month, 30 April for March); the return's due date (31 Jul, 31 Oct, 31 Jan, 31 May); and the TDS still payable in the books at quarter end. Rows without a PAN or a section are flagged. CSV download. Read only, no migration. Rules in `@mba/erp-core` (`tds.ts`). Filing goes through the TRACES/return utility, not this app.
- **E13 (PR #28):** opening stock from Excel, with a dry run, on the Stock tab. For one store or warehouse and a date: SKU or barcode, quantity (whole units for pieces, pairs and sets) and cost per unit. Every row is checked (unknown SKU, duplicates, bad quantity or cost, an item already opened at that store) before anything is saved. Saving writes one opening-stock document, a FIFO layer and stock movement per item (cost known from day one), and an outbox event that finance posts as Dr Inventory, Cr **Opening balance** (new system account 3200, owner's choice on 18 Dec 2026; the accountant moves it into capital). Closed periods are refused. Migration `0019_erp_opening_stock.sql` (additive) must run on production before merging. Rules in `@mba/erp-core` (`opening.ts`).
- **Review fixes (PR #29):** counter staff (store managers and cashiers) read only counter data through the API, as the screens already showed; staff limited to some stores see only those stores' bills and day reports.
- **E14 (PR #30):** shop-in-shop secondary sales, under Sales → Shop-in-shop. For each counter inside a department store, terms name the store (a customer) and the margin it keeps, from a date (insert-only; a change is new terms from a later date). The store's sales report (SKU or barcode, quantity, sale value with GST; CSV or pasted cells, with a dry run) is checked row by row: known item, valid quantity and value, not above MRP, enough stock at the counter (unless the counter allows negative stock), each item once. Saving takes the stock off the counter at FIFO cost and raises one GST invoice to the store dated the last day of the report, for the sale value less the margin with GST worked back per line (band chosen on the billed price per piece; CGST+SGST or IGST by the store's state). Finance posts the invoice as usual plus Dr COGS, Cr Inventory at the counter. A report number is entered once per counter, and two reports cannot cover the same dates. Credit notes against these invoices put the stock back on the counter, and the sales register shows the counter as the store. Migration `0020_erp_sis_sales.sql` must run on production before merging; it also relaxes one sales invoice line rule so an item line can come without a delivery challan (only shop-in-shop reports do this). Rules in `@mba/erp-core` (`sis.ts`).
- **E15 (PR #31):** franchise store sales, under Sales → Franchise stores. A franchise store is an "unmanaged" site: its stock and money are not in your books, so its sales report (SKU or barcode, quantity, sale value with GST; CSV or pasted cells, with a dry run) moves no stock and posts nothing. Each row is checked (known item, quantity, value, not above MRP, each item once); a report number is entered once per store and two reports cannot cover the same dates. Reports → Franchise sell-through groups what franchisees sold by day, month, store, style, brand or category, with CSV. Migration `0021_erp_franchise_sales.sql` (additive) must run on production before merging. Rules in `@mba/erp-core` (`sis.ts`, shared row checks with shop-in-shop).
- **Cost sheet (this PR):** on the Production tab. For a finished item with a BOM, the cost of one piece from its latest BOM version (wastage included), each material at the average cost of its stock on hand (or its last receipt when none is left), plus the BOM's job charge and the overheads you enter; then the RSP that a markup on cost or a margin on the selling price gives, with the GST band chosen on the pre-tax price; and the margin today's RSP leaves over that cost. A material with no cost yet is named and no price is projected. Read only, no migration. Rules in `@mba/erp-core` (`production.ts`, `costSheet`).
