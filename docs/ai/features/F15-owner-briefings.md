> **Superseded (6 Dec 2026)** by `docs/ceo/features/`. Kept for reference only; do not build from this file.

# F15 — Owner Briefings: daily / weekly / monthly email with secure approve buttons

**Depends on:** F12, F13, F14 (uses F03 step-up, F10, F07). **Read first:** `01` (D7, D8), `02`, `04`, F14 risk tiers.
**Risk level: high.** These emails carry business numbers and approval buttons. Design for: email scanners that pre-fetch links, forwarded emails, stolen inboxes, and wrong recipients.

## Goal
Founders and CEOs run their businesses from their inbox: a briefing arrives on their schedule with what happened, what needs attention, AI suggestions and team proposals — each with **Approve / Reject / Discuss** buttons that are safe to press from email.

## In scope

### 1. Subscriptions and audience
```
briefing_subscription (org_id, user_id, type CHECK IN ('daily','weekly','monthly'), enabled bool,
  send_local_time time NOT NULL,             -- defaults: daily 08:00, weekly Monday 08:30, monthly day 1 09:00
  timezone text NOT NULL,                     -- default user tz, else org tz
  language CHECK IN ('en','hi') DEFAULT 'en',
  privacy_mode CHECK IN ('full','summary_only') DEFAULT 'full',  -- summary_only: no amounts or names in the email body
  scope_venture_ids uuid[] NULL,              -- NULL = all ventures the user can access
  send_when_empty bool DEFAULT false (daily only),
  PRIMARY KEY (org_id, user_id, type))
briefing (id, org_id, user_id, type, period_key text, period_start date, period_end date, status CHECK IN ('queued','built','sent','skipped','failed'),
  content_json_s3_key, html_s3_key, ses_message_id NULL, skip_reason NULL, created_at, sent_at,
  UNIQUE (org_id, user_id, type, period_key))
briefing_action_token (id, org_id, user_id, proposal_id, proposal_version int, action CHECK IN ('approve','reject','open'),
  token_hash bytea UNIQUE, expires_at, used_at NULL, used_ip NULL, created_at)
team_update (id, org_id, venture_id, author_user_id, week_start date, body_markdown (≤ 2,000 chars), created_at, updated_at,
  UNIQUE (org_id, venture_id, author_user_id, week_start))
```
- Default subscriptions: owners/admins → daily + weekly + monthly (portfolio); managers → weekly for their ventures; accountants → monthly finance; viewers → monthly only if an owner enables it for them; members → none (can opt in to weekly team digest without money).
- Content always respects the recipient's permissions **at build time** (`can()` + RLS under `withTenant` with the recipient's user ID). No money for users without `finance.view`.
- Users manage their subscriptions at `/account/briefings` (per org) and via the unsubscribe link.

### 2. Content (built deterministically from F07/F12/F13/F14 data; period in the subscription timezone)
| Section | Daily (yesterday) | Weekly (last Mon–Sun) | Monthly (last calendar month) |
|---|---|---|---|
| Headline numbers (Revenue, Net profit, Cash, Spend) per venture + total | ✓ | ✓ with vs previous week | ✓ with vs previous month and vs same month last year if available |
| Decisions waiting for you (pending proposals you can approve) with buttons | ✓ | ✓ | ✓ |
| Alerts (new Errors/Warnings from Advisors) | new since last daily | top 10 open | summary by category |
| Team updates (`team_update`) and team proposals | — | ✓ | — |
| MBA suggestions (rule/AI proposals created in the period) | — | ✓ | ✓ |
| Did it work? (executed proposals whose outcome is due) with Worked / Didn't / Too early buttons | — | ✓ | ✓ |
| Capital envelopes (allotted / burned / committed / available) | — | — | ✓ |
| Venture ranking by net result, suggested reallocation (as a **manual** proposal link, never auto) | — | — | ✓ |
| Compliance due next 30 days (confirmed items only) | due ≤ 7 days | ✓ | ✓ |
- **Optional AI summary paragraph** (org AI access `full` only): 3–5 sentences "What changed and why" written from the computed JSON only (not raw data). Validate that every amount/percentage/date in the paragraph exists in the JSON; otherwise drop the paragraph (never send unverified numbers).
- Every figure links into the app (deep link to the exact report/finding/proposal).
- `summary_only` privacy mode: email lists only counts and titles without amounts or contact names ("3 decisions waiting", "Revenue update available") with a "View in MBA" button.
- Empty daily briefing (no activity, no pending decisions, no new alerts) → `skipped` unless `send_when_empty`.
- Team update prompt: Friday 16:00 (venture tz) in-app nudge + optional email to managers/members: "Share this week's update for <venture>" → simple form; included in Monday's weekly briefing.

### 3. Email rendering and delivery
- React Email templates in `packages/email` (`briefing-daily`, `briefing-weekly`, `briefing-monthly`) with HTML + plain-text parts; mobile-first single column; dark-mode safe colours; Indian number formatting; Hindi templates via i18n; total HTML size < 90 KB (to avoid Gmail clipping) — if larger, truncate lists with "View all in MBA".
- Subject lines: `MBA daily · <Org> · 2 decisions waiting · Revenue ₹1,24,500` (no amounts in `summary_only` mode).
- Send via SES with the configuration set from infra; **disable SES open and click tracking for briefing emails** (click tracking rewrites links and would break action tokens; opens are not needed).
- Headers: `List-Unsubscribe` with an HTTPS one-click URL and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (unsubscribe disables that briefing type for that org); include a mailto fallback if supported by infra.
- Bounces/complaints (SES events) → mark the subscription `enabled=false` with reason; show a banner in-app to fix the email.
- Store rendered HTML + JSON in S3 (`org/{orgId}/briefings/{userId}/{id}.*`, 365-day retention) for the in-app **Briefings archive** (`/account/briefings/archive`), viewable only by the recipient.

### 4. Secure action buttons (most important part)
- For each pending proposal shown, generate tokens for `approve`, `reject` and `open` (32 random bytes, base64url; store SHA-256 hash only), bound to `(user_id, proposal_id, proposal_version)`, expiring **24 hours** after sending, single use.
- Button URLs: `https://<app>/a/{token}` — **GET never changes anything** (mail security scanners pre-fetch links). GET renders a minimal confirmation page: proposal title, venture, what will change, cost (unless `summary_only`), tier, and a **Confirm approve / Confirm reject** button (POST with a per-page anti-CSRF nonce), plus "Open in MBA".
- POST rules by tier:
  - `low`: token valid + not used + not expired + proposal still `pending` at the same version + recipient still authorized → decision recorded with `channel='email'`, `auth_strength='email_token'`.
  - `medium`: additionally requires a signed-in session **of the same user** (redirect to sign-in, then back to the confirmation page — user clicks confirm again).
  - `high`: requires the same user's session **and** step-up (`requireRecentAuth(300)`); after step-up, the user clicks confirm again (never auto-submit).
  - Session user ≠ token user → `TOKEN_USER_MISMATCH` (shows "This link was sent to someone else").
  - Proposal version changed or no longer pending → "This decision has changed since the email was sent" + Open in MBA.
- Tokens are invalidated when used, when the proposal changes, or when the user's membership/role changes.
- Rate limit `/a/*` (per IP and per token); log attempts (no token values).
- "Did it work?" buttons use the same mechanism with `low` tier semantics (outcome recording only).

### 5. Scheduling and jobs
- EventBridge Scheduler every 15 minutes → `scheduler` queue → job lists due subscriptions via `withSystem` (returns only `org_id`, `user_id`, `type`) → enqueues one `build-briefing` job per recipient with idempotency key `briefing:{org}:{user}:{type}:{periodKey}`.
- A subscription is due when the current time in its timezone ≥ `send_local_time` on the scheduled day and no `briefing` row exists for the period. Daylight-saving-safe (use IANA time zones; India has no DST but recipients abroad may).
- `build-briefing` runs under `withTenant` as the recipient; builds JSON → renders → stores → sends; retries on transient SES errors; never sends twice (unique row + SES idempotency via stored message ID).
- Catch-up: if the system was down, send at most the latest missed period per type (no flood).

### 6. Screens
- `/account/briefings`: per org, per type: on/off, time, timezone, language, privacy mode, ventures scope, send-when-empty (daily); **Send me a preview now** (sends to self, marked "Preview").
- Org settings → Briefings (owner/admin): defaults for new members; enable monthly for viewers.
- Venture → Team updates: list by week; write/edit own update.
- Briefings archive.

### 7. API
`GET/PUT /v1/me/briefing-subscriptions`, `POST /v1/me/briefings:preview`, `GET /v1/me/briefings` (archive), `GET /a/{token}` (HTML page via web app), `POST /a/{token}` (decision), `POST /v1/unsubscribe/{token}` (one-click), CRUD `…/ventures/{ref}/team-updates`.

## Out of scope
WhatsApp/SMS delivery, AMP-for-email interactive content, editing proposals from email.

## Acceptance criteria
1. A GET request to an approve link (simulating a mail scanner) changes nothing; only the POST confirmation records the decision.
2. A forwarded email's approve link, opened by another signed-in user, fails with `TOKEN_USER_MISMATCH`; opened while signed out for a `low` proposal still requires the confirm POST and is bound to the original recipient's authority (recorded as email-token); for `medium`/`high` it requires the recipient's own sign-in.
3. High-tier approval from email requires step-up and a second click after re-authentication.
4. Tokens expire after 24 h, are single-use, and become invalid when the proposal is edited (version change).
5. Each recipient receives at most one briefing per type per period even with duplicate scheduler messages (idempotency test).
6. A manager receives only their ventures; a member's weekly digest contains no money fields (contract test on built JSON).
7. AI summary with a number not present in the JSON is dropped (unit test with a mocked model).
8. `summary_only` emails contain no `₹` amounts and no contact names (snapshot test).
9. One-click unsubscribe (POST) disables only that briefing type for that org.
10. Email HTML < 90 KB for an org with 10 ventures and 30 pending decisions (truncation works).
11. SES click/open tracking is disabled for briefing sends (assert configuration on the send call).
12. Daily briefing for a user in `Asia/Kolkata` set to 08:00 is sent between 08:00 and 08:15 IST and covers the previous calendar day in IST.

## Tests
Unit (period calculation across time zones, content builders per role, number validator, token lifecycle), integration (scheduler fan-out, idempotency, SES mocked, unsubscribe, bounce handling), e2e (preview email rendered, approve via link flows for each tier with Playwright, mobile rendering screenshot tests of templates).
