# Who builds what: Claude (lead) and Codex (builder)

Owner: Riya. Plans: **Claude Pro** (Claude) and **ChatGPT Plus** (Codex). Both have rolling usage limits, so the work is split so neither runs out mid-task and each does what it is best at.

## 1. Models available (Dec 2026)

| Tool                 | Model             | Use it for                                                                                | Limit notes                                                                                |
| -------------------- | ----------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Codex (ChatGPT Plus) | **GPT-6.2 Sol**   | Default builder: porting files, UI, tests                                                 | OpenAI: at max effort Sol came within half a point of Astra at about one-fifth of the cost |
| Codex                | **GPT-6.2 Astra** | Only the hardest pieces: stock SQL functions, billing totals/GST engine, AI-bill pipeline | Plus allows roughly 5–45 Astra messages per 5-hour window; use Low/Medium effort           |
| Codex                | **GPT-6 Luna**    | Mechanical work: copying test files, i18n strings, renames, fixtures                      | Cheapest, many messages                                                                    |
| Claude (Pro)         | **Sonnet**        | Reading the reference repos, writing briefs and characterisation lists, reviews, scripts  | Default; cheaper per turn                                                                  |
| Claude               | **Opus**          | Architecture calls, hard debugging, final review of money/stock code                      | Several times Sonnet's cost; use sparingly                                                 |
| Claude               | Haiku             | Quick lookups                                                                             | —                                                                                          |
| Claude               | Fable             | **Don't use**: on Pro it is paid by usage credits, not included                           | —                                                                                          |

## 2. Split of the work

| Work                                                                                      | Who                                            | Model                                       | Why                                                                           |
| ----------------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------- | ----------------------------------------------------------------------------- |
| Briefs (P0–P3), port maps, characterisation-test lists from the reference repos           | Claude                                         | Sonnet                                      | Needs reading 27,000 lines across 3 repos and turning them into precise specs |
| P0 entitlements, owner console UI, Razorpay webhook code                                  | Codex                                          | Sol (Medium)                                | Well specified; standard patterns                                             |
| Razorpay account setup (plans, webhook URL), Vercel env, Supabase migrations applied, AWS | Claude + you                                   | Sonnet                                      | Needs your accounts and browser; you paste the secret keys                    |
| P1 pure libraries (`packages/labels`, `pricing`, `scan`) + porting 25 test files          | Codex                                          | Luna for copying tests, Sol for code        | Mechanical port with tests as the safety net                                  |
| P1 AI bill pipeline (prompt, chain, strips, proofread, bill check)                        | Codex                                          | Astra (Medium)                              | Hardest logic; mistakes cost wrong stock                                      |
| P1 `record_purchase_with_labels` Postgres function                                        | Codex                                          | Astra (Medium)                              | One transaction, idempotency, concurrency                                     |
| P1 screens (purchase review, labels, print queue)                                         | Codex                                          | Sol                                         | UI port                                                                       |
| P2 characterisation tests from Blythe Diva migrations                                     | Claude writes the list, Codex writes the tests | Sonnet / Sol                                | Reference has few tests; rules are in migration comments                      |
| P2 stock functions (hold/reserve/release/resync/cancel/return)                            | Codex                                          | Astra (Medium)                              | Money + stock invariants                                                      |
| P2 POS, estimate, invoice, returns screens                                                | Codex                                          | Sol                                         | UI port                                                                       |
| P3 catalogue/inventory screens + import                                                   | Codex                                          | Sol; Luna for tests                         | Port                                                                          |
| Review of every pull request (security, RLS, invariants, design)                          | Claude                                         | Opus for P2/P1 money code, Sonnet otherwise | Second model catches what the first missed                                    |
| Production checks, logs, live-bill trial with a shop                                      | Claude                                         | Sonnet                                      | Has the connectors and browser                                                |

Rule of thumb: **Codex writes code; Claude specifies, reviews, deploys and checks against reality.** Before a big Codex task, check Settings → Usage. If Astra runs low, continue with Sol at High rather than waiting.

## 3. Opening message for every Codex session

```
You are building New Era Jewels in this repository (riya782007/mba).
Read in full: docs/nej/README.md, docs/nej/WORK-SPLIT.md, docs/ai/02-architecture-and-conventions.md, docs/ai/04-agent-workflow.md, docs/ceo/01-master-context.md §6, docs/ceo/06-design.md.
Then read docs/nej/<BRIEF>.md and clone the reference repo it names (read-only) at the commit it names.
1. Write docs/plans/<BRIEF-ID>.md first: port map file by file, every reference test you will port, every behaviour in the brief mapped to a test. Stop and ask me if anything touches money, tax, stock, permissions or printers and is unclear.
2. Branch feat/<BRIEF-ID> from latest main. Small commits. Port tests first, then code until they pass.
3. Open one pull request with the plan link, test results, screenshots (EN/HI, laptop/phone). Do not merge. Do not start another brief.
```

Replace `<BRIEF>` with `P0-plans-entitlements-owner-console` (then P1, P2, P3) and `<BRIEF-ID>` with `P0` etc.

## 4. More places for AI (proposed, each behind the plan's AI allowance)

Ranked by time saved for a jewellery shop, like the purchase-bill reader does for Rungnna:

1. **Product photo → ready listing.** Snap designs on the counter; AI names them, picks category/colour/style, writes a short description and tags (Blythe Diva already generates titles), and finds duplicates by image. Feeds catalogue, labels and websites.
2. **Customer's order list → estimate.** Wholesale buyers send handwritten lists or screenshots ("KR52 2 dz, jhumka gold 1 box"). Photo → draft estimate with matched designs; staff confirm.
3. **Old stock list → opening stock.** Photo/PDF/Excel of a shop's current register or old-software export → mapped designs, quantities and rates in one import (the hardest part of switching software).
4. **Product photo cleanup** for catalogue and websites: white background, even light, square crop (Blythe Diva already uses Gemini/OpenAI image models).
5. **Ask in Hindi or English:** "is hafte kya nahi bika?", "Sharma ji ka kitna baaki hai?" answered from the shop's own data with the numbers shown.
6. **Closing-time summary** for the owner: today's sales, cash vs UPI, who sold most, what is running out, who owes.
7. **Reorder and dead-stock suggestions** from sell-through; **price suggestions** from what sells at which rate.
8. **Payment reminder drafts** per customer that the owner copies or prints.
9. **Supplier challan vs purchase** matching for returns and short supply.
10. **Bill sanity check** before printing: below-cost lines, unusual discounts, GSTIN format, missing HSN.
