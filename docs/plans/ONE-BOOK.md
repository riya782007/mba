# One book: every shop's data in one set of tables

Owner's decision, 26 December 2026: shops on every plan keep their items,
stock, parties, sales and money in the ERP tables. A plan decides which
screens a shop sees, never where its data lives. This plan replaces the
bridges between the shop apps (Labels, POS, Catalogue, Website) and the ERP
with a single book, one step at a time, without disturbing any shop's work.

## Where we are

Two sets of tables describe the same things:

| Thing                | Shop apps                               | ERP                                             | Bridge today                                         |
| -------------------- | --------------------------------------- | ----------------------------------------------- | ---------------------------------------------------- |
| Company and store    | `billing_settings.seller`, organisation | `erp_org_unit`, `erp_site`                      | none                                                 |
| Items                | `product`, `variant`                    | `erp_style`, `erp_item`                         | `erp_item.variant_id` (0028), website publish (0041) |
| Stock                | `rack`, `stock`, `stock_movement`       | `erp_stock_layer`, `erp_stock_move`, `erp_bin*` | ERP → catalogue rack "ERP" sync (0041)               |
| Counter sales        | `bill`, `billing_entry`                 | `erp_bill*`                                     | billing → ERP channel sales (0038)                   |
| Website sales        | `website_order`                         | `erp_bill*`                                     | website → ERP channel sales (0037)                   |
| Purchases            | `supplier`, `purchase*` (AI Labels)     | `erp_vendor`, `erp_po*`, `erp_grc*`             | none                                                 |
| Customers and udhaar | `billing_customer`, khata               | `erp_customer`, receivables                     | none                                                 |
| Number series        | `bill_series`, `purchase_series`        | `erp_number_series`                             | none                                                 |
| Payment keys         | `website_key`                           | `erp_connection`                                | none                                                 |

## Rules for every step

1. **Workflow never breaks.** A counter keeps billing even if the book is
   behind; anything that fails to post is listed and retried, as channel
   sales already do.
2. **Additive migrations only**, numbered from COORDINATION.md, run on
   production with the owner's approval and a Neon backup branch first.
3. **One shop at a time.** Each shop has a book mode: `linked` (today) or
   `one`. A shop moves to `one` only after a check shows its stock, sales and
   dues match to the paisa in both books. Moving back is allowed until the
   old tables go read-only.
4. **No hidden amounts, no silent changes.** Every correction made while
   moving is written as a dated document the owner can see.

## Steps

### 1. Every shop has a book

- Function `erp_provision()` gives a shop without an ERP company one
  company (from the billing seller: name, state, GSTIN, address; state from
  the GSTIN when the state is blank), one store (kind own store), the
  default accounts, a bill number series for the financial year, and
  channel links so counter and website sales post to that store.
- Runs when a shop is created and when an existing shop first opens any app.
  A shop with no state and no GSTIN is asked once, on the setup guide;
  until then it bills exactly as today.
- Counter and website posting into the book stop needing the ERP plan;
  only the ERP screens do.
- Migration: one function and a `book_mode` column on the organisation
  (default `linked`). No existing row changes.

### 2. One item list

- Creating or editing an item anywhere (Labels purchase, catalogue, ERP)
  writes the ERP style and item and the linked catalogue variant together.
- Backfill per shop with a dry-run report: the existing "Bring in shop
  items" rules (0028) link every variant; problems are listed, not guessed.

### 3. One stock book

- ERP layers become the only stock. Catalogue racks become ERP bins in the
  shop's store; catalogue stock is read from the ERP.
- An AI Labels purchase becomes an ERP goods receipt (vendor = supplier),
  so labels, stock and payables come from one document.
- Opening balances for the move are one dated stock document per store.

### 4. One counter and one party list

- The POS screen (the better counter) writes ERP bills: vouchers, points,
  salesperson, store day and offline mode move into it. The ERP "Billing
  counter" menu item opens it.
- Customers merge by mobile number and GSTIN; khata becomes the friendly
  view of the ERP customer ledger.
- Bill numbers and GST settings come from the ERP company; website keys
  move into Connections.

### 5. Retire the copies

- Old tables become read-only, then views over the ERP tables for history
  screens, after every shop has been on `one` for a full month.

## Order and checks

Each step is its own pull request with API integration tests and end-to-end
tests, and each migration waits for the owner's approval. Step 1 changes no
shop's numbers; steps 2–4 move shops one by one after their match check.
