# C06 — Billing counter: the best of all three, beautifully designed

**Depends on:** C05. **Read:** `docs/ceo/03-documents-and-printing.md` and `docs/ceo/06-design.md` in full.

## Goal

The most-used screen in CEO. It must bill as fast as Blythe Diva and Aggarwal do today (60 pieces a bill, peak at 14:00), handle wholesale estimates like Rungnna (580 of ~650 bills, 79 pieces each), work offline, and look and feel better than any of them. **Owner decision:** keep every strength of all three apps; every document type including cash memo is on by default.

## 1. Best of each app — all of these are in scope

| From                                                                                                                            | Keep                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Rungnna** (`src/pages/Billing.tsx`, `src/lib/billing.ts`, `billing-drafts.ts`, `bill-serial`)                                 | F-key counter driven entirely by keyboard; hold / resume; box lines; custom (unlisted) items; built-in calculator; per-device bill series; offline drafts and sync; bill arithmetic check; estimate → challan → invoice conversions; UPI pay QR on bills (two accounts); bag stickers after billing; returns from the bills list with ← → navigation between bills; merge bills |
| **Blythe Diva / Yogendra** (`app/(admin)/admin/billing`, `invoice/[id]`, `estimate/[id]`, `app/actions/billing_*`, `orders.ts`) | Estimates that become orders; extras (packing, courier, adjustment); split payment cash + UPI/bank with the real account named; cash memo ↔ GST invoice conversion; HSN-wise tax summary; settle-balance with account picker; salesperson on every bill; sales register; backorders (sell now, deliver later); COD; returns                                                     |
| **Aggarwal** (`components/admin` POS, `lib/scan.ts`, `lib/posLookup.ts`, `lib/groupQr.ts`)                                      | Scan from QR, HID wedge or camera; **box QR expands to N pieces**; same design in another colour merges; category-grouped, price-sorted bill lines; a scan queue that never drops a scan (timeouts, retries); POS keep-alive; Hindi/English counter; senior-friendly large scale; privacy blur screen (hides amounts when a customer looks at the screen, one key to toggle)    |

Explicitly not carried: voice billing (never used), screen "trade code" that divides amounts.

## 2. The counter screen (design)

Layout on a 1366×768 laptop, no scrolling for a 25-line bill:

- **Top strip:** document type switch (Estimate · Cash memo · Tax invoice · Challan) as segmented control; price list (Wholesale/Retail); customer chip ("Walk-in" → tap to add phone/name or pick); salesperson chip; held-bills button with count.
- **Centre:** the bill lines as a clean list (photo thumb, design name, code, colour, qty stepper with unit, pieces, rate, discount, amount). The newest line highlights briefly. Grouped by category when that setting is on.
- **Scan bar** always focused (big, top of the list): scan or type code/name; typeahead shows photo + stock + rate; Enter adds.
- **Right panel:** totals (pieces, subtotal, discount, extras, tax, round-off) and a very large **grand total**; payment buttons Cash / UPI / Bank / Split / Khata; UPI QR appears for the amount due; **Finish & print** as the one primary action (F10).
- **Keyboard map** (shown with "?"): F2 search, F3 customer, F4 salesperson, F5 hold, F6 held list, F7 discount, F8 extras, F9 payment, F10 finish & print, Alt+C calculator, Alt+P privacy blur, Esc back. Every action also has a button for touch.
- Phone/tablet layout: lines full width, totals in a bottom sheet, big Scan button using the camera.

## 3. Behaviour

1. **Scan rules:** barcode = 1 unit; piece/packet QR = that packet (rate printed on the sticker or current rate, per setting); box QR = whole box; repeat scan merges (setting); colour variants of one design merge into one line with colour breakdown (setting); unknown code → "teach" sheet (map to a design, saved as alias). Scans queue and never drop (port Aggarwal's queue + retries).
2. **Documents:** Estimate (optionally reserves stock), Cash memo, Tax invoice (party GSTIN, place of supply, CGST/SGST vs IGST by state code, inclusive/exclusive), Bill of supply (composition shops), Challan, Return / credit note. Conversions and corrections exactly as `03-documents-and-printing.md` §2.
3. **Hold / resume** across counters of the same shop; held badge in the menu; auto-expire after N days (setting).
4. **Backorders:** sell an item not in stock, mark "to deliver", fulfil later (stock moves then).
5. **Payment:** cash/UPI/bank split, change due, balance to khata (needs customer and `khata.give_credit`), settle old balance on the same bill (wholesale).
6. **Guards:** discount over role limit or sale below cost needs permission or an owner/manager approval PIN at the counter; void needs `billing.void`; everything audited.
7. **Print** per C04 (A4/A5/80/58, ESC/POS for thermal); reprint marked Duplicate; PDF and Share; bag stickers (C07) after finishing.
8. **Offline:** IndexedDB outbox; per-counter series; on reconnect, sync once, stock checked server-side, conflicts listed in "Needs attention" (never silently dropped). A clear status pill: Online · Offline (n bills waiting) · Syncing.
9. **Bills list:** filter by date, type, counter, salesperson, customer, status; open, reprint, return, convert, ← → to step through bills.

## 4. Data

`bill` (org, company?, device, series, number, doc_type, status draft/held/final/cancelled/converted, party, salesperson, price_list, totals in paise, tax json, extras json, created_offline_at), `bill_line` (sku, unit, qty, pieces, rate, discount, tax, colour breakdown json), `payment` (bill, method, account, amount), `stock_move` rows on finalise, `bill_link` (from → to, kind converted/returned/replaced). Totals computed by one pure tested function shared by client and server (port Rungnna `totals()` and Yogendra `gstSplit` tests).

## 5. Acceptance

- Golden tests: identical totals on client and server for 30 fixtures (inclusive/exclusive GST, IGST, discounts, extras, round-off, every unit, box QR).
- e2e: scan 3 box QRs + 2 piece QRs + 1 barcode → hold → resume on another counter → finish as cash memo → print 80 mm → convert to tax invoice → return 1 line → stock, khata and links correct.
- Offline e2e: network off, 5 bills, network on → all synced once, numbers unique, stock correct.
- A 60-line bill: each scan adds a line in < 100 ms; no scan lost when scanning 10 codes in 2 seconds.
- Salesperson cannot void or exceed the discount limit (API 403 + control hidden); approval PIN path works and is audited.
- Design review per `06-design.md` §5 (EN/HI, laptop/phone, light/dark, large text, screen recording).

## Out of scope

E-invoice / e-way bill submission (later; needs a GSP), messaging-app sending.
