# CEO — Build Brief for the Coding Agent

> **12 Dec 2026 — build order replaced by `docs/nej/` (New Era Jewels: three paid features ported from our live apps).** The C00–C14 briefs below remain reference material for later features (onboarding, people, roles, reports, companies, websites).

**CEO** is the shop software for artificial / imitation jewellery traders (Sadar Bazaar, Rui Mandi and markets like them). It replaces the earlier "MBA, any business" plan. The platform already built here (F01 monorepo, F02 tenancy + RLS + audit, F03 Cognito sign-in) stays; everything after F03 in `docs/ai/features/` is **superseded** by this folder.

Prepared 6 Dec 2026 by the product lead (Claude) for the coding agent (Codex). Owner: Riya (Newvora).

---

## 1. Where the product comes from

We already built and run three shop apps for real customers. They are our "masterworks": the shops use them every day and are happy. CEO turns the best of each into **one product any such shop can sign up for, pay for, set up in minutes and use**.

| Shop                              | App (repo, read-only reference)                                   | What it proves                                                                                                                                                                        |
| --------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rungnna (wholesale, Sadar Bazaar) | `riya782007/rungnna` (Vite + React + Dexie, offline PWA)          | **Labels**: AI reads a supplier bill photo → priced QR stickers. 18,706 stickers in 8 weeks; 72 of 90 purchase bills read by AI. Companies, offline counter, legacy sticker scanning. |
| Blythe Diva (Yogendra Industries) | `riya782007/Yogendra` (Next.js 14)                                | **Billing + sales**: 1,765 bills since July, ~₹1.38 crore, 60 pieces per bill; estimates → orders; storefront (retail + trade/wholesale site); best admin menu.                       |
| Aggarwal Jewellers                | `riya782007/aggarwal-jwellers` (Next.js 14, forked from Yogendra) | **Fastest-growing counter**: 2,368 bills since August, ~₹2.54 crore; box/group QR (one QR = N pieces), Hindi/English UI, salesperson on every bill.                                   |

Usage evidence (live databases, read-only aggregates, 5–6 Dec 2026) is in `01-master-context.md` §3. **Billing is used most, labels second.** Customers are rarely recorded (20% at Blythe Diva, 0% at Aggarwal), so customer capture must be one tap, never mandatory.

## 2. Files

| File                           | Purpose                                                                                                   |
| ------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `01-master-context.md`         | Vision, users, evidence, glossary, decisions, things we will never build                                  |
| `02-menu-and-onboarding.md`    | Sign-up → pay → 5 questions → "your software"; the menu, its order and why                                |
| `03-documents-and-printing.md` | Estimate, cash memo, tax invoice, challan, return: what each is, what it contains, numbering, print sizes |
| `04-labels.md`                 | Barcode / QR / box-QR labels, templates, price codes, printers, AI bill → stickers                        |
| `05-websites-and-domains.md`   | Retail + wholesale websites per shop, custom domains, the technician fallback                             |
| `06-design.md`                 | The UI quality bar every screen is reviewed against                                                       |
| `features/C00…C14`             | One prompt per feature, **in build order**                                                                |

The general engineering rules still apply and are not repeated here: `docs/ai/02-architecture-and-conventions.md`, `docs/ai/03b-hosting-vercel-supabase.md`, `docs/ai/04-agent-workflow.md`, `docs/ai/DECISIONS-LOG.md`.

## 3. How to run each session (operator)

Start every Codex session with exactly:

> Read `docs/ceo/README.md`, `docs/ceo/01-master-context.md`, `docs/ceo/02-menu-and-onboarding.md`, `docs/ceo/06-design.md`, `docs/ai/02-architecture-and-conventions.md` and `docs/ai/04-agent-workflow.md` in full. Then read `docs/ceo/features/<FILE>.md` and any `docs/ceo/0x-*.md` it names. Build only that feature, following the workflow. Do not start any other feature.

Rules for the agent:

1. **One feature = one branch = one pull request.** Do not start the next feature until the current one is merged.
2. Write the plan (`docs/plans/<id>.md`) first. If an open question touches money, tax, permissions, deletion or printing hardware, **stop after the plan and ask**.
3. After each merge, a fresh session (Claude) runs `docs/ai/prompts/review-feature.md`. Fix what it finds before the next feature.
4. Never copy code from the three reference repos without reading `01-master-context.md` §6 (security problems we must not carry over). Port the **logic and tests**, rewrite the plumbing for multi-tenancy.

## 4. Build order

| #   | Feature                                                                                                                    | Why this order                                             |
| --- | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| C00 | Rename MBA → CEO, remove venture/notebook roadmap from the UI                                                              | Clean base                                                 |
| C01 | Shop, members and roles foundation (adapts F04)                                                                            | Everything is per shop and per role                        |
| C02 | App shell and menu (adapts F05)                                                                                            | The menu is the product's face; it must exist before pages |
| C03 | Onboarding: sign up → plan & payment → 5 questions → personalised dashboard                                                | Vendors must reach their software in minutes               |
| C04 | Settings: business profile, GST, document series and print formats                                                         | Billing and labels read these                              |
| C05 | Catalogue: designs, variants, units, SKU, pricing rule, price code, old codes                                              | Bills and labels need products                             |
| C06 | **Billing counter**: the best of all three apps (estimate, cash memo, tax invoice, challan, return; hold; box QR; offline) | Most-used feature                                          |
| C07 | **Labels studio** (barcode / QR / box-QR, templates, printers, print queue)                                                | Second most-used                                           |
| C08 | Purchases + AI supplier-bill reader → stock + stickers                                                                     | Rungnna's proven time-saver                                |
| C09 | Customers and khata (credit ledger), one-tap capture at billing                                                            | Money owed matters to every shop                           |
| C10 | People: staff, PINs, devices, salesperson on bills                                                                         | Counters are shared by many staff                          |
| C11 | Roles & permissions UI (preset + custom roles)                                                                             | Owner controls who sees cost, discounts, voids             |
| C12 | Dashboard and sales reports                                                                                                | Built last so it summarises real data                      |
| C13 | Companies (optional, off by default)                                                                                       | Only some shops need several firms                         |
| C14 | Websites: retail + wholesale storefront, custom domains                                                                    | Grows sales once the shop runs on CEO                      |

Plans, Razorpay subscriptions and usage metering live in C03 (sign-up) and are extended where each feature adds a metered thing (AI bill reads, sticker counts, users, websites).
