# C14 — Websites: retail and wholesale, with the shop's own domain

**Depends on:** C05, C06, C09. **Read:** `docs/ceo/05-websites-and-domains.md` in full.

## Goal

A shop that wants one gets a retail site and/or a wholesale trade site from its CEO catalogue, on a free subdomain at once and on its own domain after a guided DNS step, with a technician fallback.

## Scope

1. Separate Next.js app `apps/storefront`, one Vercel Pro project, hostname → shop routing in middleware (cache the map), wildcard `*.<ceo-domain>`.
2. Retail and trade sections per `05` §3, themed from shop logo/colours; design visibility per channel; prices from the right price list.
3. **Domain flow** in Settings › Website (C14 adds the page): add domain via Vercel REST API with a server-side token (env secret, never in the browser), show required records, poll verification, show status steps, "I need help" ticket → Newvora admin list.
4. Orders: arrive in Website › Orders, **accept/reject before stock moves**; checkout checks stock live; payments on the shop's own Razorpay keys (stored encrypted, entered by the owner).
5. Catalogue caching per shop with sale-driven refresh throttled to ≥ 10 minutes, edits immediate (lesson from the Blythe Diva egress incident).
6. Plan limit: websites only on plans that include them.

## Acceptance

- Two seeded shops on two hostnames never see each other's products or orders (e2e).
- Domain add/verify/remove against Vercel API mocked in tests; one manual run against a real test domain documented in the PR.
- 1,000 storefront page views after 100 sales trigger ≤ 10 catalogue reloads (load test with query counting).

## Out of scope

Marketplace sync, messaging-app notifications, per-shop custom code.
