# Refine pass — run after F01–F18 are merged

Copy below the line into a new agent session. Run each part as a separate session and PR.

---

You are hardening MBA for its first founders and CEOs. Read `docs/ai/01-master-context.md`, `02-architecture-and-conventions.md`, `04-agent-workflow.md`, `DECISIONS-LOG.md` and all feature files. Then do **one** of the parts below per session (the human will tell you which), opening one PR per part with tests first.

**Part A — End-to-end journeys.** Write Playwright journeys that cross features, on a fresh org:
1. Sign up → idea notebook with 3 sources → Idea Tree with budgets → convert to venture → record capital introduced and 10 expenses → Owner Console shows correct numbers.
2. Agency venture → project → client portal approval → invoice → overdue → advisor finding → reminder proposal → approve from email (low/medium/high variants) → payment recorded → outcome "worked".
3. D2C venture → receive stock → import 100 orders → deliveries, RTO, returns → unit economics → monthly briefing.
4. Member vs manager vs accountant vs viewer vs client: verify each sees exactly what the F04 matrix says on every page (generate a page × role visibility report).
Fix every defect found (each with a regression test).

**Part B — Money audit.** Build a reconciliation test harness: generate 10,000 random but valid business operations across all features, then assert: trial balance = 0; P&L from ledger = console = briefing numbers; inventory ledger = stock value; AR/AP ledgers = open documents; envelope Burned = tagged spend. Fix discrepancies.

**Part C — Security review.** Threat-model (STRIDE) the API, webhooks, email action links, client portal and AI features; run dependency audit and container scan; add rate limits/missing checks; verify RLS leak suite covers every table (generate the list from the schema and fail CI if a tenant table is missing from the suite); verify no `withSystem` misuse; verify logs contain no PII with a log-scanning test. Produce `docs/security/threat-model.md`.

**Part D — Performance.** Seed a staging-sized org (10 ventures, 200k journal lines, 50k contacts, 300 sources per notebook). Measure p95 for Console, P&L, contacts list, notebook chat retrieval, briefing build. Add indexes/caching where needed with before/after numbers. Targets: page APIs p95 < 800 ms, chat first token < 3 s, briefing build < 10 s per recipient.

**Part E — UX polish for CEOs.** Review every screen at 375 px and 1440 px in both themes and Hindi: copy clarity (plain business language, no jargon), number formatting, empty states that teach the next step, keyboard shortcuts, error messages that say what to do. Produce before/after screenshots.

**Part F — Operations readiness.** Runbooks (`docs/runbooks/`): restore database to a point in time, rotate secrets, handle SES bounce spike, Bedrock throttling, Razorpay webhook outage and replay, DLQ draining, org data export/deletion requests (DPDP), incident communication template. Verify alarms fire in staging with chaos tests.

Rules: no new features; no weakening of any rule in `01-master-context.md`; every fix has a test; list every assumption in the PR.
