import { randomInt } from 'node:crypto';

import { type ErpCommand } from '@mba/contracts';
import { z } from 'zod';

import { fail } from './billing-book';
import { connectionSave } from './erp-connections';
import { type Ctx } from './erp-stock';
import { reserveNumber } from './erp-whatsapp-routing';

// WhatsApp connected with Facebook (Meta Embedded Signup). The shop owner
// taps Connect, signs in with Facebook, picks or creates their WhatsApp
// Business Account and verifies their own number with a code. Facebook hands
// the page a one-time code; the API swaps it for the shop's business token,
// subscribes Newvora's Meta app to the shop's account so replies and
// delivery updates reach Newvora, registers the number for the Cloud API,
// asks Meta to approve the bill template, and saves the keys under
// Connections like any pasted ones. The shop never sees a token.
// https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation
// https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-customers-as-a-solution-partner/

type Cmd<A extends ErpCommand['action']> = Extract<ErpCommand, { action: A }>;

const settings = z.object({
  META_APP_ID: z.string().regex(/^[0-9]{5,20}$/),
  META_APP_SECRET: z.string().min(16),
  /** The Embedded Signup configuration made under Facebook Login for Business. */
  META_SIGNUP_CONFIG_ID: z.string().regex(/^[0-9]{5,20}$/),
  META_GRAPH_VERSION: z
    .string()
    .regex(/^v[0-9]{2}\.0$/)
    .default('v26.0'),
  /** A Multi-Partner Solution with a Solution Partner whose credit line
   * pays the shops' message charges; shops pay Meta themselves without it. */
  META_SOLUTION_ID: z
    .string()
    .regex(/^[0-9]{5,25}$/)
    .optional()
    .catch(undefined),
});

function config() {
  const env = settings.safeParse(process.env);
  return env.success ? env.data : null;
}

/** What the browser needs to open Facebook's sign-up; nothing secret. */
export function signupConfig() {
  const env = config();
  return env
    ? {
        appId: env.META_APP_ID,
        configId: env.META_SIGNUP_CONFIG_ID,
        version: env.META_GRAPH_VERSION,
        solutionId: env.META_SOLUTION_ID ?? null,
      }
    : null;
}

type Graph = { ok: boolean; status: number; body: Record<string, unknown> };

async function graph(
  path: string,
  init: { method?: 'GET' | 'POST'; token?: string; body?: object } = {},
): Promise<Graph | null> {
  try {
    const r = await fetch('https://graph.facebook.com/' + path, {
      method: init.method ?? 'GET',
      headers: {
        ...(init.token ? { authorization: 'Bearer ' + init.token } : {}),
        ...(init.body ? { 'content-type': 'application/json' } : {}),
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    const body = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: r.ok, status: r.status, body };
  } catch {
    /* Never pass upstream errors, codes or tokens on. */
    return null;
  }
}

/** The bill template the ERP fills: customer, shop, bill number, amount. */
export const BILL_TEMPLATE = {
  name: 'bill_ready',
  language: 'en',
  category: 'UTILITY',
  components: [
    {
      type: 'BODY',
      text: 'Hello {{1}}, thank you for shopping at {{2}}. Your bill {{3}} for {{4}} is ready. Please keep this message for your records.',
      example: { body_text: [['Asha', 'Blythe Diva', 'B-1024', '₹2,450.00']] },
    },
  ],
};

export async function whatsappConnect(c: Ctx, x: Cmd<'whatsappConnect'>) {
  const env = config();
  if (!env) return fail('WHATSAPP_SIGNUP_OFF', 503);
  const v = env.META_GRAPH_VERSION;

  const exchange = await graph(
    v +
      '/oauth/access_token?' +
      new URLSearchParams({
        client_id: env.META_APP_ID,
        client_secret: env.META_APP_SECRET,
        code: x.code,
      }).toString(),
  );
  const token = exchange?.ok ? exchange.body.access_token : null;
  if (typeof token !== 'string' || token.length < 20)
    return fail(exchange ? 'SIGNUP_EXPIRED' : 'UNREACHABLE', 502);

  // Both IDs came from the browser. Check their association before changing
  // subscriptions, registering a number or submitting any templates.
  const phones = await graph(
    v + '/' + x.wabaId + '/phone_numbers?fields=id&limit=100',
    { token },
  );
  if (!phones?.ok) return fail('SIGNUP_INCOMPLETE', 502);
  const list = phones.body.data;
  if (
    !Array.isArray(list) ||
    !list.some(
      (phone: unknown) =>
        phone &&
        typeof phone === 'object' &&
        'id' in phone &&
        phone.id === x.phoneNumberId,
    )
  )
    return fail('WHATSAPP_NUMBER_MISMATCH', 422);
  await reserveNumber(c, x.phoneNumberId);

  // Replies, delivery receipts and template approvals reach Newvora's webhook.
  const subscribed = await graph(v + '/' + x.wabaId + '/subscribed_apps', {
    method: 'POST',
    token,
  });
  if (!subscribed?.ok) return fail('SIGNUP_INCOMPLETE', 502);

  // A number already on the Cloud API keeps its own PIN and registration;
  // Meta then refuses this call, and the test below still decides.
  const pin = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const registered = await graph(v + '/' + x.phoneNumberId + '/register', {
    method: 'POST',
    token,
    body: { messaging_product: 'whatsapp', pin },
  });

  // Meta reviews the template, usually within minutes. A template that
  // already exists under this name is kept as it is.
  await graph(v + '/' + x.wabaId + '/message_templates', {
    method: 'POST',
    token,
    body: BILL_TEMPLATE,
  });

  return connectionSave(c, {
    action: 'connectionSave',
    credentials: {
      provider: 'whatsapp',
      phoneNumberId: x.phoneNumberId,
      accessToken: token,
      wabaId: x.wabaId,
      ...(registered?.ok ? { pin } : {}),
    },
  });
}
