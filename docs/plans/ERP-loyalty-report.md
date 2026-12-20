# ERP loyalty reconciliation

After E18, an accountant needs to check what the business owes in points at month end and locate any difference by legal entity. Add **ERP → Reports → Loyalty reconciliation** to the existing report command. Keep it read-only under existing report rights and tenant isolation. No new tables, migration, posting, expiry run, GST or permission change.

## Acceptance and tests

| Merchant check                                                                                                                                                                  | Test                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Show opening, earned, redeemed, refunded, reversed, expired and closing points and paise. Preserve amounts booked at different point rates and reject unsafe totals.            | `packages/erp-core/test/loyalty-report.test.ts`                          |
| Compare each closing amount with credits less debits in the loyalty liability account (2410). Opposite differences remain visible and an absent account cannot appear balanced. | Core tests and `apps/api/test/accounts.integration.test.ts` ERP retail   |
| Include both boundary dates. Count expiry only when recorded. Show the earlier closing after later expiry and reconcile a real return to its journal.                           | ERP retail integration with PostgreSQL                                   |
| Reject invalid dates and store-only scope, isolate units, omit customer data and keep counter-only users out.                                                                   | ERP integration and role checks                                          |
| Show a bilingual report with dates, per-entity differences and CSV export. Clear obsolete results on filter changes and check mobile layout and accessibility.                  | `apps/web/e2e/erp.spec.ts` with synthetic fixtures on desktop and mobile |

## Implementation and rollout

Extend `packages/contracts/src/erp.ts` and `apps/api/src/erp-reports.ts`. Read the movement and journal totals separately in one tenant-scoped query. Use `@mba/erp-core` for reconciliation and `apps/web/components/erp-reports.tsx` for presentation. The report measures posted obligations, not the points available to spend at the counter. Keep the change in review until the existing loyalty migration is confirmed on the target database.
