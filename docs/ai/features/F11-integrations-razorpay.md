> **Superseded (6 Dec 2026)** by `docs/ceo/features/`. Kept for reference only; do not build from this file.

# F11 — Integrations framework + Razorpay (payments → ledger)

**Depends on:** F07 (F10 for customer matching). **Read first:** `01` (§5 rules 5, 8, 11, 18), `02`, `04`.

## Goal
A reusable, secure framework for connecting external services once per organization and linking them to ventures (Supabase-style Integrations page), with **Razorpay** as the first provider so that real payments flow into the books automatically and correctly.

## Ground rules
- MBA **never** moves money. It only receives events and reads data.
- Every Razorpay field, event name, header and signature rule you use must be verified against Razorpay's official documentation (https://razorpay.com/docs/) and linked in a code comment. If a detail cannot be verified, stop and list it under "Open questions".
- Expected (verify): webhooks are signed with HMAC-SHA256 of the **raw request body** using the webhook secret, sent in the `X-Razorpay-Signature` header; an event ID header is available for de-duplication. Verify both before relying on them.

## In scope

### 1. Framework tables
```
integration_connection (id, org_id, public_id text UNIQUE (random, URL-safe, 24 chars), provider text,
  display_name, status CHECK IN ('pending','active','error','disconnected'),
  config jsonb DEFAULT '{}',              -- non-secret settings
  secret_ciphertext bytea NULL,           -- KMS envelope-encrypted (AWS Encryption SDK), encryption context {orgId, connectionId, provider}
  last_event_at, last_error_code, created_*, updated_*, version)
integration_link (id, org_id, connection_id, venture_id, settings jsonb, is_default bool, created_*, UNIQUE (org_id, connection_id, venture_id))
webhook_event (id, org_id, connection_id, provider, external_event_id text, event_type text, received_at,
  signature_valid bool, payload_s3_key text, status CHECK IN ('received','processed','ignored','failed','needs_review'),
  error_code text NULL, processed_at, UNIQUE (org_id, connection_id, external_event_id))
external_object_map (org_id, provider, external_type, external_id, internal_type, internal_id, PRIMARY KEY (org_id, provider, external_type, external_id))
```
- Secrets are decrypted only inside the worker/API process at use time; never returned by any API; never logged. UI shows only "•••• last 4".
- Provider adapters implement a common interface: `verifyWebhook(rawBody, headers, secret)`, `parseEvent(payload)`, `handleEvent(tx, event, ctx)`, `testConnection()`, `describeConfigSchema()`.

### 2. Webhook ingress
- Route: `POST /webhooks/{provider}/{connectionPublicId}` (no user auth). Steps: read **raw body** (disable JSON body parsing on this route) → resolve connection via SECURITY DEFINER function `resolve_connection(public_id)` returning `org_id`, provider, status → decrypt secret → verify signature (constant-time compare) → on failure 401 + metric `webhook_signature_invalid` (no body logged) → on success store raw payload to S3 (`org/{orgId}/webhooks/{connectionId}/{eventId}.json`, SSE-KMS) + `webhook_event` row (dedupe on event ID; duplicates return 200 without reprocessing) → enqueue to `integrations` queue → respond 200 within 2 s.
- WAF rate rule on `/webhooks/*` (from infra). Body size limit 1 MB.

### 3. Razorpay adapter
**Connection setup (Org → Integrations → Razorpay → Connect):**
1. User names the connection, chooses default venture(s) and GST treatment per linked venture: *"Prices include GST at __%"* (rate from the configurable list) or *"Not GST registered / no GST"* (the GST option is only available when the venture's legal entity has a GSTIN — F07 eligibility rule).
2. MBA generates a strong webhook secret and shows the webhook URL + secret once, with step-by-step instructions to add the webhook in the Razorpay Dashboard and select events (list exactly the events you implement).
3. Optional **API key (read-only usage)** for backfill and settlement details: stored encrypted; show a warning that Razorpay keys may grant broad access and recommend creating a dedicated key. (A Razorpay partner OAuth connection is a later phase.)
4. "Waiting for first event…" status until a valid signed event arrives → `active`.

**Event handling (implement only events you have verified):**
- Payment captured → create an **income document** (F07) for the mapped venture, status `paid`, into account **Razorpay Clearing** (asset, system account added to the template), income category = venture default "Sales" account; GST split from the link's GST setting: `net = round(gross × 100 / (100 + rate))`, `gst = gross − net`. Customer: match `contact` by email/phone (F10) or create one with `data_source='integration'`.
- Refund processed → post: Dr **Sales Returns & Refunds** (contra-income, add to template) [+ Dr GST Output Payable for the GST portion] / Cr Razorpay Clearing; link to the original payment via `external_object_map`.
- Settlement processed → Dr Bank (settled amount) + Dr **Payment Gateway Fees** (fee) + Dr GST Input Credit (tax on fee) / Cr Razorpay Clearing (gross). Use fee/tax fields only if verified in the payload or fetched from the Settlements API with the API key; otherwise create the entry for the settled amount and mark a `needs_review` item for the fee difference (never guess fees).
- Venture mapping: `notes.mba_venture` (a venture `ref`) on the payment if present and the venture is linked to this connection; else the connection's default venture; if multiple linked and no default → `needs_review`.
- Unknown/unsupported events → `ignored` (stored, not processed).
- All postings use deterministic idempotency keys `razorpay:{connectionId}:{eventId}` so redelivery never double-posts.
- Currency other than the org base currency → `needs_review` (`CURRENCY_NOT_SUPPORTED`).

**Backfill (optional, needs API key):** "Import last 90 days of payments" job — paginates the payments API, creates income documents for captured payments not already mapped, honours rate limits, resumable, shows progress and a summary.

### 4. Review queue
Venture → Money → **Needs review**: webhook items that could not be auto-posted, with reason, suggested posting, and actions *Post as suggested*, *Edit & post*, *Ignore* (reason required). Count shown as a badge (and later fed to Advisors F13).

### 5. Screens
- **Org → Integrations** (Supabase-style): provider cards (Razorpay active; others "Coming soon": WhatsApp Business, Meta Ads, Google Ads, Shopify, Tally, Google Calendar), each connection row shows status, linked ventures, last event time, actions (Manage, Test, Disconnect). Event log per connection (time, type, status, error) — payloads not shown to non-admins.
- **Venture → Connect** button (top bar from F05): lists connections linked to this venture and suggests ones its Blueprint needs.
- Disconnect: stops processing new events (returns 410 to webhooks), keeps history; requires `org.integrations.manage` and confirmation.

## Out of scope
Razorpay OAuth/partner flow, creating payment links or orders, subscriptions, payouts, Route (splits), any other provider.

## Acceptance criteria
1. A webhook with an invalid signature returns 401, stores nothing in business tables, increments the metric.
2. The same valid event delivered 3 times results in exactly one income document and one journal entry.
3. A ₹1,180.00 captured payment with "includes GST 18%" posts Dr Razorpay Clearing 1,180.00 / Cr Sales 1,000.00 / Cr GST Output 180.00 for the mapped venture.
4. A settlement without verifiable fee data posts the settled amount and creates a `needs_review` item for the remainder; nothing is guessed.
5. A refund posts the reverse impact and links to the original payment.
6. Secrets are never present in API responses, logs or S3 payload copies (test scans).
7. A member without `org.integrations.manage` cannot view secrets, connect or disconnect (403).
8. Events for a disconnected connection get 410 and are not processed.
9. Backfill is resumable after interruption without duplicates.
10. Every Razorpay field used has a doc link comment (reviewer checklist).

## Tests
Unit (signature verification with official test vectors if published, GST split rounding, venture mapping), integration (webhook route with raw body, dedupe, posting via F07 builders, encryption context, RLS), e2e (connect flow UI, review queue actions). Use recorded sample payloads from Razorpay docs stored in `packages/testing/fixtures/razorpay/` with the doc link in a README.
