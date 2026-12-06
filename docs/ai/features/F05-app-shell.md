> **Superseded (6 Dec 2026)** by `docs/ceo/features/`. Kept for reference only; do not build from this file.

# F05 — App shell: top bar, switchers, icon rail, command palette, theming, i18n

**Depends on:** F04. **Read first:** `01` (§1 UX references), `02` (§9), `04`.

## Goal
A calm, fast, Supabase-style shell that every later screen plugs into, so navigation feels consistent across organizations and ventures, on desktop and phone.

## In scope

### 1. Routes (Next.js App Router)
```
/orgs                                     Your organizations
/org/[slug]                               Ventures (home)       ← F06 fills
/org/[slug]/console                       Owner Console         ← F12
/org/[slug]/ideas                         Idea Lab              ← F08
/org/[slug]/people                        Members + contacts    ← F04/F10
/org/[slug]/integrations                  Integrations          ← F11
/org/[slug]/usage | /billing              ← F18
/org/[slug]/settings/[section]            General, Data privacy, Audit logs, Danger zone…
/new/[slug]                               New venture           ← F06
/v/[ventureRef]/[module]/[page]           Venture modules
/account                                  Account (F03)
```
Unknown routes → friendly 404 with a link to `/orgs`. Accessing an org/venture without permission → 404 (do not reveal existence).

### 2. Top bar (always visible)
`[MBA logo] / [Org name ▾ (plan badge)] / [Venture name ▾] / [Stage ▾]` · **Connect** (venture only; placeholder until F11) · Search (`Ctrl/⌘ K`) · Help · Notifications bell (count of pending proposals, from F14) · Avatar menu (Account, Theme, Language, Sign out).
- Org switcher: searchable list of the user's orgs + "All organizations" + "New organization".
- Venture switcher: searchable list of accessible ventures in the current org + "New venture".
- Stage switcher: shows current stage; changing it opens the gate-review dialog (F06).

### 3. Icon rail + second-level menu
- Left icon rail (collapsible; tooltip labels; state remembered per user). Two rail sets:
  - **Org rail:** Ventures, Owner Console, Idea Lab, People, Integrations, Usage, Billing, Settings.
  - **Venture rail:** Overview, Notebook, Money, Sales, People, Inbox, Marketing, Delivery, Automations, Advisors, Explorer, Settings — **filtered** by the venture's Blueprint, stage and the user's permissions (a module registry in `packages/blueprints` declares for each module: id, icon, label key, required permission, visible stages, visible blueprints).
- Second-level menu (when a module has sub-pages): grouped lists under small uppercase labels (e.g. `BOOKS`, `REPORTS`), exactly like Supabase's Database/Authentication menus.
- Users can drag to reorder rail items (persist order per user per rail type in `user_preference`). Keyboard reordering supported.
- Hidden modules are not rendered; deep links to hidden modules show "This module isn't enabled for this venture" with the reason (stage/Blueprint) — not a crash.

### 4. Command palette (Ctrl/⌘ K)
- Sections: Navigate (orgs, ventures, modules), Actions (New venture, New note, Record expense, Invite member — shown only if permitted), Search (contacts, notebooks — wired as those features land via a registry), Shortcuts list.
- Fully keyboard operable; fuzzy search; recent items first.

### 5. Theming, layout, i18n, responsiveness
- Design tokens in `packages/ui` (colour, spacing, radius, typography, elevation) with dark (default) and light themes; MBA's own accent colour (pick an accessible teal or indigo — not Supabase green); system theme option.
- Typography: one sans-serif UI font with tabular numerals for figures; one monospace for IDs/code.
- Breakpoints: ≥1280 full rail + menus; 768–1279 collapsed rail; <768 rail becomes a bottom navigation (5 most-used items + "More" sheet), switchers become full-screen sheets.
- i18n with next-intl; English complete; Hindi file present with the shell strings translated.
- Page template components: `PageHeader` (title, description, primary action), `EmptyState`, `ErrorState`, `LoadingSkeleton`, `DataTable` (sortable, filterable, column visibility, CSV export hook, sticky header, right-aligned numeric columns), `StatCard`, `Badge` (plan, stage, severity), `ConfirmDialog` (typed confirmation option), `Drawer`.

### 6. Org pages delivered now
`/orgs` (from F04, restyled), org Settings layout with second-level menu groups: CONFIGURATION (General, Data privacy), COMPLIANCE (Audit logs), DANGER (Delete organization); People page shell with **Members** tab (from F04) and **Contacts** tab placeholder (F10).

## Out of scope
Module content (later features).

## Acceptance criteria
1. Switching org via the top bar changes the URL and all visible data; back/forward browser navigation works.
2. A member with `member` role does not see Money or finance items in the rail; navigating to a finance URL directly returns the not-found page.
3. Command palette opens with Ctrl+K / ⌘K, lists only permitted actions, and is fully keyboard operable (Playwright).
4. Rail order changes persist across sessions and devices.
5. Layout works at 375 px width (iPhone SE size) without horizontal scrolling on all shell pages.
6. axe reports no serious/critical a11y violations on shell pages in both themes.
7. Switching language to Hindi changes shell strings without reload errors.
8. Lighthouse (desktop) performance ≥ 90 on `/orgs` in production build.

## Tests
Component tests (rail filtering logic, palette registry), e2e (navigation, permissions, mobile viewport, a11y).
