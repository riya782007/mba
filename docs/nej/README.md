# New Era Jewels — the three paid features (build brief v2)

**Owner decision, 12 Dec 2026.** Stop building "everything, feature by feature" (C00–C14). Build **three paid features by porting what already works in our live apps**, make them rock-solid, chain them together, then sell them to jewellery shops. Working product name: **New Era Jewels** (an extension of Newvora's services for jewellery businesses only). The platform already built in this repo (F01 monorepo, F02 tenancy + RLS + audit, F03 Cognito sign-in) stays.

| Paid feature                                                                                 | Ported from (read-only reference)   | Price (per shop per month, + 18% GST)   |
| -------------------------------------------------------------------------------------------- | ----------------------------------- | --------------------------------------- |
| **1. AI Labels**: photo of supplier bill → priced stock → printed stickers                   | Rungnna (`riya782007/rungnna`)      | ₹2,000                                  |
| **2. Billing POS**: estimates, cash memo, GST invoice, conversions, holds, returns, payments | Blythe Diva (`riya782007/Yogendra`) | Labels + Billing = ₹5,000               |
| **3. Catalogue, inventory and stock movement**                                               | Blythe Diva                         | All three = ₹8,000                      |
| **Websites** (retail + wholesale trade)                                                      | Blythe Diva                         | ₹15,000 one-time build + ₹2,000 / month |

Every new shop gets a **free trial** (set by the owner per shop). No building charge except websites.

## Build order (strict)

| Step | Brief                                    | What                                                                         | Why first                                                       |
| ---- | ---------------------------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------- |
| P0   | `P0-plans-entitlements-owner-console.md` | Feature locks, plans, Razorpay subscriptions, **owner console**              | Every screen must know whether the shop has paid for it         |
| P1   | `P1-ai-labels.md`                        | Rungnna's purchase-bill AI → stock → stickers, exactly                       | First product to sell; mostly pure logic with 60+ tests to port |
| P2   | `P2-billing-pos.md`                      | Blythe Diva's billing, exactly                                               | Most-used feature in all three shops                            |
| P3   | `P3-catalogue-inventory-stock.md`        | Blythe Diva's catalogue, inventory, stock ledger UI, exactly                 | Third paid tier; ties labels and billing together               |
| P4   | (later) websites                         | Retail + trade sites, custom domains (`docs/ceo/05-websites-and-domains.md`) | Upsell after shops run on us                                    |

**One stock core, three locks.** The products / variants / stock-movement tables and their database functions are built once in P1 (because a purchase creates products and stock) using Blythe Diva's proven rules. P2 and P3 reuse them. The locks only decide which **screens and endpoints** a shop can open, so turning on a higher plan never needs a data migration.

## Rules that override everything else

1. **Port behaviour and tests, not shop-specific hacks.** Every hard-coded shop name, code (e.g. `KR52`, "rungnna 2026"), owner phone, bank detail or one-off fix becomes a per-shop setting or is dropped.
2. **Never copy a security hole** (list in `docs/ceo/01-master-context.md` §6). AI endpoints only for signed-in staff with the feature unlocked; no keys in the browser; PINs hashed; private storage.
3. **Every reference test is ported** and must pass against the new code before the feature is called done. If a test cannot apply, write why in the plan.
4. **Every table has `org_id` + forced RLS**; every stock change happens inside one Postgres function that writes the stock row and the movement row in the same transaction.
5. **Amounts are never hidden or scaled** (no "trade code ÷ N", no "divide by factor" reports).
6. **No WhatsApp integration**, no promises of unbuilt features in the app or sales material.

## Who builds what (owner: Riya; lead: Claude; builder: Codex)

See `WORK-SPLIT.md`.

## How to run a Codex session

Paste the opening message in `WORK-SPLIT.md` §3 with the brief's file name. One brief = one branch = one pull request. Do not merge without Claude's review.
