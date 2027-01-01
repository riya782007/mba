# Purchase bill to stickers

Use **Labels → Purchase** for a new inward bill. If the receipt is already in ERP, open that receipt and print its labels there. Recording it in Purchase as well would add stock twice.

## At the counter

1. Choose a rack. Confirm the supplier, bill number and date. Enter the number of merchandise rows, excluding headings, taxes and totals.
2. Select up to eight photos or PDF pages for one bill. Tap a thumbnail to check page order. Only page one can be kept. Each page uses the reader and retries can consume extra allowance. Only exact, numbered overlaps at the page boundary are removed. Check unnumbered repeats and compare the final quantities and total. If the supplier, number or date conflicts, use the correct pages or paste rows. Use a photo only with permission. **Crop photo** trims the background on the device. Keep the column headings, first and last row, and total visible. Check the frame before using **Read bill photo**. Only reading sends the picture for processing.
3. **Worksheet** puts common columns beside the photo. **All columns** also shows the paper serial, colour and unit. Use **Details** on one row for supplier matches, pack suggestions or a missing field. A row with only a design code can still have a correct amount.
4. For the same item on several lines, tick those rows or type their displayed positions, e.g. `1–3, 5`. A range uses the first column, even if the supplier repeats a serial. Enter a shared name or preview **Use article codes**. The latter offers a recent, unambiguous name from that supplier when available, otherwise the code. Check the suggestions before applying.
5. **Markup** is a whole percentage of cost for this edit. For ₹9.45 per piece, 50% gives ₹14.175, rounded up to ₹14.20. The shop rule rounds up to ₹0.20 below ₹20 and ₹2 at or above ₹20. Prices already typed are retained. **Apply** fills blanks only. It does not change the shop default. Use **Undo** before the next edit if needed.
6. **Bill costing** is for a supplier who writes rates his own way. Fill **Multiply ×** and **Less %** and choose **Apply**: cost = printed rate × multiply, less %, and the line total follows. The printed rate stays on the row, so new terms recalculate from the bill and **Put the bill's costs back** undoes it exactly. Filled selling prices stay. Compare rounded unit costs with the supplier total. If a difference remains, ask the supplier about rounding before saving. The owner can **Save for this supplier**, so the next bill from them fills the boxes. Rows whose selling price is over 10× the cost are flagged as a likely misread.
7. **Row photos** (Stock plan; owner or staff who may edit the catalogue): 📷 on a row adds a photo of that piece. When the bill is saved, each photo goes to the catalogue item its row became; rows that land on the same item use the first photo. Drafts do not keep photos.
8. **List online** (owner, with the website plan and that channel switched on in Website): tick **Shop website** and/or **Trade portal** above Save. When the bill saves, its items are listed there; nothing already listed is removed, and the choice is remembered on that device. If new items already go on the shop website by themselves, only the trade portal is offered. A visible design needs available stock and the price for that channel. The trade sheet also needs a photo. Check the readiness count on each channel. Preview mode does not confirm live publication.
9. **Edit in bulk** can replace values, including selling price. Check the selection first. With no selection, it applies to all rows. Confirm before replacing existing entries. Enter moves down, Shift+Enter moves up and Ctrl+D copies from the cell above.
10. Open **Sticker preview** and choose a row. Verify the quantity printed on each pack and compare the sticker dimensions and DPI with the counter. The code is a sample. Staff with printer setup permission can preview fields and half-millimetre shifts. Save a profile change only after checking the counter name. Test the actual printed code after saving the bill.
11. Check cost, selling price, GST, freight, totals and any highlighted differences. Save once. On a new printer, check one test row before approving the remaining labels.

## When reading fails

- **Quick entry** accepts `TIKA 019430 4x12 53`. Read the preview as 48 pieces at ₹53 each, four labels of 12, goods worth ₹2,544. Enter adds the row. A number-led next design can carry the previous name. Verify the preview. When the price is per box instead, choose Box in the worksheet and use the actual box count, pieces per box and box cost.
- **Paste lines** accepts tab-separated rows copied from Excel without headings. Use item, article, quantity, cost per billed unit and an optional printed amount. Keep the separator for a blank item or article. Choose one billed unit for that paste. Paste again for a different unit. Valid lines append together, up to 250 total.
- A missing paper serial offers a blank row. Compare the paper before inserting. Use the correct count for the reviewed lines. Never use made-up amounts to make a bill balance.

## Pack and reprint checks

For 47 pieces packed in sixes, expect seven labels of six and one of five. A blank sticker count follows the pack rule. Zero still receives stock but omits those labels. Use extra copies for full packs only. Choose one label per pack for an odd last packet, then reprint the saved row if needed.

To divide a mixed line into designs, select one article and choose **Split into designs**. The worksheet splits at packet boundaries, suffixes the codes and keeps the same purchase value. Review each generated code against existing stock. Check the updated line count. Reconcile any original short reading before splitting.

For a completed batch, use **Print queue → Reprint from saved bill** and check the row and count. This queues the saved label data and leaves stock unchanged. For an interrupted batch, count only usable labels since the last confirmation and choose **Reprint remaining**. Check each counter separately.

## Three codes that look alike

Rungnna's labels carry three different codes. Newvora keeps them apart:

| Code                         | What it is                                                                                           | Where it comes from                                                               | Used for                                                                                                                                   |
| ---------------------------- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| **Article (reference) code** | The supplier's design number, e.g. `1069`                                                            | The bill, read or typed in the worksheet                                          | Filling a blank name from that supplier's history (**Use article codes**), and telling designs apart when splitting                        |
| **Cost code**                | The purchase cost written in the shop's own letter word, with the packet size at the end (`…X12PCS`) | The owner's cost-code word in Shop rules; sealed and never shown in full to staff | Printed on the sticker so only the shop can read its cost. The packet ending follows the label's own quantity                              |
| **Old-software QR**          | The full QR of a sticker printed by the earlier software (seven `~` fields)                          | Scanning a working old sticker                                                    | Billing reads it as it is. **Quick label → Copy old QR** reprints it exactly; a damaged or partial QR can still be billed but never copied |

Do not type a cost code or an old QR into the article column. They are read from the shop settings and the scanner.

## Still to check in a shop

These pass the browser tests with sample data but need real stock before rollout:

- Print and scan one label per printer and roll size after any preview adjustment.
- Split designs on real mixed lines and compare each new code with existing stock.
- Bill a few old-software stickers, including worn ones, and copy one that still scans.
- Read the cost code on a printed sticker with the owner's word.
- Read photos of real supplier bills. The browser tests use a simulated reader reply.

**Two tags per piece.** Choose **2** in the print queue to print one tag inside the pack and another outside. If five individual tags come out before a jam, count two complete sets. Remove the loose fifth tag and reprint from the third set. Check the tag setting before resuming. Stock is unchanged.
