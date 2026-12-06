# C06 — Billing counter (the most-used screen)

**Depends on:** C05. **Read:** `docs/ceo/03-documents-and-printing.md` in full.

## Goal
Bill as fast as Blythe Diva and Aggarwal do today (60 pieces a bill, peak 14:00), with estimates, cash memos, tax invoices, challans and returns, working offline.

## Scope
1. **Counter screen** (keyboard-first, also touch): scan (USB/HID wedge, camera, phone-as-scanner later) or search → line added; qty in the design's unit with pieces shown; rate from price list (wholesale/retail toggle per bill); line discount; bill discount; extras (packing, courier, adjustment); salesperson picker (remember last); customer: optional, one tap "Add phone" (name + phone, creates customer), walk-in default.
2. **Scan rules**: barcode = 1 unit; piece/packet QR = that packet at printed rate (setting: printed rate vs current rate); **box QR = whole box**; same design scanned again merges lines (setting); unknown code → "teach" (map to a design, saved as alias).
3. **Document type** chosen per bill (defaults from onboarding answer 1 and C04). Tax invoice: party GSTIN, place of supply, CGST/SGST vs IGST by state code, inclusive/exclusive.
4. **Hold / resume** (badge in menu), **convert** estimate → sale, **return** against a bill, **cancel** with permission (record kept), cash memo ↔ tax invoice conversion per `03` §2.
5. **Payment**: cash / UPI / bank split, balance to khata (if customer set and `khata.give_credit`), UPI QR for exact due amount, change due.
6. **Print** per C04 settings (A4/A5/80/58, ESC/POS for thermal), reprint "Duplicate", PDF + Share.
7. **Offline**: IndexedDB outbox (port Rungnna's Dexie pattern `src/lib/billing-drafts.ts` + sync); per-counter series; stock checked server-side on sync; conflicts shown in a "Needs attention" list, never silently dropped.
8. **Guards**: discount over role limit or sale below cost needs `billing.discount_over_limit` / `billing.sell_below_cost` or an owner approval PIN; every such event audited.
9. **Bills list**: filter by date, type, counter, salesperson, customer, status; open, reprint, return.

## Data
`bill` (org, company?, device, series, number, doc_type, status draft/held/final/cancelled/converted, party, salesperson, totals in paise, tax json, created offline at), `bill_line` (sku, unit, qty, pieces, rate, discount, tax), `payment` (bill, method, amount), `stock_move` rows on finalise. Totals computed by a pure tested function shared by client and server (port Rungnna `totals()` and Yogendra `gstSplit` tests).

## Acceptance
- Golden tests: same bill totals on client and server for 30 fixtures (inclusive/exclusive GST, IGST, discounts, extras, round-off, units).
- e2e: scan 3 box QRs + 2 piece QRs → hold → resume on another counter → finalise cash memo → print 80 mm → return 1 line → stock and khata correct.
- Offline e2e: network off, 5 bills, network on → all synced once, numbers unique, stock correct.
- Salesperson cannot void or exceed discount limit (API 403 + UI hidden).
- 60-line bill: add line < 100 ms on a mid-range laptop.

## Out of scope
E-invoice / e-way bill submission (later, needs GSP), messaging-app sending.
