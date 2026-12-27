# Where shop work and ERP meet

Review of main at `eb7924c` and the accompanying integration changes. This is an implementation review with isolated shops. It makes no assertion about any live trader’s balances.

## Where to start

Open **ERP → Dashboard → Shop connections** as the shop owner. The check runs when opened and on **Check again**. It compares records from one shop in a single database snapshot. It does not create a sale, change stock, retry posting, publish an item or start a print job. An ERP administrator can review item and sales links. Supplier references and the count of shared GST registrations require owner access and the respective shop feature.

| Trader’s job                            | Where to do it                                     | How to avoid a second entry                                                                                                                                                                                           |
| --------------------------------------- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Receive a supplier invoice from a photo | Labels → Purchase                                  | Check the photo, packs and amounts. Saving a purchase already creates Catalogue purchase and stock records. Find the existing purchase before entering another.                                                       |
| Receive against a purchase order        | ERP → Purchasing                                   | Use the goods receipt for the store, purchase order and accounts. Send stickers from that receipt. Avoid saving a second copy in Labels. Check supplier references in Shop connections.                               |
| Set up an item for ERP                  | Shop connections → Review shop items               | Preview the import. Match the existing shop product and variant. Different suppliers can use the same article. Resolve conflicting barcodes before importing.                                                         |
| Make an ERP item available in the shop  | Items → Put items on your website                  | Review selling prices, item identity and existing rack stock before publishing. Verify the stock difference afterwards.                                                                                               |
| Print stickers                          | Labels → Print queue                               | ERP and Catalogue pass the shop, counter and queued batch to Labels. Reopen that job to print. Re-entering the invoice risks a second receipt. Printer choice, calibration and barcode layout belong in Labels.       |
| Close a sale                            | The counter that issued it                         | Billing and accepted website orders can post to a configured ERP site. Use **Review sales posting** for failed or skipped documents. Check the source and reason before retrying. Rebilling creates a different sale. |
| Check stock                             | Catalogue for racks, ERP for sites and lots        | Compare the two views of linked items. Never add their quantities together. Reconcile differences to receipts, holds, returns, shortages and transfers.                                                               |
| Check customer dues                     | Billing → Khata and ERP receivables                | A shared GST registration is a lead for review. Keep original payments, outstanding invoices and marketing permissions with their source records.                                                                     |
| Manage online sales                     | Website for orders, ERP for posting and allocation | The marketplace simulation is an isolated planning tool. It sends no live stock or orders to a provider.                                                                                                              |

## How to interpret the numbers

- **Stock** compares whole pieces across all ERP sites after shortages with Catalogue pieces including held stock. The ERP figure follows the website projection in migration 0041 and floors fractional quantities with a minimum of zero. It cannot prove that fractional units, negative stock, individual racks, lots or valuation agree.
- **Prices** compare ERP retail selling price and the Catalogue variant rate in paise. Wholesale lists, discounts, tax treatment and promotional overrides may legitimately differ. The first 25 differences are shown with stock first. Counts cover all linked items.
- **Supplier matches** pair an uncancelled shop bill with an ERP receipt when the trimmed name, reference and financial year match, ignoring case. The latest ten pairs are shown. Split receipts, different spellings and deliveries across the financial year boundary need separate review. A match alone never authorises a reversal.
- **Customers** counts distinct GSTINs shared with active ERP business customers. No identifiers are displayed. Shared phones, names and households do not establish a common customer or consent.
- **Posting** shows configured channels and existing failed or skipped entries. A disabled channel, missing historical exports or a sale never submitted for posting can leave work outside these counts.

## Before consolidating a shop’s books

1. Compare source sales and returns with posted ERP documents by immutable source ID, document type and tax period. Account for missing source documents and retries. Compare taxable value, GST, payments, refunds and outstanding balances to the paise.
2. Preview supplier-to-vendor mappings and purchase-to-receipt allocations. Allow partial deliveries and returns. Require explicit review of ambiguous matches and preserve the original bill image and document numbers.
3. Reconcile physical stock, reservations, deficits, valuation and customer opening balances for a defined cut-off. Keep day-close rules, offline number series and existing consent records intact. Keep provider credentials out of exports.
4. Follow [One book](../plans/ONE-BOOK.md) for the owner-approved migration, backup, per-shop cutover and rollback checks. A zero on the dashboard alone cannot establish readiness.

Track the number of unresolved stock differences, failed postings and duplicate receipt candidates per shop. For purchase entry, measure the time from a photo to an approved purchase and the first successful sticker scan on the trader’s actual printer.
