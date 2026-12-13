# C00 — Rename MBA to CEO and clear the old roadmap

**Depends on:** F01–F03 (merged). **Read first:** `docs/ceo/README.md`, `01-master-context.md`.

## Goal

The product is now CEO, shop software for imitation-jewellery traders. Make the code base and UI say so, and remove "ventures / notebooks / idea lab" from anything a user can see. Keep all working platform code (tenancy, RLS, audit, money types, Cognito sign-in, AI layer, hybrid hosting).

## Scope

1. Product name "CEO" in UI, page titles, Cognito managed-login branding, emails, README. Package names may stay `@mba/*` for now if renaming risks breakage; note the decision in `DECISIONS-LOG.md`.
2. In the UI, "Organization" is shown as **"Shop"** (code keeps `organization`/`org_id`).
3. Remove from navigation and routes (keep tables if already migrated, no destructive migrations): ventures, blueprints, notebooks, idea lab, advisors, proposals, briefings.
4. Mark `docs/ai/features/F04…F18` as superseded at the top of each file ("Superseded by docs/ceo/features"). Update `docs/ai/README.md` §3 to point to `docs/ceo/README.md`.
5. Add Hindi/English i18n scaffolding if F01–F03 lack it (keys, `hi` and `en` files, language switch persisted per user).

## Acceptance

- No user-visible "MBA", "venture", "notebook" or "idea" strings (test: grep in built UI bundle + e2e on sign-in, account and shop pages).
- Language switch EN/हिं works on existing pages and persists.
- All existing tests pass; CI green.

## Out of scope

New features. Database drops.
