# C01 — Shops, members and roles foundation

**Depends on:** C00. **Adapts:** `docs/ai/features/F04-organizations-members-roles.md` (read it; keep its invite and `assertCan` design, replace its role list with the one below).

## Goal

Every request runs inside one shop with one role, checked on the server. This is the base for the menu (C02), permissions UI (C11) and every feature.

## Scope

1. Shop = `organization`. Create shop, invite member by phone/email, accept invite, leave, remove member, transfer ownership.
2. **Feature flags per shop**: table `shop_feature` (`org_id`, `feature` enum: `billing`, `labels`, `catalogue`, `purchases`, `khata`, `staff`, `reports`, `website_retail`, `website_trade`, `companies`, `ai_bill_reader`), on/off. `isFeatureOn(org, feature)` used by API, menu and search.
3. **Preset roles** created per shop: Owner, Manager, Cashier, Salesperson, Packer (+ Accountant, read-only money). Roles are rows (`role`, `role_permission`) so C11 can add custom roles.
4. **Permission catalogue** (server constants, Hindi/English labels). Start with: `billing.sell`, `billing.discount_over_limit`, `billing.sell_below_cost`, `billing.hold`, `billing.void`, `billing.return`, `billing.convert`, `estimates.create`, `challans.create`, `payments.take`, `day.close`, `khata.view`, `khata.give_credit`, `customers.edit`, `catalogue.view`, `catalogue.edit`, `prices.edit`, `cost.view`, `rates.coded`, `labels.print`, `labels.design`, `purchases.create`, `stock.adjust`, `reports.view`, `reports.profit`, `staff.view`, `staff.manage`, `roles.manage`, `settings.manage`, `plan.manage`, `website.manage`.
5. Default matrix = `docs/ceo/01-master-context.md` users table and the CEO R&D plan: Owner all; Manager all except `roles.manage`, `plan.manage`, `reports.profit`; Cashier sell, hold, take payment, day close, give credit, view khata; Salesperson sell, hold, estimates, print labels, own sales report; Packer packing only.
6. `assertCan(ctx, permission)` and `assertFeature(ctx, feature)` on every endpoint; audit every role or permission change.

## Acceptance

- RLS leak tests: a member of shop A cannot read or write shop B (every new table).
- Each preset role: allowed endpoint succeeds, forbidden one returns 403 (table-driven test).
- Turning a feature off makes its endpoints return 404 `feature_off` for that shop only.
- Invite → accept → role assigned → visible in member list; audit rows written.

## Out of scope

Permissions UI (C11), staff PIN sign-in (C10), companies (C13).
