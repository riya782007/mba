# WhatsApp connected with Facebook

Shop owners connect WhatsApp on the ERP's **Connections** card with
**Connect with Facebook**. They sign in with Facebook, pick or create their WhatsApp
Business Account and verify their own shop number with a code. No keys are
pasted. Pasting keys still works for shops that already have them.

Meta allows one business per WhatsApp account and number, so every shop
connects its own number. Newvora's own number is only for Newvora's own
messages.

## What the API does after sign-up

`whatsappConnect` (`apps/api/src/erp-whatsapp-signup.ts`), within Meta's
30-second code window:

1. Swaps Facebook's code for the shop's business token.
2. Subscribes Newvora's Meta app to the shop's WhatsApp Business Account,
   so replies, delivery receipts and template approvals reach Newvora.
3. Registers the number for the Cloud API with a random six-digit two-step
   PIN, kept sealed with the keys. A number already registered keeps its own.
4. Submits the `bill_ready` Utility template (customer, shop, bill number,
   amount) for Meta's approval.
5. Saves and tests the keys like pasted ones. Nothing is saved when Meta
   refuses the code.

## Owner set-up (once, in Meta for Developers)

1. Verify Newvora's business portfolio in Meta Business Suite.
2. In the Newvora Business app, add **Facebook Login for Business** and make
   a configuration for **WhatsApp Embedded Signup** with the
   `whatsapp_business_management` and `whatsapp_business_messaging`
   permissions.
3. Under Facebook Login for Business settings, add `https://newvora.in/` to
   **Allowed domains** and **Valid OAuth redirect URIs**, and turn on
   **Enforce HTTPS**.
4. Request Advanced Access to both permissions in App Review (Meta asks for
   a screen recording of a message sent and a template made).
5. Add these to the `mba-api` project on Vercel (Production):
   - `META_APP_ID`: the app's ID (App settings > Basic).
   - `META_APP_SECRET`: the app secret, typed into Vercel only.
   - `META_SIGNUP_CONFIG_ID`: the configuration's ID from step 2.
   - `META_GRAPH_VERSION` (optional): `v26.0` if left out.

Until all three required values are set, the button stays hidden and shops
can paste keys as before.

## Webhook and WhatsApp chats

Meta posts every connected shop's messages and delivery updates to one
callback. Each shop's number is mapped to the shop when its WhatsApp keys
are saved (`erp_whatsapp_route`, migration `0042_erp_whatsapp_inbox`).
Customers' messages show on the ERP's **WhatsApp chats** tab; staff can
answer in their own words for 24 hours after the customer's last message.

Owner set-up, in the Meta app's **WhatsApp > Configuration**:

1. Callback URL: `https://newvora.in/api/webhooks/whatsapp`.
2. Verify token: any long random text, also saved on `mba-api` as
   `META_WEBHOOK_VERIFY_TOKEN` (at least 16 characters). Set it on Vercel
   and redeploy before pressing **Verify and save** in Meta.
3. Subscribe to the **messages** field.

The webhook checks Meta's `X-Hub-Signature-256` with `META_APP_SECRET`.

## Message charges

Meta bills each shop's WhatsApp account by default. To pay for shops and
include messages in Newvora plans, a Meta Solution Partner's credit line can
be attached to each shop's account; that is a later step.

The page's security policy allows Facebook's SDK, frames and API on the
`/erp` page only (`apps/web/middleware.ts`).
