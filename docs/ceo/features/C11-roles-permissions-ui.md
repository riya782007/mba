# C11 — Roles & permissions (owner page)

**Depends on:** C10.

## Goal

The owner decides, in plain words, who can see cost, give discounts, void bills, change prices and see profit.

## Scope

1. **Roles** page: preset roles (read-only names, editable permissions) + "Copy role" to make a custom role (Pro and Business plans).
2. Permission matrix grouped by menu group, each permission with a one-line EN/HI explanation ("Can see the cost price of designs"). Dangerous ones marked.
3. **Who has which role**: list members and staff, change role.
4. Discount limit per role (%), approval PIN for actions beyond a role (owner or manager PIN at the counter).
5. Audit view: every permission/role change and every approval used.

## Acceptance

- Changing a permission takes effect on the next request (no stale cookie), test with two sessions.
- Matrix UI and server `assertCan` use the same catalogue (single source).
- Custom role creation blocked on Free/Basic with upgrade sheet.

## Out of scope

Per-company role differences (C13).
