> **Superseded (6 Dec 2026)** by `docs/ceo/features/`. Kept for reference only; do not build from this file.

# F04 — Organizations, members, invites, roles & authorization

**Depends on:** F03. **Read first:** `01` (§3 roles), `02` (§5–§6), `04`.

## Goal
Recreate Supabase's organization model for MBA: a person can belong to several organizations, each with its own plan, members and settings; access is governed by one authoritative permission matrix.

## In scope

### 1. Organizations
- `/orgs` page ("Your organizations"): search box, cards (name, plan badge, number of ventures, your role), **New organization** button. Mirrors Supabase's organizations page.
- On a user's first bootstrap with zero memberships, auto-create an org named `"<first name>'s Ideas"` (free plan) with the user as owner. Slug from name; on collision append `-2`, `-3`…; reserved slugs blocked (`admin`, `api`, `app`, `auth`, `new`, `orgs`, `settings`, `v1`, `www`).
- Create org form: name, slug (auto-suggested, editable, validated live), base currency (INR default; USD allowed), timezone (default from user).
- Org settings → General: name, slug (changing it warns that old links break; old slug redirects for 30 days via `organization_slug_history`), timezone, base currency (**locked once any ledger entry exists** — `ORG_CURRENCY_LOCKED`).
- Org settings → Data privacy: AI access level (`off` / `structure_only` / `full`) with plain-language explanations (Supabase-style radio list).
- Org settings → Danger zone: delete organization (owner only; type the org slug to confirm; requires step-up auth via `requireRecentAuth`); soft-delete with 30-day restore window; a scheduled purge job hard-deletes after 30 days (and deletes S3 objects under `org/{orgId}/`).
- Data export (owner/admin): request → worker builds a ZIP of JSON/CSV per table via an **exporter registry** (each later feature registers its tables) → `exports` bucket → email with a pre-signed link valid 7 days. Audit logged.

### 2. Members & invites (Team page, Supabase-style)
- Table: member (avatar initial, name, email, "You" badge), role, joined date, actions (Change role, Remove). Filter by role and search.
- **Invite members**: one or more emails + role. Creates `org_invite (id, org_id, email citext, role, token_hash, invited_by, expires_at (7 days), status ['pending','accepted','revoked','expired'], created_at)`. Token: 32 random bytes, URL-safe; store only SHA-256 hash.
- Invite email (via SES, template in `packages/email`): org name, inviter name, role, accept button → `/invite/{token}` → requires sign-in; accept only if the signed-in email equals the invite email (case-insensitive) → `INVITE_EMAIL_MISMATCH` otherwise. Expired → `INVITE_EXPIRED` with "ask for a new invite".
- Pending invites shown with **Pending** / **Expired** badges; actions Resend (new token, old one invalid) and Revoke.
- Role changes and removals: cannot remove/demote the last owner (`ORG_LAST_OWNER`); a member can **Leave organization** (same rule).
- Rate limits: max 50 invites per org per hour.

### 3. Authorization (`packages/authz`) — authoritative permission matrix (MVP)

Legend: ✓ allowed, V = only on ventures they can access, — denied.

| Action | owner | admin | manager | accountant | member | viewer |
|---|---|---|---|---|---|---|
| org.view | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| org.update (name, slug, tz) | ✓ | ✓ | — | — | — | — |
| org.ai_settings.update | ✓ | ✓ | — | — | — | — |
| org.delete / org.transfer_ownership | ✓ | — | — | — | — | — |
| org.billing.view | ✓ | ✓ | — | ✓ | — | — |
| org.billing.manage | ✓ | — | — | — | — | — |
| org.members.view | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| org.members.invite / update_role / remove | ✓ | ✓ (cannot grant or remove owner) | — | — | — | — |
| org.integrations.manage | ✓ | ✓ | — | — | — | — |
| org.audit.view | ✓ | ✓ | — | ✓ | — | — |
| org.data_export | ✓ | ✓ | — | — | — | — |
| venture.create | ✓ | ✓ | ✓ | — | — | — |
| venture.view | ✓ | ✓ | V | V | V | V |
| venture.update / stage.change | ✓ | ✓ | V | — | — | — |
| venture.archive | ✓ | ✓ | — | — | — | — |
| venture.access.manage | ✓ | ✓ | — | — | — | — |
| notebook.view | ✓ | ✓ | V | V | V | V |
| notebook.edit / notebook.ai_chat | ✓ | ✓ | V | V | V | — |
| finance.view (ledger, envelope, P&L, console money) | ✓ | ✓ | V | V | — | V |
| ledger.post (record income/expense) | ✓ | ✓ | V | V | — | — |
| ledger.reverse / ledger.export | ✓ | ✓ | — | V | — | — |
| envelope.update | ✓ | ✓ | — | — | — | — |
| contact.view | ✓ | ✓ | V | V | V | V |
| contact.edit | ✓ | ✓ | V | V | V | — |
| contact.export | ✓ | ✓ | — | — | — | — |
| advisor.view | ✓ | ✓ | V | V | V | V |
| advisor.resolve | ✓ | ✓ | V | V | — | — |
| proposal.create | ✓ | ✓ | V | V | V | — |
| proposal.approve.low_risk | ✓ | ✓ | V (if approval rule allows) | — | — | — |
| proposal.approve.high_risk | ✓ | ✓ (if approval rule allows) | — | — | — | — |
| briefing.portfolio.receive | ✓ | ✓ | — | — | — | ✓ (if opted in by owner) |

Rules:
- `viewer` is a read-only role suitable for co-founders/investors; it **includes** finance read.
- `member` is operational and **excludes** finance.
- "V" requires venture access (org-wide venture, or listed in `venture_member` for restricted ventures — see F06).
- Later features add actions (e.g. `project.*`, `catalogue.*`) — each must extend this matrix in the same PR with tests.
- Unit tests: every (role × action) pair asserted explicitly (table-driven).

### 4. API
`GET/POST /v1/orgs`, `GET/PATCH/DELETE /v1/orgs/{slug}`, `POST /v1/orgs/{slug}/restore`, `GET /v1/orgs/{slug}/members`, `PATCH/DELETE /v1/orgs/{slug}/members/{userId}`, `POST /v1/orgs/{slug}/leave`, `GET/POST /v1/orgs/{slug}/invites`, `POST /v1/orgs/{slug}/invites/{id}/resend|revoke`, `GET /v1/invites/{token}` (preview: org name, role, inviter — no other data), `POST /v1/invites/{token}/accept`, `POST /v1/orgs/{slug}/exports`, `GET /v1/orgs/{slug}/audit-log` (filter by actor, action, venture, date; cursor pagination).

### 5. Org audit log page
Settings → Compliance → Audit logs: table (time in org tz, actor, action, target, venture, summary), filters, CSV export (owner/admin/accountant).

## Out of scope
Ventures (F06), billing/plans (F18), SSO.

## Acceptance criteria
1. First sign-in creates "<Name>'s Ideas" org with the user as owner; second sign-in doesn't create another.
2. A user in two orgs sees both on `/orgs` and can switch; data from org A never appears under org B (e2e + leak tests).
3. Invite flow works end to end; wrong-email acceptance → `INVITE_EMAIL_MISMATCH`; reused token → rejected; expired → `INVITE_EXPIRED`.
4. Admin cannot promote anyone to owner or remove an owner (403).
5. Last owner cannot leave, be removed or be demoted (`ORG_LAST_OWNER`).
6. Org deletion requires typed slug + step-up; org disappears from `/orgs`; can be restored within 30 days; purge job removes data after 30 days (integration test with a fake clock).
7. Changing base currency after a ledger entry exists fails with `ORG_CURRENCY_LOCKED` (test stubs the check until F07 lands; complete the test in F07).
8. Data export produces a ZIP with the registered tables for that org only; link expires after 7 days.
9. Permission matrix tests: 100% of role × action pairs covered.
10. All writes create audit entries visible on the audit log page.

## Tests
Unit (matrix, slug rules, invite token), integration (all endpoints incl. forbidden and cross-tenant), e2e (create org, invite+accept, role change, delete+restore), leak tests for `org_invite`, `organization_slug_history`.
