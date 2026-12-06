> **Superseded (6 Dec 2026)** by `docs/ceo/features/`. Kept for reference only; do not build from this file.

# F16 — Agency Blueprint: projects, milestones, client portal, milestone invoices

**Depends on:** F07, F10, F14. Enabled only for ventures with Blueprint `agency_project_services` (stage `validation` or `live`). **Read first:** `01`, `02`, `04`.

## Goal
For project-per-sale businesses (agencies, consultancies, studios): every won deal becomes a project with a timeline, people assigned, a client who can follow progress and approve milestones in a portal, and invoices raised per milestone — with project margin visible to the owner.

## In scope

### 1. Tables (all tenant tables with RLS + venture access)
```
project (id, org_id, venture_id, code text (e.g. "PRJ-0012", unique per venture), name, client_contact_id (F10, required),
  status CHECK IN ('planned','active','on_hold','completed','cancelled'), start_date, target_end_date,
  contract_value_minor bigint NULL, currency, billing_model CHECK IN ('fixed_milestones','time_and_materials'),
  manager_user_id, created_*, updated_*, version)
milestone (id, org_id, project_id, position int, title, description, start_date, due_date,
  status CHECK IN ('not_started','in_progress','submitted','client_approved','changes_requested','done'),
  amount_minor bigint NULL,                  -- billable on approval (fixed model)
  depends_on_milestone_ids uuid[] DEFAULT '{}', assignee_user_ids uuid[], assignee_contact_ids uuid[],  -- staff and freelancers
  submitted_at, client_decision_at, client_decision_by_portal_user_id NULL, created_*, updated_*, version)
project_comment (id, org_id, project_id, milestone_id NULL, author_type CHECK IN ('member','client'), author_id, body, attachment_keys text[], visible_to_client bool, created_at)
timesheet_entry (id, org_id, project_id, milestone_id NULL, user_id, work_date date, minutes int CHECK (1..1440), note, created_at, updated_at,
  UNIQUE (org_id, user_id, project_id, milestone_id, work_date))
member_cost_rate (org_id, venture_id, user_id, hourly_cost_minor bigint, currency, effective_from date, PRIMARY KEY (org_id, venture_id, user_id, effective_from))
client_portal_access (id, org_id, project_id, email citext, portal_user_id uuid NULL (app_user), invited_by, status CHECK IN ('invited','active','revoked'),
  token_hash bytea, expires_at, created_at)
invoice (id, org_id, venture_id, project_id NULL, milestone_id NULL, number text (e.g. "INV/2026-27/0042", unique per legal entity per FY; gapless),
  legal_entity_id NULL, client_contact_id, issue_date, due_date, line_items jsonb, subtotal_minor, gst_minor, total_minor, currency,
  place_of_supply_state char(2) NULL, client_gstin NULL, status CHECK IN ('issued','partially_paid','paid','cancelled'),
  money_document_id uuid NOT NULL,   -- F07 unpaid income document (Accounts Receivable)
  pdf_s3_key, created_*, version)
```
- Add nullable `project_id` dimension to `journal_line` and `money_document` (migration) so costs (freelancers, expenses) can be tagged to a project.
- Invoice numbering gapless per legal entity per FY (counter table, `FOR UPDATE`). Cancelling an issued invoice posts a reversal (F07) and marks `cancelled`; the number is never reused.

### 2. Projects (venture rail → Delivery)
Second-level menu: PROJECTS: All projects · Timeline | TIME: Timesheets | BILLING: Invoices.
- **New project**: from a contact (client) or blank; choose template (Blueprint provides 3 starter milestone templates: Website build, Marketing retainer setup, Consulting engagement — editable), contract value, billing model, start date (milestone dates computed from template durations, skipping Sundays by default).
- **Project page**: header (code, client, status, manager, contract value, margin chip for finance users), milestones list with dependencies, **Timeline** (Gantt-style bars; drag to change dates only for users with `project.edit`; dependency violations warned), assignees, comments (internal vs visible to client), files, activity.
- **Project financials** (finance users): Contract value, Invoiced, Received, Costs (tagged expenses + freelancer payments + timesheet cost = Σ minutes × hourly cost rate), **Project margin** = Invoiced revenue − Costs, margin %. Clearly label timesheet cost as "internal cost estimate".
- **Timesheets**: weekly grid per user; quick log from milestone; managers see team totals; locked once the week is approved by the project manager (approval simple flag, not F14).

### 3. Client portal
- Owner/admin/project manager invites a client email to a project → email with an invite link (token hashed, 7-day expiry). The client signs in with **Cognito email OTP** (same user pool; they become an `app_user` but **not** an org member).
- Portal routes `/portal/{projectRef}`: project status, milestone timeline (titles, dates, status), deliverables/files marked visible to client, comments visible to client, **Approve milestone** / **Request changes** (with comment) on `submitted` milestones, invoices (view/download PDF, status), payment instructions (bank/UPI details from the legal entity's settings).
- **Security model:** portal requests never set `app.org_id`. All portal reads/writes go through SECURITY DEFINER SQL functions (e.g. `portal_get_project(project_ref, user_id)`, `portal_decide_milestone(...)`) that verify an `active` `client_portal_access` for that user and project and return **only portal-safe columns**. No internal comments, costs, margins, other projects, other clients or member emails are ever returned. Cover with dedicated leak tests.
- Client decisions write `milestone.status`, `client_decision_*`, a `project_comment`, an `interaction` on the client contact (F10) and an audit entry (`actor_type='user'` with portal flag).
- Revoking access takes effect immediately.

### 4. Milestone → invoice
- When a fixed-model milestone becomes `client_approved` (or a member marks `done` for T&M billing periods), users with `ledger.post` on the venture see **Create invoice** pre-filled (amount, GST from venture/legal-entity settings, client GSTIN and place of supply from the contact; line items editable).
- Issuing an invoice (a normal accounting action by a permitted human, not a proposal) creates: invoice number → F07 unpaid **income document** (Dr Accounts Receivable / Cr Service Revenue / Cr GST Output) tagged with venture + project → PDF (server-side render) → optional email to the client contact (F10 email path) and visibility in the portal.
- Invoice PDF must include the fields required for a GST tax invoice when the legal entity has a GSTIN (supplier name/address/GSTIN, invoice number and date, recipient name/address/GSTIN if registered, place of supply, description, taxable value, tax rate and amount split into CGST/SGST or IGST, total). **Get the template reviewed by a CA** and list the review in the PR; if the entity is not GST-registered, title it "Invoice" (not "Tax Invoice") and show no GST.
- Payments are recorded via F07 (mark paid / partial); F13 overdue rules and F14 payment-reminder proposals apply automatically.

### 5. Permissions (extend F04 matrix with tests)
`project.view` (venture access), `project.edit` (owner, admin, manager), `project.portal.manage` (owner, admin, manager), `timesheet.log` (owner, admin, manager, member on accessible ventures), `timesheet.approve` (owner, admin, manager), `invoice.issue` = `ledger.post`, `invoice.cancel` = `ledger.reverse`. Finance figures still require `finance.view`.

### 6. API
CRUD `…/ventures/{ref}/projects`, `…/projects/{id}/milestones` (+ reorder, dependencies), `…/projects/{id}/comments`, `…/timesheets`, `…/member-cost-rates`, `…/projects/{id}/portal-access`, `…/invoices` (+ `:cancel`, PDF download), portal endpoints under `/v1/portal/...`.

## Out of scope
Payment links/online collection, recurring retainers, resource capacity planning, proposals/quotes documents, e-invoicing (IRN).

## Acceptance criteria
1. Creating a project from the "Website build" template generates milestones with dates that respect dependencies and skip Sundays.
2. A client can see only their project's portal-safe data; attempts to read another project, internal comments, costs or member emails fail (dedicated leak tests on every portal function).
3. Client approves a submitted milestone → status `client_approved`, interaction logged on the contact, team notified.
4. Issuing an invoice posts Dr AR / Cr Service Revenue / Cr GST Output for the right venture and project, numbered gaplessly per entity per FY; cancelling posts a reversal and never reuses the number.
5. Project margin = invoiced − (tagged costs + timesheet cost) matches a fixture to the paisa; visible only to finance users.
6. Invoice PDF for a GST-registered entity contains all fields listed in §4 (snapshot test); non-registered entity shows "Invoice" without GST.
7. Overdue invoice triggers F13 finding and an F14 reminder proposal.
8. Revoked client access blocks the next request immediately.

## Tests
Unit (date scheduling, margin, numbering), integration (portal functions, invoice posting, permissions), e2e (project lifecycle, client portal approve/request changes, invoice issue → paid).
