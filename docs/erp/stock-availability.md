# Purchase planning by in-stock days

Under **ERP → Purchase planning** or **Reports → Purchase planning**, select **Demand basis → In-stock days**. Calendar days remain the default. Run **Show suggestions** and compare the target for each SKU with its calendar target. Export stock cover for all sizes, including lines that need no purchase. This report creates no orders and moves no stock.

- Each store, size and colour uses its own history. Net sales subtract returns. An observed day has a positive opening balance, a positive movement or a positive sale. Selling the last piece counts. A day without any of these signals does not. Stock on hand carries through days without transactions.
- The query groups movements into a single opening balance and daily changes. It counts intervals between changes without generating every store, SKU and date combination. It uses the same tenant transaction and statement snapshot as purchases and transfers.
- With at least seven observed days, divide net quantity by those days. Otherwise keep the full calendar window to avoid projecting a single launch day. No positive net sales means no forecast. Seven days is a planning safeguard, not a statutory rule.
- Multiply the unrounded rate by lead time plus cover, rounding up once to the sale unit. Preserve each donor's adjusted target. Allocate spare stock inside the same legal entity and count inbound supply once before pricing the remaining purchase.
- This estimates shelf availability from ledger evidence. It cannot distinguish pre-launch days, partial stockouts, shop closures, missing receipts or late offline bills. Check unusual increases before placing orders.

## Acceptance example

A store sells 28 black M tees net over 28 days, with availability on 14 days. With 7 days of lead time and 21 days of cover, the target changes from 28 to 56. Two on hand, one in transit, two on approved orders and five spare at a warehouse leave 46 to buy. At ₹300 each that is ₹13,800 before GST. A different size available for all 28 days keeps its calendar rate.
