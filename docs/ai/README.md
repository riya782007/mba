# MBA — AI Build Prompt Pack

> **6 Dec 2026: the product is now CEO (shop software for imitation-jewellery traders).** F01–F03 are built and stay. F04–F18 below are superseded. Build from `docs/ceo/README.md` instead.


**MBA — "Your Multiple Businesses in one Application"**
This folder is the single source of truth an AI coding agent uses to build MBA, feature by feature, in this repository.

Prepared: 29 Nov 2026. Written to be model-agnostic: it works with any capable coding agent that can read files in this repo, run commands and open pull requests.

---

## 1. How to use this pack (for the human operator)

1. Commit this whole `docs/ai/` folder to the root of the GitHub repo **before** the agent writes any code.
2. Start every agent session with this exact opening message:

   > Read `docs/ai/01-master-context.md`, `docs/ai/02-architecture-and-conventions.md` and `docs/ai/04-agent-workflow.md` in full. Then read `docs/ai/features/<FEATURE FILE>.md` and build only that feature, following the workflow. Do not start any other feature.

3. Build features **strictly in the order below**. Each feature assumes the earlier ones are merged.
4. One feature = one branch = one pull request. Do not merge a PR until its acceptance checklist is ticked and CI is green.
5. After each feature merges, run `prompts/review-feature.md` in a **fresh** agent session (a reviewer that did not write the code).
6. When all features are done, run `prompts/refine-pass.md`.
7. For any bug, use `prompts/bugfix.md`.
8. When you change a product decision, change `01-master-context.md` (the "Decisions" table) first, then tell the agent.

## 2. Files

| File | Purpose |
|---|---|
| `01-master-context.md` | What MBA is, glossary, users, decisions, non-negotiable rules |
| `02-architecture-and-conventions.md` | Stack, repo layout, coding standards, security patterns, testing |
| `03-aws-infrastructure.md` | AWS CDK prompt for all environments (paused, see 03b) |
| `03b-hosting-vercel-supabase.md` | **Current hosting:** Vercel + Supabase, overrides AWS service choices |
| `04-agent-workflow.md` | How the agent must plan, build, test, self-review and open PRs |
| `features/F01…F18` | One prompt per feature, in build order |
| `prompts/review-feature.md` | Independent review prompt after each feature |
| `prompts/refine-pass.md` | Whole-product hardening pass at the end |
| `prompts/bugfix.md` | Template for reporting and fixing a bug |
| `DECISIONS-LOG.md` | Running log of decisions made during the build (agent appends) |

## 3. Build order

| # | Feature | Depends on |
|---|---|---|
| F01 | Monorepo bootstrap, CI/CD, local dev | — |
| F02 | Database foundation: tenancy, row-level security, audit log, money types | F01 |
| F03 | Authentication & accounts (Amazon Cognito) | F02 |
| F04 | Organizations, members, invites, roles & authorization | F03 |
| F05 | App shell: top bar, switchers, icon rail, command palette, theming, i18n | F04 |
| F06 | Ventures, Blueprints, stages, legal entities, venture access | F05 |
| F07 | Money core: double-entry ledger, capital envelope, income/expense, P&L | F06 |
| F08 | Notebook v1: sources, ingestion, cited chat, notes, Idea Lab | F06 |
| F09 | Studio v1: Idea Tree (with budgets) and Lean Canvas; convert idea → venture | F07, F08 |
| F10 | People graph: contacts, relationships, timeline, one-click contact | F06 |
| F11 | Integrations framework + Razorpay (payments → ledger) | F07 |
| F12 | Owner Console (portfolio dashboard) | F07, F10, F11 |
| F13 | Advisors v1 (rules engine and findings) | F07, F11 |
| F14 | Proposals & approvals engine | F04, F07, F13 |
| F15 | Owner Briefings (daily/weekly/monthly email with secure approve links) | F12, F13, F14 |
| F16 | Agency Blueprint: projects, milestones, client portal, milestone invoices | F07, F10, F14 |
| F17 | D2C Blueprint: catalogue, orders, stock, contribution margin | F07, F10 |
| F18 | Usage metering, plans and MBA's own subscription billing | F04 |

Phase 2+ features (Meta/Google Ads, WhatsApp Cloud API, telephony, Shopify sync, influencer CRM, competitor watch, reviews, Temporal workflows, OpenFGA, multi-currency consolidation) are intentionally **not** in this pack. Write their prompts after the MVP is validated with founders.

## 4. Golden rules the human should enforce

- Never let the agent mark a feature "done" with failing or skipped tests.
- Never let the agent paste real secrets, API keys or customer data into code, tests, prompts or PR descriptions.
- If the agent says it "assumed" an external API field, ask for the documentation link. Unverified third-party fields are the most common AI build mistake.
- Review every database migration by hand before merging. Migrations on money and tenancy tables are not reversible in production.
