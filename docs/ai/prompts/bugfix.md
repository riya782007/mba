# Bug-fix prompt template

Fill in the brackets and paste into an agent session.

---

Read `docs/ai/01-master-context.md`, `02-architecture-and-conventions.md` and `04-agent-workflow.md`.

**Bug:** [one-sentence description]
**Where:** [page / endpoint / job / email]
**Who:** [role, org plan, venture Blueprint and stage]
**Steps to reproduce:** [1… 2… 3…]
**Expected:** [what should happen]
**Actual:** [what happened; include error code / request ID, never personal data or secrets]
**Severity:** [blocker — wrong money / data leak / data loss | major | minor]

Instructions:
1. Reproduce the bug with a **failing automated test** first (unit, integration or e2e — the lowest level that captures it).
2. Find the root cause; explain it in the PR in 3–5 sentences. Check whether the same cause exists elsewhere (search the codebase) and list other affected places.
3. Fix it without weakening any money, tenancy, security or AI rule. If the fix needs a product decision, stop and ask.
4. If money was affected: never edit posted ledger rows; write a data-correction plan using reversal entries and list impacted orgs (IDs only) for the human to approve before running anything in production.
5. If data may have leaked across tenants or roles: stop after the failing test and root cause, and tell the human immediately (possible personal-data breach notification duties under India's DPDP rules).
6. Open a PR titled `fix: <short description>` with: root cause, fix, tests, other places checked, data-correction plan (if any).
