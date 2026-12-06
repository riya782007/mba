> **Superseded (6 Dec 2026)** by `docs/ceo/features/`. Kept for reference only; do not build from this file.

# F06 — Ventures, Blueprints, stages, legal entities, venture access

**Depends on:** F05. **Read first:** `01`, `02`, `04`, F04 permission matrix.

## Goal
Founders create and manage many ventures inside an organization (Supabase "projects"), each configured by a Blueprint and moving through stages with a gate review, with fine-grained access.

## In scope

### 1. Blueprint registry (`packages/blueprints`, typed data — not DB rows)
- Axes:
  - `legalStructure`: `sole_proprietorship`, `partnership`, `llp`, `opc`, `private_limited`, `public_limited`, `section8_nonprofit`, `trust_society`, `unregistered`, `foreign_llc`, `foreign_corporation`.
  - `businessModel`: `b2b`, `b2c`, `d2c`, `c2c`, `saas_subscription`, `marketplace`, `franchise`.
  - `coreActivity`: `service`, `manufacturing`, `retail`, `wholesale`, `hybrid`.
- Blueprints (MVP): `agency_project_services` and `d2c_brand`, plus `general` (fallback for any other combination; core modules only). Each blueprint defines: id, name/description keys, which axis combinations suggest it, enabled modules per stage, default chart-of-accounts template id (used in F07), north-star KPIs (ids only for now), default advisor rules (F13), stage gate checklist items.
- Suggestion function: given the three axes → ranked blueprint suggestions with reasons.
- Versioned: `blueprint_version` stored on the venture so later blueprint changes don't silently alter existing ventures.

### 2. Tables
```
legal_entity (id, org_id, name, legal_type (same enum as legalStructure), pan text NULL, gstin text NULL,
  cin_or_llpin text NULL, state_code char(2) NULL, registered_address text NULL, incorporation_date date NULL,
  created_*, updated_*, version, archived_at)
venture (id, org_id, ref text UNIQUE (20 lowercase base32), name (1–80), icon text (one emoji) NULL, description text NULL,
  legal_structure, business_model, core_activity, blueprint_id, blueprint_version int,
  stage venture_stage NOT NULL DEFAULT 'idea', legal_entity_id uuid NULL,
  access_mode text NOT NULL DEFAULT 'org_wide' CHECK (access_mode IN ('org_wide','restricted')),
  ai_access_override text NULL CHECK (ai_access_override IN ('off','structure_only','full')),
  created_*, updated_*, version, archived_at,
  UNIQUE (org_id, id), FOREIGN KEY (org_id, legal_entity_id) REFERENCES legal_entity(org_id, id))
venture_member (org_id, venture_id, user_id, role CHECK IN ('manager','accountant','member','viewer'),
  PRIMARY KEY (org_id, venture_id, user_id), FK (org_id, venture_id) → venture, FK (org_id, user_id) → org_member)
venture_stage_transition (id, org_id, venture_id, from_stage, to_stage, checklist jsonb, note text, decided_by, decided_at)
capital_envelope (id, org_id, venture_id UNIQUE, allotted_minor bigint NOT NULL CHECK (>= 0), currency char(3), created_*, updated_*, version)
capital_envelope_change (id, org_id, envelope_id, previous_minor, new_minor, reason text NOT NULL, changed_by, changed_at)
```
- Validation: PAN `^[A-Z]{5}[0-9]{4}[A-Z]$`; GSTIN `^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$` and characters 3–12 of the GSTIN must equal the entity's PAN when both are present; state code = first two digits of GSTIN.
- PAN/GSTIN are shown masked (`ABCDE****F`) to roles without `finance.view`.
- `app_can_access_venture(venture_id)` SQL function + venture-scoped RLS policy (see `02 §5.5`). Owners/admins always pass; org-wide ventures pass for any member; restricted ventures pass only for listed `venture_member`s.
- Effective role on a venture: owner/admin → org role; restricted venture → `venture_member.role`; org-wide venture → org role.

### 3. Stage state machine
```
idea → validation → live
live ⇄ paused
idea | validation | live | paused → archived   (owner/admin only)
archived → paused                               (restore; owner/admin only)
```
- Every transition opens a **gate review** dialog listing the Blueprint's checklist items for the target stage (e.g. *idea→validation*: problem written, target customer defined, envelope set; *validation→live*: at least one paying customer or pre-order, legal entity chosen or "not yet registered" confirmed, pricing set). Items can be ticked or explicitly skipped with a note; the record is stored in `venture_stage_transition`.
- Modules appear/disappear per the Blueprint's stage rules (rail from F05 reads the registry).
- Archived ventures are read-only (API returns `VENTURE_ARCHIVED` on writes).

### 4. Screens
- **Ventures page** (`/org/[slug]`): search, filters (Stage, Blueprint, Health — health placeholder until F13, Legal entity), sort (name, last activity, created), grid/list toggle, **New venture**. Card: icon + name, blueprint chip, stage badge, legal entity name, envelope used % (from F07; placeholder now), access badge if restricted.
- **New venture** (`/new/[slug]`, Supabase "Create a new project" style form, single page, sections):
  Organization (dropdown with plan badge) · Venture name · Icon · Business type: three selects (legal structure, business model, core activity) → live "Suggested Blueprint" panel showing modules that will switch on · Legal entity (select existing / create new inline / "Not registered yet") · Capital envelope (amount + currency, can be 0) · Starting stage (Idea default) · Access (Organization-wide default / Restricted + pick members and venture roles) · AI access (inherit default / override).
  Submit is idempotent (Idempotency-Key). After creation → `/v/[ref]/overview`.
- **Venture Overview** (initial version): header (icon, name, stage badge, blueprint chip, entity), cards for: Stage & next gate checklist, Capital envelope (allotted; committed/burned "available after Money is set up"), Recent activity (audit entries for this venture), Quick actions (permission-aware). Later features add cards via a registry.
- **Venture Settings**: General (name, icon, description) · Business type & Blueprint (changing Blueprint shows a diff of modules gained/lost and requires confirmation; data in hidden modules is kept, not deleted) · Legal entity · Access (mode + member list with roles) · AI access override · Danger zone (Archive with typed name; Restore).
- **Org Settings → Legal entities**: list, create, edit, archive (cannot archive an entity linked to a non-archived venture → `ENTITY_IN_USE`).
- **Capital envelope edit** (owner/admin): change amount with mandatory reason → `capital_envelope_change` row + audit.

### 5. API
`GET/POST /v1/orgs/{slug}/ventures`, `GET/PATCH /v1/orgs/{slug}/ventures/{ref}`, `POST …/{ref}/stage-transitions`, `POST …/{ref}/archive|restore`, `GET/PUT …/{ref}/members`, `GET/POST/PATCH /v1/orgs/{slug}/legal-entities`, `GET /v1/blueprints` (registry), `POST /v1/blueprints/suggest`, `PATCH …/{ref}/capital-envelope`.

## Out of scope
Ledger and envelope maths (F07), health scoring (F13), venture transfer between orgs, venture deletion (archive only in MVP).

## Acceptance criteria
1. Creating a venture with axes (`private_limited`, `d2c`, `retail`) suggests `d2c_brand`; (`llp`, `b2b`, `service`) suggests `agency_project_services`; an unusual combination falls back to `general`.
2. A restricted venture is invisible (list + direct URL + API + SQL via RLS) to a `member` not listed on it; visible to owners/admins.
3. Stage changes follow the state machine; illegal transitions return `INVALID_STAGE_TRANSITION`; every transition stores the checklist.
4. Writes to an archived venture return `VENTURE_ARCHIVED`.
5. GSTIN whose PAN part doesn't match the entity PAN is rejected (`GSTIN_PAN_MISMATCH`).
6. A `member` sees masked PAN/GSTIN; an `accountant` sees them unmasked.
7. Changing the Blueprint shows the module diff and keeps existing data.
8. Envelope changes require a reason and are listed in history.
9. Double-clicking "Create venture" creates exactly one venture.
10. Leak tests pass for all new tables; permission tests cover new actions.

## Tests
Unit (registry, suggestion, state machine, validators), integration (endpoints, RLS incl. restricted access via SQL), e2e (create venture both MVP blueprints, restricted access, stage transition, archive).
