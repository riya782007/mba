# 01 — Master Context (read fully before any work)

You are building **MBA — "Your Multiple Businesses in one Application"**: a multi-tenant SaaS that lets a founder or CEO run **every business they own** — from the first idea to consolidated profit — in one workspace. The primary users are founders and CEOs. They will make financial decisions from what this software shows them. **Correctness, security and clarity matter more than speed or feature count.**

---

## 1. Product in one paragraph

A person belongs to one or more **Organizations** (their group / holding). Each organization contains **Ventures** (one business, or one idea being tested). Each venture has a **Blueprint** (its business type), a **Stage** (Idea → Validation → Live → Paused → Archived), an optional **Legal Entity**, a **Capital Envelope** (money allotted to it), its own modules and its own **Notebook** (research: Sources → Chat → Studio). Above all ventures sits the **Owner Console** (consolidated money and performance). **Automated workflows** do routine work; **Advisors** detect problems; **Proposals** (from AI or team members) are approved or rejected by the owner — including from **Owner Briefings** sent daily/weekly/monthly by email.

UX reference patterns (copy interaction patterns only, never branding):
- **Supabase dashboard** → Organizations → Projects hierarchy, breadcrumb switchers in the top bar, collapsible icon rail with second-level menus grouped under small uppercase labels, Team / Usage / Billing / Settings split, Advisors with Errors/Warnings/Info tabs, Ctrl+K command palette.
- **NotebookLM** → a notebook has three panes: Sources (left), Chat (centre, answers cite sources), Studio (right, one-click generated outputs).

## 2. Glossary (use these exact terms in code, UI and docs)

| Term | Meaning | Code name |
|---|---|---|
| Account / User | A person who logs in | `user` |
| Organization | Tenant boundary. Owns plan, billing, members, integrations, legal entities, Idea Lab | `organization` (`org_id`) |
| Member | A user's membership in an organization with a role | `org_member` |
| Venture | One business or idea inside an organization | `venture` (`venture_id`) |
| Blueprint | Business type = legal structure × business model × core activity; decides modules/KPIs | `blueprint` |
| Stage | `idea`, `validation`, `live`, `paused`, `archived` | `venture_stage` enum |
| Legal Entity | A registered company/firm (Pvt Ltd, LLP…) owned by the org; ventures link to one | `legal_entity` |
| Capital Envelope | Money allotted to a venture or idea; tracks allotted / committed / burned | `capital_envelope` |
| Idea Lab | Org-level notebooks for ideas that are not yet ventures | notebooks with `venture_id IS NULL` |
| Notebook | Sources + Chat + Studio for research | `notebook` |
| Source | An input in a notebook (file, link, text, voice, photo, venture data) | `notebook_source` |
| Studio Output | A generated artifact (Idea Tree, Lean Canvas…) | `studio_output` |
| Contact | A person or company the business deals with (customer, supplier, freelancer…) | `contact` |
| Relationship | A contact's role in a specific venture | `contact_relationship` |
| Advisor Finding | A detected issue with severity error/warning/info | `advisor_finding` |
| Proposal | A suggested change awaiting approval (from AI or a team member) | `proposal` |
| Owner Briefing | Scheduled email summarizing performance and pending proposals | `briefing` |
| Owner Console | Org-level consolidated dashboard | — |

## 3. Users and roles

Organization roles (in descending power): `owner`, `admin`, `manager`, `accountant`, `member`, `viewer`.
External, venture-scoped roles (later features): `client` (client portal), `freelancer`.
A venture is either **org-wide** (all members can access per their org role) or **restricted** (only listed members, each with a venture-level role).
Exactly what each role can do is defined in `features/F04-organizations-members-roles.md` (the permission matrix). That matrix is authoritative.

## 4. Decisions already made (do not re-decide; ask if something conflicts)

| # | Decision |
|---|---|
| D1 | India first. Default currency INR, default timezone `Asia/Kolkata`, default locale `en-IN`; Hindi UI strings supported from day one via i18n (English complete, Hindi partial is acceptable). |
| D2 | Cloud: AWS, primary region `ap-south-1` (Mumbai). Customer data stays in India. |
| D3 | MVP Blueprints: **Project-based agency/consultancy** and **D2C brand**. The Blueprint registry must support more later without schema changes. |
| D4 | MBA keeps its own **double-entry ledger** as the operational book. Statutory filing stays with the customer's CA via Tally/CSV export. No GST e-invoicing in MVP. |
| D5 | MBA **never holds or moves customer money**. Payments are read from the customer's own payment gateway (Razorpay first). |
| D6 | Variable costs (WhatsApp, ads, calls) are billed to the customer's own accounts; MBA does not resell them in MVP. |
| D7 | AI never changes money, prices, ad budgets, the ledger or external systems without an approved Proposal. High-risk approvals require a fresh login or OTP step-up. |
| D8 | Email approval links never execute an action on GET (mail scanners pre-fetch links). They open a confirmation page; the action happens on POST. |
| D9 | Runtime AI uses Amazon Bedrock through a provider-agnostic interface. Model IDs come from configuration, never hard-coded. Embeddings: Titan Text Embeddings V2 (1024 dims) in `ap-south-1`. |
| D10 | Authorization in MVP = central policy module in code + PostgreSQL row-level security. (A relationship-based engine such as OpenFGA may replace the policy module later; keep the `can()` interface stable.) |
| D11 | Background jobs in MVP = Amazon SQS + a worker service; scheduling via Amazon EventBridge Scheduler. (Temporal may come later.) |
| D12 | Pricing unit is the **live venture** (plus seats and AI runs) — see F18. |

## 5. Non-negotiable rules

### Money
1. Store money as **integer minor units** (`bigint` paise for INR) together with a `currency` (ISO 4217). **Never** use floating point for money anywhere (DB, API, UI maths).
2. Every ledger journal entry must balance (sum of debits = sum of credits) — enforced in the database, not only in code.
3. Posted ledger entries are **immutable**. Corrections are made by reversal entries.
4. Rounding: round half away from zero to the nearest minor unit, only at the final step of a calculation. Document any other rounding.
5. Every number shown in the UI must be traceable to its source (hover/click shows where it came from).

### Tenancy & security
6. Every tenant-owned row has `org_id`. Every query runs inside a transaction that sets the tenant context (see `02-architecture-and-conventions.md` §5). Row-level security is **forced** on all tenant tables. A missing tenant context must return **zero rows**, never all rows.
7. Never trust IDs from the client without checking the caller can access them (`can()` + RLS — both).
8. Secrets only in AWS Secrets Manager / SSM. Never in code, logs, tests, fixtures or front-end bundles.
9. Log no personal data (names, emails, phone numbers, message bodies, document contents) at info level. Use IDs.
10. Every write that changes business data writes an **audit log** entry (who, what, when, before/after summary).
11. All external webhooks: verify signature, store raw event, process idempotently by event ID.
12. Data protection (India DPDP Act 2023 + Rules 2025): support data export and deletion per organization; record consent where personal data of the customer's own contacts is imported; MBA is a data processor for the customer's contacts.

### AI
13. AI answers in the Notebook must cite sources; if no source supports an answer, say so.
14. AI may only read data the requesting user is allowed to read (retrieval is filtered by `org_id`, `venture_id` and permissions **before** the model sees anything).
15. Respect the organization's **AI access level**: `off` (no AI features), `structure_only` (AI may see names/structure, not amounts or document contents), `full`.
16. Never send customer data to any model outside AWS Bedrock without an explicit config flag that defaults to off.

### Quality
17. No feature is done without automated tests (unit + integration; e2e for user-facing flows) and passing CI.
18. Do not invent third-party API fields, endpoints or behaviours. When integrating an external API, cite the official documentation URL in a code comment. If you cannot verify something, stop and record it as an open question in the PR.
19. Accessibility: keyboard navigable, visible focus, labels on inputs, colour contrast WCAG AA.
20. Every list view has empty, loading and error states. Every destructive action needs confirmation and, where possible, undo.

## 6. Out of scope for the MVP (do not build unless a feature file says so)

GST e-invoicing, payroll, Meta/Google Ads APIs, WhatsApp Cloud API sending, telephony, Shopify/WooCommerce sync, influencer CRM, competitor tracking, review management, multi-currency consolidation and FX translation, inter-company eliminations, native mobile apps (the web app must be responsive and work well on phones), marketplace of Blueprints.

## 7. When in doubt

Stop and ask in the PR description under **"Open questions"**. A wrong assumption on money, permissions or data deletion is far more expensive than a delay.
