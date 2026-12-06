> **Superseded (6 Dec 2026)** by `docs/ceo/features/`. Kept for reference only; do not build from this file.

# F14 — Proposals & approvals engine

**Depends on:** F04, F07, F13 (uses F06, F10). **Read first:** `01` (D7, D8, rules 1–10), `02`, `04`, F03 §4 (step-up).
**Risk level: high.** This is the mechanism that lets AI and team members change the business. Every path must be permission-checked, re-validated at execution, idempotent and audited.

## Goal
Any change that needs the owner's judgement becomes a **Proposal** — created by a team member or by MBA (rules/AI) — with clear evidence, impact and risk. Authorized approvers **Approve / Reject / Request changes / Discuss**; approved proposals are executed automatically by MBA where possible, and their outcome is tracked.

## Core principles
1. **AI never decides amounts.** Any money value in an AI-originated proposal is computed by deterministic code from ledger data; the language model may only write the explanation text.
2. **Re-validate at execution.** Preconditions captured at proposal time are checked again right before executing; if anything changed → `stale` (needs re-approval).
3. **Separation of duties.** A proposer cannot approve their own proposal.
4. **Risk tiers drive authentication** (used in-app here and by email links in F15):
   - `low` — internal, non-financial (e.g. add compliance item, snooze a finding, add an Idea Tree node). Approver needs a valid session.
   - `medium` — external communication or operational changes (e.g. send a payment-reminder email, change venture stage). Approver needs a valid session.
   - `high` — money, books, prices, budgets (e.g. change capital envelope, record/reverse ledger entries, mark documents paid). Approver needs a session **and** step-up (`requireRecentAuth(300)`).
   - Permission mapping to the F04 matrix: `low` and `medium` require `proposal.approve.low_risk`; `high` requires `proposal.approve.high_risk`. In both cases the matched approval policy (§3) must also name the approver's role or user, and the approver needs access to the venture.

## In scope

### 1. Action catalogue (MVP executable kinds)
Each kind = zod payload schema + `riskTier` + `permissionForExecution` + `validate(tx, payload)` + `capturePreconditions(tx, payload)` + `execute(tx, payload, ctx)` (idempotent) + `describeChange(payload)` (before → after for UI/email) + optional `undo`.
| Kind | Tier | Executes |
|---|---|---|
| `capital_envelope.update` | high | F06/F07 envelope change with reason |
| `ledger.record_expense` / `ledger.record_income` | high | F07 builders (e.g. team reimbursement claims) |
| `ledger.reverse_entry` | high | F07 reversal |
| `money_document.mark_paid` | high | F07 payment posting |
| `contact.send_email` | medium | F10 1:1 email (e.g. payment reminder) — body shown in full before approval |
| `venture.change_stage` | medium | F06 transition; payload must include the completed gate checklist |
| `compliance_item.add` | low | F13 compliance item |
| `advisor_finding.snooze` | low | F13 snooze |
| `idea_node.add` | low | F09 node |
| `manual` | n/a | No automatic execution: on approval it becomes an **assigned decision** (assignee, due date) that a person carries out and marks done — e.g. "Switch packaging supplier" |
New kinds are added only with this full contract and tests.

### 2. Tables
```
proposal (id, org_id, venture_id NULL, kind, title (≤ 140), rationale_markdown, evidence jsonb,         -- numbers, finding ids, source citations
  payload jsonb, preconditions jsonb, change_preview jsonb,             -- [{label, before, after}]
  cost_minor bigint NULL, currency NULL, expected_impact text NULL, risk_tier, source CHECK IN ('user','rule','ai'),
  proposed_by_user_id NULL, origin_finding_id NULL,
  status CHECK IN ('pending','changes_requested','approved','rejected','withdrawn','expired','stale','executing','executed','failed','done'),
  required_approvals int NOT NULL, expires_at, assignee_user_id NULL, due_date NULL,          -- for 'manual'
  executed_at NULL, execution_result jsonb NULL, error_code NULL,
  outcome CHECK IN ('worked','did_not_work','too_early','n_a') NULL, outcome_note NULL,
  created_*, updated_*, version)
proposal_decision (id, org_id, proposal_id, decided_by, decision CHECK IN ('approve','reject','request_changes'), note,
  channel CHECK IN ('app','email'), auth_strength CHECK IN ('session','step_up','email_token'),   -- email_token: low tier from email only (F15) created_at, UNIQUE (org_id, proposal_id, decided_by))
proposal_comment (id, org_id, proposal_id, author_user_id, body, created_at)
approval_policy (id, org_id, priority int, match jsonb,         -- {kinds?, ventureIds?, minAmountMinor?, tiers?}
  approver_roles text[], approver_user_ids uuid[], required_approvals int CHECK (1..3), allow_auto_approve bool DEFAULT false,
  created_*, version)
proposal_stats (org_id, kind, source, approved int, rejected int, worked int, did_not_work int, PRIMARY KEY (org_id, kind, source))
```

### 3. Default approval policy (seeded per org; editable by owner)
- `low`: owner, admin, or the venture's manager; 1 approval; auto-approve **allowed only if the owner explicitly enables it per kind**.
- `medium`: owner, admin, or venture manager; 1 approval.
- `high`: owner or admin; 1 approval; **2 approvals when cost ≥ ₹1,00,000** if the org has ≥ 2 owners/admins other than the proposer (otherwise 1, with a visible warning "Second approver not available").
- `high` is never auto-approvable. Policy edits require step-up and are audit-logged.
- Matching: highest-priority matching policy wins; if none matches → owner-only, 1 approval.

### 4. Lifecycle
- Create (`proposal.create`): validate payload → compute `change_preview`, `cost`, `preconditions` → choose policy → `pending` (expires in 7 days by default) → notify approvers (in-app bell; email hooks for F15).
- Decide (`proposal.approve.low_risk` / `.high_risk` per tier, matched policy, venture access, not the proposer, tier auth strength satisfied): record decision; when approvals reach `required_approvals` → `approved` → enqueue execution. Any reject → `rejected`. Request changes → `changes_requested` (proposer can edit → new version → `pending`, prior approvals cleared).
- Execute (worker, idempotency key `proposal:{id}:v{version}`): `withTenant` → re-check preconditions & permissions of the **last approver** → `executing` → `execute()` → `executed` with result, or `stale` (preconditions changed; approvals cleared, approvers notified) or `failed` (error code; nothing partial — single transaction where possible; external effects like email sent last and recorded).
- `manual` kind: `approved` → `executing` means assigned; assignee marks **Done** → `done`.
- Expiry job marks overdue pending proposals `expired`.
- Undo (where defined, within 24 h): creates an inverse proposal; for `low` tier executes immediately on the same approver's confirmation; for `high` it is a new high-tier proposal (step-up required).
- Outcome: 14 days after execution, the proposal appears in the briefing/console "Did it work?" (worked / did not work / too early); for `contact.send_email` payment reminders, outcome auto-computed (document paid within 14 days → worked). Update `proposal_stats`.

### 5. Proposal generation by MBA (rules + optional AI wording)
- From open findings (F13) via deterministic templates, e.g. `finance.receivables_overdue_30` → `contact.send_email` payment reminder (amount, invoice reference, due date filled by code); `finance.envelope_over_100` → `manual` "Review spend or raise envelope" with a suggested `capital_envelope.update` alternative computed from the overspend.
- Optional AI step (only if org AI access = `full`): rewrite `rationale_markdown` and the email body in the user's language and tone. Then **validate**: all numbers in the AI text must match the code-computed values (regex check of currency amounts and dates against evidence); otherwise fall back to the template text.
- Generation runs after advisor runs; max 5 new MBA proposals per venture per day; no duplicate open proposal for the same finding.

### 6. Screens
- **Approvals inbox** (bell + `/org/[slug]/approvals`): tabs *Waiting for me · Proposed by me · All*; filters (venture, tier, kind, source); cards with title, venture, tier badge, cost, proposer ("MBA" for rule/AI), age, expiry.
- **Proposal page**: what will change (before → after table), why (rationale + evidence with links to findings/ledger/sources), expected impact, cost, risk tier explanation, approvals progress (who approved, required), comments thread, buttons **Approve · Reject · Request changes**; high tier → step-up prompt; after execution shows result and Undo (if available).
- **Propose a change** (any user with `proposal.create`): from many places (finding panel, contact page, money document, Idea Tree node, or blank) — guided form per kind; `manual` kind for free-text proposals with optional cost estimate.
- **Settings → Approvals**: approval policies editor with plain-language summaries ("High-risk changes over ₹1,00,000 need 2 approvals: owner or admin").
- Notification bell count = proposals waiting for the current user.

### 7. API
`GET/POST …/proposals`, `GET …/proposals/{id}`, `POST …/proposals/{id}:approve|reject|request-changes|withdraw|edit|mark-done|undo|record-outcome`, `GET/POST …/proposals/{id}/comments`, `GET/PUT …/approval-policies`. Approve endpoint returns `STEP_UP_REQUIRED` for high tier without recent auth.

## Out of scope
Email approvals (F15), WhatsApp approvals, multi-step workflows beyond required approvals count, actions on external ad/WhatsApp platforms.

## Acceptance criteria
1. A member proposes `ledger.record_expense` ₹5,000 → owner approves with step-up → exactly one journal entry posted; proposal `executed` with entry link; audit shows proposer, approver, channel, auth strength.
2. The proposer cannot approve their own proposal (`PROPOSAL_SELF_APPROVAL`).
3. High-tier approval without recent auth returns `STEP_UP_REQUIRED`; after fresh sign-in the user must click Approve again (no auto-replay).
4. A ₹2,00,000 high-tier proposal in an org with 2 owners requires both; one approval leaves it `pending`.
5. If the envelope changed after the proposal was created, execution sets `stale` and nothing is changed.
6. Executing the same approved proposal twice (redelivered job) has one effect.
7. AI-reworded text containing an amount that differs from the computed evidence is rejected and the template text is used (unit test).
8. A rule-generated payment reminder proposal shows the full email body before approval; after approval exactly one email is sent and logged on the contact timeline; if the invoice is paid within 14 days the outcome becomes `worked`.
9. Users without venture access cannot see or act on that venture's proposals (API + leak tests).
10. Policy changes require step-up and are audit-logged.
11. Expired proposals cannot be approved (`PROPOSAL_EXPIRED`).

## Tests
Unit (policy matching, tier auth rules, state machine — table-driven transitions, number-consistency validator), integration (each action kind execute/stale/idempotent, permissions, step-up), e2e (propose → approve → executed; request changes loop; manual kind done; mobile).
