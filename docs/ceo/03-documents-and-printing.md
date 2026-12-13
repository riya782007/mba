# CEO — 03 Documents and Printing

How our three shops bill today, and how CEO turns that into one configurable system.

## 1. The document types

| Type (UI EN / HI)                | What it is                                                                                                                                   | Moves stock?                     | Money / khata?       | Who uses it today                                                                                        |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | -------------------- | -------------------------------------------------------------------------------------------------------- |
| **Estimate** / अनुमान             | A priced list for the buyer to check or approve. No tax, not a sale by itself. Can be held, edited, then **converted** into a sale document. | Optional "reserve" (holds stock) | No (until converted) | Rungnna: 580 of ~650 bills are wholesale estimates. Blythe Diva: 373 estimates, 198 converted to orders. |
| **Cash memo** / कैश मेमो           | A simple sale bill without GST lines                                                                                                         | Yes (out)                        | Yes                  | Blythe Diva ~3 in 4 bills; Aggarwal 2,362 of 2,368 ("Final Estimate")                                    |
| **Tax invoice** / टैक्स इनवॉइस     | GST sale invoice: GSTINs, HSN 7117, CGST+SGST (same state) or IGST (other state), HSN summary                                                | Yes (out)                        | Yes                  | All three, less often                                                                                    |
| **Bill of supply**               | For a shop on the GST composition scheme (no tax charged)                                                                                    | Yes                              | Yes                  | Not used yet; include as a setting                                                                       |
| **Delivery challan** / चालान     | Goods sent without a sale (on approval, to another branch/company)                                                                           | Yes (out, returnable)            | No                   | Rungnna: 9                                                                                               |
| **Return / Credit note** / वापसी | Goods back against a bill                                                                                                                    | Yes (in)                         | Yes (credit)         | All three                                                                                                |

**Compliance note (show in Settings, not as a lecture):** which documents a GST-registered shop may issue for which sales is the shop's CA's decision. CEO records every document at its real amount, includes cash memos in the sales and GST reports, and never hides a bill. Settings › Documents lets the owner switch each type on or off. **Owner decision (6 Dec 2026): every document type, including cash memo, is ON by default for every shop, GST-registered or not.** The shop decides with its CA which ones it actually uses.

## 2. Conversions and corrections

- Estimate → Cash memo / Tax invoice / Challan: one button; the estimate is marked "converted" and links to the new document.
- Cash memo ↔ Tax invoice (customer asks for GST after billing): allowed with permission; creates the new document and cancels the old one with a link and an audit entry. Never edits the old one in place.
- A finalised bill is never edited. Mistakes: return (credit note) or cancel with permission (record kept, shown struck through).
- Held bill: parked at the counter, resumable from any counter of the same shop, auto-expires after N days (setting).

## 3. What every printed document contains

Configurable in Settings › Documents & printing (C04). Defaults shown.

**Header:** logo · shop/company name · address · phone · GSTIN (tax invoice / bill of supply only) · document title · number · date and time · counter · salesperson (on/off).

**Party:** name · phone · city · (tax invoice) GSTIN, billing address, state and place of supply · ship-to (optional). Walk-in customers print "Cash customer".

**Lines:** Sr · photo thumbnail (optional, A4 only) · design code (SKU) · name · colour/size · HSN (tax invoice) · qty + unit (e.g. "3 DZ") · pieces (36) · rate · discount · amount. Option: group lines by category and sort by price (Aggarwal does this).

**Totals:** total pieces · subtotal · discount · extras (packing, courier, adjustment — Blythe Diva uses all three) · taxable value · CGST/SGST or IGST (tax invoice) · round-off · **grand total** · amount in words.

**Payment block:** paid by cash / UPI / bank (split allowed) · balance due · previous khata balance and new balance (wholesale) · **UPI QR for the exact amount due** (shop's UPI ID from Settings).

**Footer:** bank details (optional) · terms (free text, per document type) · "E.&O.E." · signature line · number of bags (prints bag stickers "BAG 2 OF 4", Rungnna).

**Tax invoice extras:** HSN-wise tax summary table (GST Rule 46 fields), reverse-charge line "No".

## 4. Numbering

Series per **document type × financial year × counter** so offline counters never clash: `EST/26-27/C1/0042`, `CM/26-27/C2/0007`, `INV/26-27/C1/0103`. With companies (C13) the company code is added: `INV/26-27/AJ/C1/0001`. Prefixes editable in Settings; numbers never reused or reset mid-year.

## 5. Print formats

| Format        | Use                                           | Notes                                      |
| ------------- | --------------------------------------------- | ------------------------------------------ |
| A4            | Tax invoices, wholesale estimates with photos | Portrait; repeats header on each page      |
| A5            | Smaller shops                                 | Half sheet                                 |
| 80 mm thermal | Counter receipts                              | ESC/POS text or HTML; cutter/feed settings |
| 58 mm thermal | Phone Bluetooth printers                      | Shortened layout                           |

The owner picks a default per document type; the counter can switch per print. Reprint is always allowed (marked "Duplicate"). PDF download/share for every document (generic Share, no messaging-app integration).

## 6. Where to port from

| Logic                                                                  | Reference                                                                                                                                                     |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Totals, GST split by state code, inclusive/exclusive, bill check       | Rungnna `src/lib/billing.ts` (`totals()`), `src/lib/states.ts`, `src/lib/billCheck.ts`; Yogendra `lib/` `gstSplit`, `gstSplitExclusive`, `stateCodeFromGstin` |
| Document series per counter                                            | Rungnna `src/lib/docs.ts`, `src/lib/bill-serial` (+ tests)                                                                                                    |
| A4/A5/80/58 printing, ESC/POS                                          | Rungnna `src/lib/printing.ts`, `src/lib/escpos.ts`, `src/components/Invoice.tsx`                                                                              |
| Invoice page incl. HSN summary, UPI QR, cash memo ↔ invoice conversion | Yogendra `app/(admin)/admin/invoice/[id]/page.tsx`                                                                                                            |
| Category-grouped, price-sorted lines; box QR expands to N pieces       | Aggarwal billing (`components/admin/` POS), `lib/boxLabel.ts`                                                                                                 |
