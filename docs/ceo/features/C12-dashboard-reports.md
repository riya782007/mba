# C12 — Dashboard and reports

**Depends on:** C06, C09, C10. **Read:** `docs/ceo/02-menu-and-onboarding.md` §4.

## Goal

Owners open CEO and immediately see today's money and what needs them.

## Scope

1. Dashboard tiles (today, vs same day last week): sales ₹, bills, pieces, cash/UPI/bank received, khata collected; held bills; website orders to accept (if on); top 10 designs this week; running out (stock ≤ threshold); khata due. Salesperson sees own numbers only.
2. Reports: Sales register (by date/type/counter/salesperson; includes every document type), Item-wise (pieces, value, by category), Staff sales, Hourly, Day close (cash count vs system, UPI, bank; signed off by cashier), GST summary (tax invoices + all other sales listed), Profit (needs `reports.profit`).
3. Export CSV/XLSX for every report.
4. Numbers come from SQL views/RPCs with tests; dashboard cached 60 s per shop.

## Acceptance

- Report totals equal bill totals for a seeded month (tests).
- Day close mismatch shows the difference and who closed.
- No report ever scales or hides amounts.

## Out of scope

AI "Ask CEO" questions (later feature after reports are trusted).
