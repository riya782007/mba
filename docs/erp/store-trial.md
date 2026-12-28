# Counter acceptance before a store rollout

Use a training shop with synthetic documents, a separate number series and a counter dedicated to the trial. Keep live business data and payment links out of the rehearsal. Record the build, shop alias, device, language, paper and operator with every result.

## Calibrate once per device and stock

1. In Labels → Settings select the actual counter. Match the scanner type, printer model, protocol, DPI, paper dimensions, backing, gaps, columns and sensor. A photo of an existing sticker helps identify the code. A ruler is still required.
2. In browser mode use actual size (100%), one page per sheet, no fit, no margins, headers or footers. For a driver-sized roll set the exact one-row stock in the driver. For direct thermal printing check the device DPI and calibrate its gap or black mark sensor.
3. Open **Align**. For sheets, print the grid on plain paper and check the ruler against a real 50 mm span. Hold it behind an unused sticker sheet and compare centres at all corners. Fix scale in the driver before entering offsets.
4. Enter the signed displacement in millimetres. Right and down are positive. For sheets the last-column or last-row value is the **additional** displacement relative to the first label. On a five-column sheet with 2.5 mm gaps, 1 mm right at the first and 3 mm right at the last gives inputs +1 and +2. The proposal subtracts 1 mm from X and 0.5 mm from the gap. A negative or unsafe gap requires rechecking the stock.
5. Apply to preview and reprint the grid. Check the first and last columns. Test one real row before approving a batch. If rows skip or creep, check feed calibration. Do not use Y offset to compensate for cumulative feed error.
6. Verify item, price, pack and code on paper. Scan with the actual till. Use Code 128 for compatible shop SKUs, EAN-13 for valid existing numbers and QR for compatible 2D readers. Check the minimum barcode width and clear space. Save the counter profile. Retest after any change of equipment, driver or stock.

| Sample stock | Start with                                                                                                                          | Watch for                                                              |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 65-up A4     | Measure 37.8 × 21.2 vs 38.1 × 21.2 mm. For the measured 37.8 die, check 5 × 13, 2.5 mm horizontal gaps, 4.5 mm left and 11.2 mm top | Four pitches amplify a 0.3 mm difference by 1.2 mm at the last column. |
| 2 across     | Two 50.8 × 25.4 mm stickers across a 101.6 mm row                                                                                   | Driver margins and printable width. Verify both codes.                 |
| 3 across     | Three 33 × 15 mm stickers, 104 × 15 mm driver row on the reference roll                                                             | Match backing, sensor, gaps and right edge. Feed ten rows.             |

## Stop and recover

For a five-carton test, confirm three, stop and expect 4/5 and 5/5. Repeat with three sent but only the first two usable before confirmation. Stop and enter two. The new job should contain 3/5, 4/5 and 5/5. Count only the contiguous usable prefix. Quarantine later duplicates. If all copies are usable, do not request another job. A completed batch has a separate full reprint. Never create another purchase to obtain replacement labels.

## Acceptance gates

- Hold 50 pieces on an estimate. Convert 20, return three and check the movement ledger, GST, credit note and outstanding balance. Confirm a reprint does not post stock. Reconcile the standalone and ERP records using [Shop connections](shop-overlaps.md). Pick one source per document.
- Disconnect a training till, enter five sales, reopen and reconnect twice. Confirm exactly five official numbers and five stock movements, then compare the CSV. Recheck in two tabs.
- Verify two independent logins and a restricted staff user. Compare access to product prices, printer settings, print queue, reports, offline drafts, exports and dealer links. Test both shops with the same SKU.
- For each plan and add-on check the access matrix, selected shop, terms, payment history, usage, expiry and failed renewal. Verify signatures and replay handling in a payment sandbox. Confirm the website add-on separately from one-time setup.
- Follow [AWS acceptance](aws-assistance.md) only with cost and document approval. Measure time to first result, missed rows, corrections, false matches, cost per accepted invoice and time to first scanned sticker. Exercise manual entry when the provider fails.
- Compare search, held estimate conversion, a partial return, reprint after a jam, an offline sale and end-of-day reconciliation on identical test stock in other POS products. Record the median and 95th percentile, failures, waste and operator corrections. Never assume parity from a vendor feature list.
