# ERP • Direct Excel import

[ERP roadmap](../erp/README.md) E10 lists reading .xlsx directly as unfinished. Traders should be able to check a price list of new items, an opening count or a shop-in-shop sales report without retyping it or converting it to CSV. Read the workbook locally, then pass its values to the same server dry run and explicit save as pasted cells. Keep a source change from authorizing a different import.

## Scope and checks

| Control                                                                                                                  | Evidence                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| Items → Import from Excel reads a single values-only worksheet with shared and inline text, blanks, numbers and barcodes | Playwright workbook test checks a valid sheet and refuses stale or misleading input                                       |
| Stock → Opening stock and Sales → Shop-in-shop use the same reader                                                       | ERP Playwright paths check the stock total and store invoice with .xlsx, retaining pasted-cell error checks               |
| Never pick among sheets, evaluate a formula, accept a hidden row silently or expand an unbounded file                    | Workbook browser tests exercise invalid, oversized, ambiguous and formula files and verify that Save disappears           |
| Keep the existing CSV, TSV and paste flow, in English and Hindi                                                          | ERP desktop and phone tests plus the existing engine import suites                                                        |
| Access, negative stock and locked periods                                                                                | Existing API ERP integration tests and permissions remain authoritative. No new endpoint, SQL, posting, stock or tax rule |

Use the existing fflate version for bounded ZIP extraction, browser XML parsing and the current engine header mappers. The only new data path is inside the web app. Excel may already have lost digits from long numeric identifiers. Require text for those identifiers. Reject unsupported presentation formats when a displayed value could differ from the stored value. Older .xls and macro workbooks remain outside this change.
