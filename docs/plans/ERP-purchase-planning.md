# ERP replenishment and purchase planning

Extend **Reports → Restock suggestions** and expose the same read-only planner in **ERP → Purchase planning**. Help a trader decide what to move, which incoming orders to follow up and what to request from each vendor. Keep ERP report permissions, tenant isolation and the existing purchase approval process. No migration, order creation, automatic transfer, vendor contact or posting.

## Decisions

- Net sales over 7–365 days drive a run-rate forecast. Editable lead time adds to the desired cover after delivery. Use current physical stock for the run-out estimate. Approved orders and in-transit transfers reduce planned purchases, with no promise about arrival. The sales cutoff controls the demand window and price date. Inventory and open documents are live.
- Deduct receipts from approved purchase lines. Keep store-bound supply at its destination. Allocate existing spare stock first, then incoming warehouse supply once within its legal entity. Apply store filters after allocation. Retain negative balances and round the exact target up once in the selling unit.
- Use the existing effective SKU-over-style pricing rule per active vendor. Recommend the lowest applicable pre-GST list rate, breaking ties by code. Show price basis, effective date and alternatives. Separate entities and vendors, keep unknown prices out of totals, and distinguish a listed zero from no rate.

## Acceptance tests

| Check                                                                                                                                               | Proof                                                                                        |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Stock coverage, urgency, net returns, exact fractional and whole-unit targets, safe amounts, avoiding duplicate allocations and cross-entity supply | ERP core restock and purchase planning tests                                                 |
| Effective rates by SKU and style, future prices, ties, alternate quotes, unpriced rows and signed-off commitments                                   | Core purchase planning tests and PostgreSQL ERP retail scenario                              |
| Draft, approved, partially received and closed orders, transfer priority, inactive records, filtered totals, scope and cashier denial               | ERP API integration with real orders and goods receipts, core tests and existing report gate |
| A buyer can adjust inputs, inspect forecasts, review group estimates, export CSV and clear stale results on phone and desktop                       | Playwright in English and Hindi with fixture prices and accessibility checks                 |

## Delivery

Write tests first. Extend ERP core, the strict restock command, the existing report query and the bilingual view. Use one database snapshot for stock, open demand, commitments and rates. Do not truncate purchasing totals for large catalogues. Keep an operator guide, screenshots and test results on one PR.
