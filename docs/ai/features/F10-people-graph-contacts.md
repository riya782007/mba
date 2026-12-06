> **Superseded (6 Dec 2026)** by `docs/ceo/features/`. Kept for reference only; do not build from this file.

# F10 — People graph: contacts, relationships, timeline, one-click contact

**Depends on:** F06 (F07 for money links). **Read first:** `01` (§5 rules 9, 12), `02`, `04`.

## Goal
One record per real person or company across all of a founder's ventures — customer in one, supplier in another, freelancer in a third — with a single history and one-tap Call / WhatsApp / Email, while never showing a restricted venture's dealings to people who can't access it.

## In scope

### 1. Tables
```
contact (id, org_id, kind CHECK IN ('person','company'), display_name (1–160), company_contact_id uuid NULL,
  emails citext[] DEFAULT '{}', phones text[] DEFAULT '{}',   -- E.164, normalized
  city text NULL, state_code char(2) NULL, gstin text NULL, tags text[] DEFAULT '{}', notes text NULL,
  data_source CHECK IN ('manual','import','integration','portal') NOT NULL,
  lawful_basis_note text NULL,           -- why the business holds this data (DPDP)
  do_not_contact bool DEFAULT false,
  created_*, updated_*, version, erased_at timestamptz NULL)
contact_relationship (id, org_id, contact_id, venture_id,
  role CHECK IN ('lead','customer','supplier','freelancer','employee','partner','investor','influencer','other'),
  status CHECK IN ('active','inactive') DEFAULT 'active', owner_user_id uuid NULL, since date NULL, meta jsonb DEFAULT '{}',
  created_*, updated_*, version, UNIQUE (org_id, contact_id, venture_id, role))
interaction (id, org_id, contact_id, venture_id uuid NULL,
  kind CHECK IN ('note','call','whatsapp','email','meeting','document','system'),
  direction CHECK IN ('outbound','inbound','internal') DEFAULT 'internal',
  occurred_at timestamptz, summary text (≤ 500), body text NULL, outcome text NULL,
  related_type text NULL, related_id uuid NULL,       -- e.g. money_document
  created_by, created_at)
```
- Normalize phones with libphonenumber (default region `IN`); store E.164; reject invalid (`INVALID_PHONE`).
- **Visibility rule (SQL function `app_can_see_contact(contact_id)` used in RLS):** owner/admin always; otherwise the user created the contact **or** the contact has a relationship with at least one venture the user can access, **or** the contact has no relationships at all (org-wide unassigned). `contact_relationship` and `interaction` rows with a `venture_id` additionally require `app_can_access_venture(venture_id)`.
- Interaction bodies may contain personal data: never logged; included in data export and erasure.

### 2. Screens
- **Org → People → Contacts** and **Venture → People**: data table (name, kind, roles chips per venture, last interaction, tags, city; finance users also see "Paid to / Received from" totals and "Owes you / You owe"), filters (venture, role, tag, last interaction range, has email/phone, do-not-contact), search, saved filters, CSV export (`contact.export`).
- **Contact page**: header (name, kind, company, tags, do-not-contact badge), **One-click contact bar** (Call · WhatsApp · Email · Log meeting), relationships per venture (only visible ventures), **timeline** (newest first, filter by venture/kind), money summary (finance users), notes.
- **One-click actions** (each logs an `interaction`):
  - **Call**: `tel:` link; after the user returns, prompt "How did it go?" (outcome + note) — optional.
  - **WhatsApp**: opens `https://wa.me/<digits-without-plus>` with an optional prefilled message (URL-encoded); log "WhatsApp opened" (MBA cannot see the conversation in MVP — say so in the UI).
  - **Email**: in-app composer sending through SES from MBA's sending domain with the sender's name ("Riya via MBA"), **Reply-To** = the user's email, 1:1 only (no bulk, max 20/user/hour), stored as an interaction; also a "Open in my mail app" (`mailto:`) option.
  - Blocked when `do_not_contact` is true (button disabled with reason).
- **Add/edit contact** drawer; **Add relationship** (choose venture you can access + role).
- **Import contacts (CSV)**: upload → column mapping → preview with duplicate detection (same email or phone in the org) → choose merge/skip/create → mandatory attestation checkbox ("I confirm the business has a lawful reason to store these people's details") + `lawful_basis_note` → import job (worker) → result report.
- **Merge duplicates**: pick primary; moves relationships, interactions and ledger references (`journal_line.contact_id`, `money_document.contact_id`) to the primary in one transaction; audit logged.
- **Erase contact (DPDP)**: owner/admin; confirm; clears personal fields (name → "Erased contact", emails/phones/notes/interaction bodies removed), keeps IDs so ledger history stays consistent; sets `erased_at`; audit logged.
- F07 integration: expense/income drawers get a contact picker (suppliers/customers of that venture first); documents show on the contact timeline as `document` interactions.

### 3. API
`GET/POST/PATCH …/contacts`, `GET …/contacts/{id}` (+ timeline with cursor), `POST …/contacts/{id}/relationships`, `POST …/contacts/{id}/interactions`, `POST …/contacts/{id}/email` (Idempotency-Key), `POST …/contacts/import` (+ status), `POST …/contacts/merge`, `POST …/contacts/{id}:erase`, `GET …/ventures/{ref}/contacts`. Register contacts in the command palette search and in the F04 data-export registry.

## Out of scope
WhatsApp Cloud API messaging, telephony/recording, inbox sync, bulk email, enrichment from third-party data providers.

## Acceptance criteria
1. A contact who is a supplier in Venture A and a customer in Venture B shows both relationships to an owner; a member with access to A only sees the supplier relationship and A's interactions only.
2. A contact related only to a restricted venture is invisible to members without access (list, search, direct URL, SQL leak test).
3. Phone "98765 43210" is stored as "+919876543210"; WhatsApp link uses "919876543210".
4. Email send creates exactly one interaction and one SES send even on double submit; Reply-To is the user's address.
5. Do-not-contact disables Call/WhatsApp/Email in UI and API (`CONTACT_DO_NOT_CONTACT`).
6. CSV import of 1,000 rows with 50 duplicates produces the correct preview counts and requires the attestation.
7. Merging two contacts moves ledger references; P&L by contact totals are unchanged in sum.
8. Erasing a contact removes personal data from contact, interactions and search, but ledger reports still balance.
9. Email rate limit enforced (`EMAIL_RATE_LIMITED`).

## Tests
Unit (phone normalization, dedupe matcher, visibility function), integration (RLS visibility matrix across roles/ventures, merge transaction, erase), e2e (create contact, add relationships, one-click actions logging, import wizard).
