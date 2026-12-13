# CEO — 04 Labels (stickers)

Labels are CEO's strongest difference: no competitor we reviewed shows QR product labels or photo-of-bill → priced stickers. Every shop labels differently, so **everything is a setting, nothing is hard-coded to one shop**.

## 1. Kinds of label (a shop can use several)

| Kind                      | What is encoded                                                                                        | Billing effect                            | Proven at                          |
| ------------------------- | ------------------------------------------------------------------------------------------------------ | ----------------------------------------- | ---------------------------------- |
| **Barcode (Code-128)**    | The variant SKU                                                                                        | Scan adds 1 unit                          | Blythe Diva (13,772 variant codes) |
| **QR (piece / packet)**   | Short payload: SKU + pieces + rate, alphanumeric so the QR stays small (`CE1-<sku>-<pcs>-<ratePaise>`) | Scan adds that packet at the printed rate | Rungnna (18,706 in 8 weeks)        |
| **Box QR**                | A box/group code (`GRP-XXXXXX`) that stands for N pieces of one or more SKUs                           | Scan adds the whole box (N pieces)        | Aggarwal                           |
| **Bag sticker**           | Bill number + bag n of total                                                                           | Packing check                             | Rungnna                            |
| **Rack/location**         | Rack code                                                                                              | Stock-in / picking                        | Rungnna                            |
| **Old software stickers** | Whatever the shop's previous software printed (e.g. Invock-style `ITEM~RATE~PACK~REF~TK~STYLE~COLOR`)  | Keep scanning; map to a CEO SKU           | Rungnna                            |

The QR payload must **not** reveal prices to customers in plain words; rate in paise inside a short code is acceptable (Rungnna), bare SKU is the private option (Aggarwal). Make it a setting: "QR contains: code only / code + pieces + rate".

## 2. What prints on the label (template designer)

A template = size + layout + ordered fields. Fields the owner can switch on and order:
shop name (can be rotated 90°) · design name (1–2 lines) · SKU · colour/size · collection/style · **price** (with optional prefix, e.g. "₹" or the shop's own digit) · **price code** · unit and pack ("X12PCS") · supplier bill Sr. (small box) · box line ("GRP-1A2B · BOX 3") · date/lot.

**Price code** = the shop's secret way of printing cost or price so customers can't read it. Support these methods (port + tests from Rungnna `src/lib/pricing.ts` `costCode`/`decodeCostCode` and Aggarwal `lib/priceCode.ts`):

- Letter key: a 10-letter word maps digits 0–9 (e.g. key `PROFITABLE`).
- Shift: `value × mult + add`, then optionally spelled with the key.
- Pattern: a fixed template around the numbers (Aggarwal: `A` + `7{wholesale}7` + `{retail}` + `51`).
- Optional prefix/suffix and pack suffix; optional printed disguise (compact repeats, one rotating decoy letter) that never changes the stored value.
  Staff with `rates.coded` see and type only the code, never the cost.

**Layouts:** "row" (text, QR right, shop name rotated) and "stack" (QR left, text right). Live preview always matches the printout (one shared SVG renderer for preview, browser print and printer bitmap).

## 3. Sizes / presets (seed these; owner can add custom mm)

3-across 33×15 mm on a 104 mm row (Rungnna default) · 2-up 2in×1in on a 4in web (Aggarwal default) · single 50×25, 50×20, 38×25, 40×30, 75×38 mm · jewellery tail tag 65×13 mm · A4 sheets 65 / 48 / 40 / 24-up.

## 4. Printing paths

| Path                                   | When                        | Notes                                                                                      |
| -------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------ |
| Browser print of an exact-size PDF     | Default everywhere          | Self-host the PDF library (a shop network blocked a CDN)                                   |
| TSPL direct (USB / Serial / Bluetooth) | TSC-style thermal printers  | 203/300 dpi; text TSPL or 1-bit bitmap; ASCII only for text TSPL (Hindi must go as bitmap) |
| QZ Tray (Windows)                      | Silent printing on shop PCs | Raw TSPL bitmap jobs                                                                       |
| Android app (Bluetooth)                | Phone + portable printer    | Native plugin later; browser first                                                         |

Batching: first a one-row **test print**, then batches of 60 with "Print next / Stop" (Windows re-sends spooled jobs after a printer power-cycle). Max 5,000 per job. A print queue lets a phone send a job that a shop PC prints. Tested hardware list starts with **TSC TTP-244 Pro** (named in Rungnna's code); add models as shops report them.

## 5. Ways to start a print

- From a **purchase** (C08): after the AI reads the supplier bill and the owner approves, stickers queue automatically: `floor(qty / pack)` full-packet stickers + 1 partial, × copies per packet.
- From **Designs**: select designs/variants → Print labels (qty defaults to current stock).
- **Quick line**: type item, qty, cost; Enter copies the line above; Ctrl+Enter prints (no AI, works offline).
- **Box QR maker**: choose SKUs and pieces → one box code → print.
- **Reprint**: any past job or line, N copies, marked in history.

## 6. Data (C07 creates)

`label_template` (org, name, kind, size mm, layout, fields json, symbology, payload mode) · `print_job` (org, device, template, source = purchase/designs/quick/box/reprint, lines, status queued/printing/done/cancelled, counts) · `box_group` (org, code, items: sku + pieces) · `legacy_code_map` (org, pattern/old code → sku) · printer settings per **device** (darkness, speed, offsets, path) stored server-side per counter, not in localStorage.

## 7. Port from

Rungnna: `src/lib/label-artwork.ts` (QR sizing: alphanumeric mode, strongest ECC that fits 3-dot modules at 203 dpi), `label-tspl.ts`, `label-bitmap.ts`, `labelBatches.ts`, `purchase-labels.ts`, `parse.ts` (tolerant scan parser incl. keyboard-layout corruption), `pricing.ts`, `label-cost-code.ts`. Aggarwal: `lib/qr.ts`, `lib/barcode.ts`, `lib/labelPdf.ts`, `lib/boxLabel.ts`, `lib/groupQr.ts`, `lib/tspl.ts`, `lib/priceCode.ts` (+ `tests/price-code.test.ts`). Rewrite as pure TypeScript packages (`packages/labels`, `packages/pricing`, `packages/scan`) with unit tests, used by web and later the Android app.
