# F03 — Authentication & accounts (Amazon Cognito)

> **Hosting override (2026-12-03):** build this with **Supabase Auth** instead of Cognito, following `docs/ai/03b-hosting-vercel-supabase.md` §2 (JWKS verification, `amr` timestamps for step-up, `cognito_sub` → `auth_subject`). Keep the same behaviour, routes, guards, audit and tests described below; map each Cognito step to its Supabase Auth equivalent and log choices in `DECISIONS-LOG.md`.

**Depends on:** F02. **Read first:** `01`, `02` (§9 cookies/CSRF), `03` (Auth stack), `04`.

## Goal
Founders sign in securely without passwords, stay signed in safely, and can prove a *recent* sign-in when approving high-risk actions (step-up).

## Verified facts to respect (re-check the linked docs while building)
- Cognito **Essentials** feature plan supports passwordless sign-in with **email OTP**, **SMS OTP** and **passkeys**, via choice-based sign-in (`ALLOW_USER_AUTH`). https://docs.aws.amazon.com/cognito/latest/developerguide/feature-plans-features-essentials.html
- Passwordless sign-in **cannot be combined with required MFA** in the same user pool. Therefore MBA uses **step-up by fresh sign-in** (see §4), not Cognito MFA.
- Configure Cognito to send email through **Amazon SES** (the default Cognito sender has a very low daily limit).
- Do **not** enable SMS OTP in MVP (cost and India DLT registration requirements).

## In scope

### 1. Cognito configuration (CDK `Auth` stack)
- User pool, Essentials plan, sign-in with email (case-insensitive), choice-based auth with `EMAIL_OTP` and `WEB_AUTHN` (passkeys); Google as a federated IdP; attribute mapping: email, name.
- Managed login (hosted pages) branded with MBA tokens, **or** a custom UI using the Cognito APIs — choose managed login for MVP (less security surface) and record in `DECISIONS-LOG.md`.
- Web app client: Authorization Code flow with PKCE; callback/logout URLs per environment; access token 15 min, ID token 15 min, refresh token 30 days with **refresh token rotation** enabled.
- Account takeover basics: account enumeration prevention ON; advanced security features as available in the chosen plan (document what is and isn't on).

### 2. Web session (BFF)
- Next.js route handlers implement login (`/auth/login` → Cognito), callback (`/auth/callback` exchanges code server-side), logout (`/auth/logout` revokes refresh token + clears cookies), refresh (silent, server-side).
- Tokens stored only in encrypted `HttpOnly; Secure; SameSite=Lax; Path=/` cookies. Never exposed to client JS.
- CSRF double-submit token for all state-changing BFF calls.
- API verifies access tokens with `aws-jwt-verify` (issuer, audience/client_id, token_use, expiry); rejects tokens with `auth_time` in the future or > 30 days old.

### 3. User provisioning and account page
- First successful sign-in → `POST /v1/me/bootstrap` → SECURITY DEFINER function `app_upsert_user(cognito_sub, email, full_name)` creates/updates `app_user`. Idempotent.
- `GET /v1/me` → profile + memberships summary (org slug, name, role, plan).
- Account page (`/account`): name, locale (`en-IN`, `hi-IN`), timezone, theme; passkey management (list/add/remove via Cognito APIs); "Sign out of all devices" (global sign-out); delete account.
- Delete account: blocked with `ACCOUNT_SOLE_OWNER` if the user is the only owner of any organization (UI lists those orgs and links to transfer ownership). Otherwise: remove memberships, anonymise `app_user` (`email` → `deleted+<id>@invalid`, name null, `deleted_at` set), delete the Cognito user, write audit entries in each affected org.

### 4. Step-up authentication (used by F14/F15)
- `requireRecentAuth(maxAgeSeconds = 300)` guard in the API: checks the ID/access token `auth_time` claim; if older → 401 with problem code `STEP_UP_REQUIRED` and a `returnTo` hint.
- Web handles `STEP_UP_REQUIRED` by sending the user through `/auth/login?prompt=login&returnTo=…` (force fresh authentication), then retrying the original action **only after the user clicks confirm again** (never auto-replay a money action).

### 5. Security events
- Audit (user-level table `user_security_event`: sign-in, sign-out, passkey added/removed, step-up, account deletion) with IP and user agent; visible to the user on the account page.

## Out of scope
Organizations (F04). SSO/SAML for enterprises (later). SMS OTP.

## Acceptance criteria
1. A new user signs in with email OTP, lands on `/orgs` (empty state from F04 or a placeholder), and has an `app_user` row.
2. Signing in again does not create a duplicate user (idempotent bootstrap).
3. Tokens are not readable from `document.cookie` or any client bundle (Playwright check).
4. A state-changing BFF request without the CSRF token returns 403.
5. Expired access token → transparent refresh; revoked refresh token → redirect to login.
6. API rejects a token signed by another user pool or for another client (integration test with crafted JWTs).
7. `requireRecentAuth(300)` passes within 5 minutes of sign-in and returns `STEP_UP_REQUIRED` after.
8. Sole owner cannot delete their account; others can, and their data is anonymised as specified.
9. Logout revokes the refresh token (subsequent refresh fails).
10. Hindi locale selection persists and switches UI language.

## Tests
Unit (token verification, guards), integration (bootstrap idempotency, delete-account rules), e2e (login with Cognito mocked in CI; one smoke test against the real dev pool run manually), security tests (CSRF, cookie flags).
