> **Superseded (6 Dec 2026)** by `docs/ceo/features/`. Kept for reference only; do not build from this file.

# F07 — Money core: double-entry ledger, capital envelope, income & expenses, P&L

**Depends on:** F06. **Read first:** `01` (§5 money rules), `02`, `04`, F04 matrix, F06.
**Risk level: highest.** Founders will decide where money goes from these numbers. Write tests first. Have a chartered accountant review the chart-of-accounts template and journal mappings before merge (list them in the PR).

## Goal
A correct, immutable bookkeeping core that non-accountant founders can use ("Record expense", "Record income") while producing proper double-entry books an accountant trusts — with per-venture, per-entity and consolidated profit, and a live capital envelope.

## Design principles
- One chart of accounts per **organization**. Every journal line carries **dimensions**: `venture_id` (required for income/expense lines), `legal_entity_id` (optional), later `contact_id` (F10) and `idea_node_id` (F09).
- MVP: **single currency per organization** (the org's base currency). Multi-currency is out of scope; reject other currencies with `CURRENCY_NOT_SUPPORTED`.
- Financial year: **1 April – 31 March** (India) by default; configurable per org (`fy_start_month`).
- Founders see plain language; accountants see accounts, entries and trial balance.

## In scope

### 1. Tables
```
ledger_account (id, org_id, code text, name text, type CHECK IN ('asset','liability','equity','income','expense'),
  subtype text, is_system bool, parent_id uuid NULL, archived_at, created_*, updated_*, version,
  UNIQUE (org_id, code))
journal_entry (id, org_id, entry_number text NOT NULL, fiscal_year text NOT NULL, entry_date date NOT NULL,
  description text NOT NULL, source_type CHECK IN ('manual','expense','income','payment_received','bill_paid',
  'capital_introduced','reversal','opening_balance','integration'), source_ref text NULL,
  reverses_entry_id uuid NULL, attachment_keys text[] NOT NULL DEFAULT '{}',
  idempotency_key text NULL, created_by uuid NOT NULL, created_at timestamptz NOT NULL,
  UNIQUE (org_id, entry_number), UNIQUE (org_id, idempotency_key), UNIQUE (org_id, reverses_entry_id))
journal_line (id, org_id, entry_id, line_no int, account_id, debit_minor bigint NOT NULL DEFAULT 0 CHECK (debit_minor >= 0),
  credit_minor bigint NOT NULL DEFAULT 0 CHECK (credit_minor >= 0), currency char(3) NOT NULL,
  venture_id uuid NULL, legal_entity_id uuid NULL, contact_id uuid NULL, idea_node_id uuid NULL, memo text NULL,
  CHECK ((debit_minor > 0) <> (credit_minor > 0)),      -- exactly one side
  UNIQUE (org_id, entry_id, line_no), composite FKs with org_id)
entry_number_counter (org_id, fiscal_year, last_value bigint, PRIMARY KEY (org_id, fiscal_year))
ledger_period_lock (org_id PK, locked_through date NOT NULL, locked_by, locked_at)
money_document (id, org_id, venture_id, kind CHECK IN ('expense','income'), status CHECK IN ('paid','unpaid','partially_paid'),
  contact_id NULL, category_account_id, amount_net_minor, gst_minor, total_minor, currency, document_date, due_date NULL,
  payment_account_id NULL, reference text NULL, note text NULL, attachment_keys text[], posting_entry_id uuid NOT NULL,
  created_*, version)        -- the founder-friendly record; the ledger entry is the truth
money_document_payment (id, org_id, document_id, amount_minor, paid_on date, payment_account_id, posting_entry_id)
```
Database enforcement (not just code):
- **Balance trigger:** a `DEFERRABLE INITIALLY DEFERRED` constraint trigger on `journal_line` checks at commit that each touched entry has ≥ 2 lines, Σdebit = Σcredit, Σdebit > 0, and one currency per entry → else `LEDGER_UNBALANCED`.
- **Immutability triggers:** any UPDATE or DELETE on `journal_entry` / `journal_line` raises `LEDGER_IMMUTABLE` (also revoke the grants from `mba_app`).
- **Period lock trigger:** inserting an entry with `entry_date <= locked_through` raises `PERIOD_LOCKED`.
- Entry numbers: `JV/<FY>/<6-digit seq>` (e.g. `JV/2026-27/000123`) allocated from `entry_number_counter` with `SELECT … FOR UPDATE` in the same transaction (gapless per org per FY).
- `income`/`expense` type lines must have `venture_id` (CHECK via trigger joining account type).

### 2. `packages/ledger` (domain service; unit tested to ≥ 95%)
- `postEntry(tx, draft)` — validates (accounts exist, active, same org; amounts > 0; balanced; date not locked; currency = org base), allocates number, inserts, writes audit. Idempotent by `idempotency_key`.
- `reverseEntry(tx, entryId, reason, date)` — posts mirror entry with `reverses_entry_id`; an entry can be reversed once (`ENTRY_ALREADY_REVERSED`); reversing a reversal is not allowed.
- Founder-friendly builders that produce drafts:
  - **Expense** (paid): Dr category expense (net) [+ Dr `GST Input Credit` (gst)] / Cr payment account (total). Unpaid: Cr `Accounts Payable` instead.
  - **Income** (received): Dr payment account (total) / Cr income category (net) [+ Cr `GST Output Payable` (gst)]. Unreceived: Dr `Accounts Receivable`.
  - **Payment of an unpaid expense**: Dr Accounts Payable / Cr payment account. **Receipt against unpaid income**: Dr payment account / Cr Accounts Receivable. Partial payments allowed; overpayment rejected (`PAYMENT_EXCEEDS_BALANCE`).
  - **Paid personally by owner**: payment account = `Owner's Capital` (or `Director/Partner Loan` per entity type — choose by legal structure; document mapping).
  - **Capital introduced**: Dr bank / Cr Owner's Capital (or Share Capital for companies).
  - **Opening balances** (accountant only): manual multi-line entry.
- **GST eligibility rule:** post GST to `GST Input Credit` only when the venture's legal entity has a GSTIN **and** the user leaves "Input credit claimable" ticked (default ticked when a GSTIN exists). Otherwise the GST paid is part of the cost — add it to the expense/asset line (no GST Input line). Likewise, `GST Output Payable` is used only when the entity has a GSTIN; unregistered businesses cannot enter GST on income (field hidden, API rejects with `GST_NOT_REGISTERED`).
- GST in MVP is **recorded, not computed**: the user enters the GST amount (or picks a rate from a configurable `gst_rate` list — data, not code — and the app computes `gst = round(net × rate)`), with optional split fields CGST/SGST/IGST stored in line memo metadata. No return filing. Show a note: "GST shown for your records; file returns with your CA."
- Manual journal (accountant/owner/admin only): any balanced multi-line entry.

### 3. Chart-of-accounts templates (data in `packages/ledger/templates`)
Seeded on first use of Money in an org, based on the Blueprints of its ventures (union; idempotent). Base template (codes indicative, CA to review):
- Assets: 1000 Bank, 1010 Cash in hand, 1100 Accounts Receivable, 1200 GST Input Credit, 1300 Inventory (D2C), 1500 Fixed Assets, 1600 Security Deposits
- Liabilities: 2000 Accounts Payable, 2100 GST Output Payable, 2200 TDS Payable, 2300 Owner/Director/Partner Loan
- Equity: 3000 Owner's Capital / Share Capital, 3100 Retained Earnings
- Income: 4000 Sales — Products (D2C), 4010 Service Revenue (Agency), 4100 Other Income
- Cost of sales: 5000 Product Cost (D2C), 5010 Packaging, 5020 Shipping & Courier, 5030 Payment Gateway Fees, 5100 Freelancers on Projects (Agency)
- Expenses: 6000 Advertising & Marketing, 6010 Influencer Marketing, 6100 Salaries, 6200 Rent, 6300 Software & Subscriptions, 6400 Professional Fees, 6500 Bank Charges, 6600 Travel, 6700 Office & Admin, 6900 Miscellaneous
(Use `subtype` for report grouping: `cogs` for 5xxx, `operating_expense` for 6xxx.) Users may add/rename/archive non-system accounts; system accounts (bank, cash, AR, AP, GST, capital, retained earnings) cannot be archived.

### 4. Capital envelope (extends F06)
For each venture, over the envelope's life:
- **Allotted** = `capital_envelope.allotted_minor`.
- **Burned** = Σ(debit − credit) on `expense` accounts + `Fixed Assets` + `Inventory` lines tagged with the venture (posted entries, net of reversals).
- **Committed** = open Accounts Payable balance for the venture (unpaid expense documents). (F14 adds approved-not-executed proposal costs.)
- **Available** = Allotted − Burned − Committed (can be negative → "Over budget by ₹X").
- Show a stacked bar and the three numbers; each number drills into its lines.

### 5. Reports (all exportable to CSV; every figure drills down to lines)
- **P&L**: Revenue − Cost of sales = Gross profit; − Operating expenses = Net profit. Filters: period (month, quarter, FY, custom), venture(s), legal entity, consolidated (all accessible ventures). Comparison column (previous period).
- **Cash position**: balances of bank/cash accounts (org and per entity).
- **Receivables / Payables**: open documents with ageing buckets (0–30, 31–60, 61–90, 90+ days).
- **Trial balance** and **Account ledger** (accountant/owner/admin).
- Consolidated numbers include only ventures the user can access; the report header states "Includes N of M ventures" when some are hidden.

### 6. Exports
- **CSV** journal export (date, entry number, account code, account name, debit, credit, venture, entity, description).
- **Tally**: produce a CSV mapping file compatible with manual import, and Tally XML vouchers **only if** you can implement them from Tally's official XML/import documentation (link it in code). If not verifiable, ship CSV only and list Tally XML as an open question.

### 7. Screens (venture rail → Money; second-level menu)
PLAN: Capital envelope · Budgets (placeholder) | BOOKS: Expenses · Income · Unpaid (payables/receivables) · Journal (accountant) | REPORTS: Profit & Loss · Cash · Trial balance | SETTINGS: Chart of accounts · Period lock · Export.
- **Record expense / Record income** drawer: amount (net), GST (rate picker or amount), total (computed, read-only), date (default today in org tz), category (searchable, grouped), paid from / received into (or "Not paid yet" + due date), venture (pre-filled), reference, note, attachments (pre-signed S3 upload; pdf/jpg/png/heic ≤ 10 MB; type sniffed server-side). Shows a **preview of the journal lines** before saving (collapsed by default, visible for accountants).
- Documents list: filters (date, category, status, venture), totals row, bulk CSV export.
- Reverse action on an entry/document: reason required, confirm dialog, shows the reversal preview.
- Org-level **Owner Console** money cards come in F12; this feature exposes the report APIs.

### 8. API (all money as `{ amountMinor: string, currency }`)
`GET/POST/PATCH …/ledger/accounts`, `POST …/ledger/entries` (manual), `GET …/ledger/entries[?filters]`, `POST …/ledger/entries/{id}/reverse`, `GET/POST …/ventures/{ref}/money-documents`, `POST …/money-documents/{id}/payments`, `GET …/reports/pnl`, `…/reports/cash`, `…/reports/ageing`, `…/reports/trial-balance`, `…/reports/account-ledger`, `GET …/ventures/{ref}/capital-envelope` (allotted/burned/committed/available), `PUT …/ledger/period-lock`, `POST …/exports/journal`. Writes require `Idempotency-Key`.
New permission action: `ledger.period_lock` (owner, admin, accountant). Add to the matrix.

## Out of scope
Bank feeds/reconciliation, multi-currency, inter-company entries, GST returns/e-invoicing, TDS computation, depreciation, invoicing PDFs (F16 adds milestone invoices), budgets by category (placeholder only).

## Acceptance criteria
1. Posting an unbalanced entry via any path (service, SQL as `mba_app`) fails with `LEDGER_UNBALANCED`; nothing is written.
2. UPDATE/DELETE on posted lines fails (`LEDGER_IMMUTABLE`); corrections only via reversal; reversing twice fails.
3. Recording a paid expense of net ₹10,000 + GST ₹1,800 from Bank creates: Dr Advertising 10,000.00 · Dr GST Input 1,800.00 · Cr Bank 11,800.00; P&L shows expense ₹10,000.00 (GST excluded); envelope Burned increases by ₹10,000.00.
3a. The same ₹10,000 + ₹1,800 GST expense for a venture whose entity has **no GSTIN** posts Dr Advertising 11,800.00 / Cr Bank 11,800.00 (no GST Input line); income with GST for such a venture is rejected (`GST_NOT_REGISTERED`).
4. An unpaid expense increases Committed (not Burned); paying it moves nothing in P&L and reduces Committed to 0.
5. Entry numbers are gapless and unique under 50 concurrent postings (concurrency test).
6. Posting into a locked period fails with `PERIOD_LOCKED`.
7. P&L for FY 2026-27 (1 Apr 2026 – 31 Mar 2027) matches a hand-calculated fixture of ≥ 30 mixed transactions across 2 ventures, consolidated and per venture, to the paisa.
8. A user without `finance.view` cannot reach any money endpoint or page (403/404) and money cards are hidden.
9. Consolidated report for a user with access to 2 of 3 ventures shows "Includes 2 of 3 ventures" and excludes the third.
10. The same POST with the same Idempotency-Key twice creates one entry; with a different body → 422.
11. Changing org base currency after the first entry → `ORG_CURRENCY_LOCKED` (completes the F04 test).
12. CSV export totals equal the trial balance totals.

## Tests
Unit (builders, envelope maths, report aggregation, rounding, FY boundaries incl. 31 Mar/1 Apr in IST), property tests (random balanced entries keep trial balance at zero; reversals net to zero), integration (DB triggers, grants, concurrency, idempotency, permissions, RLS), e2e (record expense/income, unpaid → paid, reversal, P&L drill-down).
