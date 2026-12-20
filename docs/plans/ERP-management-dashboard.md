# ERP management dashboard

Give the trader a single place in **ERP → Dashboard** to compare goods sales and gross margin, see where stock is ageing, and understand the money tied up in trading. Keep the existing ERP report entitlement, tenant isolation and access rules. No posting, database migration or changes to permissions.

## Definitions

- Net merchandise sales follow the sales register, excluding GST, service invoices and unmanaged franchise reports. Signed POS, wholesale and shop-in-shop lines include returns. Gross margin uses line cost. Show the weighted margin rate only for positive net sales. Flag sales involving negative stock because subsequent settlement can affect ledger COGS.
- Compare the selected period with the immediately preceding equal number of days. Use inclusive India dates. Support a full leap year. Present missing sales days as zero and expose the dates and figures behind the chart.
- Reconstruct FIFO layer balances from signed stock movements through the cutoff for both the dashboard and Stock ageing. Age from receipt, keeping 30, 60, 90 and 180 in the lower band. Show over-90-day exposure and the stores holding it. Flag any negative historical layer separately.
- Trade working capital is posted inventory, goods in transit, job work and customer receivables less vendor payables and uninvoiced receipts. Use the system accounts at period end, preserving advances. Exclude cash, tax, financing and custom accounts. Show the bridge and any stock-to-ledger difference. Missing or pending finance must never appear as a zero balance.

## Acceptance tests

| Merchant check                                                                                                                                                       | Test                                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Net sales, costs, weighted gross margin, previous period, returns, zero base, negative margin, exact paise and overflow                                              | ERP core dashboard unit tests                                                                         |
| Dated inventory, all five bands, layer changes after cutoff, signed advances, incomplete books, operating capital and variances                                      | ERP core and ERP sales PostgreSQL integration                                                         |
| Figures tie to the existing register and posted accounts, exclude services from goods, handle unassigned sales and isolate units and tenants                         | ERP sales and retail integration tests with real documents                                            |
| Invalid periods, unsupported store-level scope and cashier access are refused                                                                                        | ERP API integration tests                                                                             |
| Quick periods, custom dates, entity selection, comparison and trend details, store analysis, ageing and capital breakdown, export, errors, empty results and refresh | Desktop and phone Playwright with synthetic data in English and Hindi, accessibility and width checks |

## Delivery

Add a report kind to the contracts and aggregate each source independently in one SQL snapshot. Keep formulas in ERP core. Load only when Dashboard opens. Avoid per-store queries and truncated register totals. Use responsive tables, keyboard controls, export and dated filters. Verify the build and CI and include screenshots with the PR.
