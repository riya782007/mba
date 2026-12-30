# Billing styles: kachha and pakka bills for every shop

Owner's request, 30 December 2026: learn from how Aggarwal, Yogendra and
Rungnna bill, and let each Newvora shop set billing up the way it already
works, so moving from Vyapar, Busy or Tally is easy and Newvora does more.

## What the three client apps show

| Habit                              | Rungnna (wholesale)                                                                                                                                                                       | Aggarwal (jewellery)                                          | Yogendra (Blythe Diva)                                               |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | -------------------------------------------------------------------- |
| Two kinds of bill                  | Estimate (kachha) and tax invoice or challan (pakka); estimates convert or merge into an invoice                                                                                          | Estimates page next to the counter                            | Estimates are quotations that hold stock until the customer collects |
| Separate books                     | Separate companies, each with its own entry code, number series and stock; staff never see that another company exists                                                                    | One company                                                   | One company                                                          |
| Keeping estimates private          | Owner sees them open; staff need a permission; idle lock, one-key hide (Ctrl+Q), PIN to show again                                                                                        | One tap blurs the whole screen (Ctrl+Shift+H); passcode chips | Discreet trade login for dealers                                     |
| Codes instead of names and figures | Shop initials instead of the name on an estimate; rates typed and printed in a trade code (÷10); cost price as a letter code on labels; item numbers (202) named once; vendor short codes | Old SKUs kept as aliases                                      | —                                                                    |
| Removing estimates                 | Owner can erase estimates and their traces                                                                                                                                                | Owner can erase up to 25 sales at a time                      | —                                                                    |

## What Newvora does

Each shop picks a **billing style** in Billing settings. It decides which
screens and options appear, never what is recorded.

1. **Pakka only.** Tax invoices, cash bills and challans. No estimate book.
2. **Kachha and pakka.** Estimates and GST bills side by side:
   - separate number series (`EST/26-27/…` and `INV/26-27/…`);
   - estimates convert or merge into one tax invoice, keeping the link;
   - an estimate book that only the owner, and staff the owner ticks, can open;
     it locks after idle minutes, hides with one key, and opens again with a PIN;
   - print options for estimates: shop initials instead of the name, rates
     in the shop's trade code (÷N), no GST lines;
   - an owner-only day summary that shows kachha and pakka totals apart.
3. **Quotation.** Estimates hold stock for the customer and become a bill
   when they collect; uncollected pieces go back to stock (already built).

Codes for every style: cost price as a letter code on labels (already on
labels), short codes for customers and suppliers that search and print in
place of names, and item numbers named once.

**What Newvora does not do.** It never erases sales records. Removing an
estimate voids it with a reason and archives it: it leaves every list,
total and staff screen, and stays in an owner-only log with who did it and
when. Amounts are always stored as they really are; codes and ÷N change
only what is shown or printed. GST law expects sales records to be kept,
and an owner who erases them carries that risk alone.

## Moving in from Vyapar, Busy or Tally

- Items already import from their stock exports (catalogue migration).
- Add: customers and suppliers with GSTIN and opening balances, opening
  stock per item, and the next bill number for each series, so numbering
  carries on from the old software.
- Keyboard first, as in Busy and Tally: F-keys for save, hold and print
  (already on the counter).

## Steps

1. Billing style setting, estimate book permission, idle lock, one-key hide
   and the owner-only log. Owner-only day summary.
2. Estimate print options: initials, trade code ÷N, separate series.
3. Short codes for customers and suppliers.
4. Import customers, suppliers, opening balances and next bill numbers from
   Vyapar, Busy and Tally exports.
5. Void and archive for estimates, with the owner log.

Each step is its own pull request. Any migration is numbered in
COORDINATION.md and runs on production only with the owner's approval.
