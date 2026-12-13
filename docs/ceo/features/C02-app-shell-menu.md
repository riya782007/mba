# C02 — App shell and menu

**Depends on:** C01. **Adapts:** `docs/ai/features/F05-app-shell.md` (keep top bar, command palette, theming, i18n; replace the navigation with CEO's). **Read:** `docs/ceo/02-menu-and-onboarding.md` §1–2 in full.

## Goal

The menu people open hundreds of times a day: ordered by use, filtered by feature flags and role, with badges that bring them back to work waiting for them.

## Scope

0. **Design system first** (`packages/ui`, Storybook) per `docs/ceo/06-design.md`; the shell uses only it.
1. **Menu config as data** (`apps/web/src/nav/menu.ts`): groups → items, each with id, icon, EN/HI label, route, `feature?`, `permission?`, `badgeSource?`. Order exactly as `02-menu-and-onboarding.md` §2.
2. Filtering: item shown only if `isFeatureOn` and `can(permission)`; empty groups hidden. Same filter feeds the Ctrl+K palette and the menu search box.
3. **"New bill" primary button** above the groups (floating action button on phones). Hidden if `billing` off or no `billing.sell`.
4. Collapsible groups remembered per person per device (server-side preference); active group always open; icon-only rail mode on desktop.
5. **Badges**: endpoint `GET /nav/badges` returns counts for held bills, website orders to accept, payments due today, print queue; polled every 60 s while visible and on focus; red dot on folded group. Zero = no badge.
6. Phone layout (< 768 px): bottom bar Home · Bill · Labels · Khata · More (More = full menu sheet). Respect feature flags (e.g. no Labels → show Stock).
7. Footer: shop name + plan chip, person, EN/हिं switch, large-text toggle, sign out.
8. Placeholder pages for every route ("Coming next" only visible to Newvora staff accounts; vendors never see unbuilt items: items without a built page are hidden by a `ready` flag).

## Acceptance

- Snapshot tests of the menu for each preset role × three feature sets (full, labels-only Free plan, billing-only).
- Badge counts match seeded data; no badge when zero.
- Keyboard: Ctrl+K opens search, arrow keys + Enter navigate, `Alt+N` opens New bill.
- Lighthouse a11y ≥ 95 on the shell; Hindi labels render without overflow at 360 px width.

## Out of scope

The pages themselves.
