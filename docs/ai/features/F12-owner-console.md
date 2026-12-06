> **Superseded (6 Dec 2026)** by `docs/ceo/features/`. Kept for reference only; do not build from this file.

# F12 — Owner Console (portfolio dashboard)

**Depends on:** F07, F10, F11. **Read first:** `01`, `02`, `04`, F07 report definitions.

## Goal
The owner's home: in under 10 seconds, see how every venture and the whole portfolio are doing, what needs attention, and where money is going — with every number explainable.

## Metric definitions (show these in an "i" tooltip next to each metric; use exactly these)
| Metric | Definition |
|---|---|
| Revenue | Σ income-account credits − debits (incl. Sales Returns as negative) in the period |
| Net profit | Revenue − Cost of sales − Operating expenses (F07 P&L) |
| Gross margin % | (Revenue − Cost of sales) ÷ Revenue; "—" when Revenue = 0 |
| Cash | Σ balances of Bank + Cash accounts at the period end (excludes Razorpay Clearing, shown separately as "In transit") |
| Spent to date | Envelope **Burned** since the venture started (F07) |
| Net result to date | Cumulative net profit since the venture started |
| Envelope used % | (Burned + Committed) ÷ Allotted; "—" when Allotted = 0 |
| Estimated runway | Cash ÷ average monthly **net loss** of the last 3 full months. If the average is a profit → "Profitable (no burn)". Label: "Estimate". |
Periods: This month, Last month, This quarter, This FY (Apr–Mar), Last 12 months, Custom. All in org timezone.

## In scope

### 1. Summary store (performance + consistency)
- `venture_period_summary (org_id, venture_id, period_month date, revenue_minor, cogs_minor, opex_minor, net_profit_minor, burned_minor, currency, computed_at, PRIMARY KEY (org_id, venture_id, period_month))`.
- Updated by a worker job triggered after ledger postings (debounced per org, 30 s) and fully rebuilt nightly per org (`withSystem` fan-out → per-org `withTenant` job).
- Nightly **consistency check**: recompute from the ledger and compare; any mismatch → alarm + advisor finding (F13) + rebuild. The console header shows "Updated N min ago".
- Cash and envelope figures are read live (cheap queries), not from the summary.

### 2. Screen (`/org/[slug]/console`)
- **Header:** period selector, venture filter (multi-select; default all accessible), "Includes N of M ventures" note when some are hidden by access.
- **KPI cards:** Revenue, Net profit, Gross margin %, Cash (+ In transit), Estimated runway — each with change vs previous period and a sparkline; click → F07 report pre-filtered.
- **Ventures table:** venture (icon, name, blueprint chip), stage, revenue, net profit, gross margin %, envelope used % (bar with amber > 80%, red > 100%), spent to date, net result to date, health (from F13; "—" until available), last activity. Sortable; row click → venture overview.
- **Stage board:** columns Idea · Validation · Live · Paused with venture cards (drag not allowed here — stage changes go through the gate review in F06; clicking a card opens it).
- **Trend chart:** last 12 months revenue and net profit, stacked by venture (toggle), accessible chart (table fallback for screen readers).
- **Attention panel:** placeholders that F13 (Advisors) and F14 (Proposals) fill: top findings, pending approvals count.
- **Recent activity:** latest audit entries across accessible ventures (human-readable).
- Users without `finance.view` see Stage board, activity and non-money columns only (no money values in HTML or API payload).
- Mobile: KPI cards as a horizontal swipe row; ventures as cards; chart simplified.

### 3. API
`GET /v1/orgs/{slug}/console?period=&ventures=` returns KPIs, per-venture rows, trend series, metadata (`includedVentures`, `totalVentures`, `computedAt`). Money fields omitted entirely for users without `finance.view`.

## Out of scope
Custom dashboards, forecasting, budgets vs actuals by category, multi-currency.

## Acceptance criteria
1. Console figures equal F07 P&L/cash reports for the same filters on a fixture with 3 ventures and 12 months of data (to the paisa).
2. Runway shows "Profitable (no burn)" when the last 3 months average a profit, and the correct months when loss-making (fixture).
3. A user with access to 2 of 3 ventures sees "Includes 2 of 3 ventures" and consolidated totals exclude the hidden one.
4. A `member` (no `finance.view`) receives no money fields in the API response (contract test) and sees no money in the UI.
5. Posting a new expense updates the console within 60 s ("Updated" timestamp changes).
6. The nightly consistency check detects a deliberately corrupted summary row and rebuilds it.
7. Page loads in < 1.5 s (p95) for an org with 10 ventures and 50k journal lines (performance test on staging-sized data).
8. Every KPI tooltip shows the definition above.

## Tests
Unit (metric functions incl. zero/negative edge cases), integration (summary job, consistency check, permission shaping), e2e (console views, filters, drill-down, mobile), performance test script.
