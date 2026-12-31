import { z } from 'zod';
export const feature = z.enum([
  'ai_labels',
  'billing',
  'catalogue_stock',
  'website_retail',
  'website_trade',
  'erp',
]);
export const code = z.enum([
  'labels',
  'labels_billing',
  'combo',
  'website',
  'build',
  'erp',
  'erp_suite',
]);
const id = z.uuid(),
  version = z.int().positive(),
  text = z.string().trim().min(1).max(200);
const shop = { shop: id };
const tier = code.exclude(['website', 'build']);
/** The terms a shop owner agrees to when paying. Bump it whenever the Terms page changes. */
export const TERMS_VERSION = '2026-12-30';
export const checkout = z.strictObject({
  ...shop,
  code,
  version,
  terms: z.literal(TERMS_VERSION),
});
export const businessKind = z.enum([
  'retailer',
  'wholesaler',
  'manufacturer',
  'other',
]);
// One sign-up = one shop. Asked once, right after the first sign-in.
export const startShop = z.strictObject({
  name: z.string().trim().min(2).max(80),
  kind: businessKind,
  city: z.string().trim().min(2).max(60),
  phone: z
    .string()
    .transform((v) => v.replace(/[\s-]/g, '').replace(/^(\+91|0)/, ''))
    .pipe(z.string().regex(/^[6-9][0-9]{9}$/)),
});
export type StartShop = z.infer<typeof startShop>;
export const command = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('grant'),
    ...shop,
    feature,
    end: z.iso.datetime(),
    note: text,
  }),
  z.strictObject({ action: z.literal('revoke'), ...shop, id, version }),
  z.strictObject({
    action: z.literal('trial'),
    ...shop,
    days: z.int().min(1).max(365),
    version,
  }),
  z.strictObject({ action: z.literal('view'), ...shop }),
  z.strictObject({
    action: z.literal('suspend'),
    ...shop,
    note: z.string().trim().min(1).max(200),
  }),
  z.strictObject({ action: z.literal('resume'), ...shop }),
  z.strictObject({
    action: z.literal('price'),
    code,
    version,
    net: z.int().positive().max(999999999),
  }),
  z.strictObject({
    action: z.literal('manual'),
    ...shop,
    code: code.exclude(['build']),
    version,
    method: z.enum(['cash', 'bank']),
    amount: z.int().positive(),
  }),
  z.strictObject({ action: z.literal('pause'), ...shop, id, version }),
  z.strictObject({
    action: z.literal('change'),
    ...shop,
    id,
    version,
    code: tier,
    priceVersion: version,
  }),
  z.strictObject({
    action: z.literal('lead'),
    id: id.optional(),
    version: version.optional(),
    name: text,
    phone: z.string().regex(/^[+0-9 -]{7,20}$/),
    area: text,
    status: z.enum(['called', 'meeting', 'trial', 'paying', 'lost']),
    followUp: z.iso.date(),
    notes: z.string().max(500),
  }),
]);
export type Command = z.infer<typeof command>;
/** A shop can pause its own plan for at most this many days in any 365. */
export const PAUSE_DAYS_PER_YEAR = 90;
/** What the shop owner can do to their own plan from Plan and billing. */
export const ownerPlan = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('pause'),
    ...shop,
    id,
    version,
    days: z.int().min(7).max(PAUSE_DAYS_PER_YEAR),
  }),
  z.strictObject({ action: z.literal('resume'), ...shop, id, version }),
]);
export type OwnerPlan = z.infer<typeof ownerPlan>;
/** The owner pays the one-time setup fee for the items picked on the Plans page. */
export const setupCheckout = z.strictObject({
  ...shop,
  picked: z.record(z.string().regex(/^[a-z_]{2,30}$/), z.int().min(0).max(10)),
  /** The total the owner saw, in rupees; refused if Newvora's price differs. */
  total: z.int().min(10_000).max(40_000),
  terms: z.literal(TERMS_VERSION),
});
export type SetupCheckout = z.infer<typeof setupCheckout>;
export const reminderKind = z.enum([
  'trial_ending',
  'trial_ended',
  'renewal',
  'pay_manual',
  'payment_failed',
  'paused',
  'resuming',
]);
export type ReminderKind = z.infer<typeof reminderKind>;
export type Checkout = z.infer<typeof checkout>;
export type Feature = z.infer<typeof feature>;
export type Code = z.infer<typeof code>;
// Reference prices in paise. Existing plan versions and provider mandates
// retain their amounts. Checkout always uses the platform's current quote.
export const listPrices = {
  labels: 300000,
  labels_billing: 500000,
  combo: 800000,
  erp: 1000000,
  erp_suite: 1200000,
  website: 300000,
  build: 1500000,
} as const satisfies Record<Code, number>;
export const planAccess = {
  labels: ['ai_labels'],
  labels_billing: ['ai_labels', 'billing'],
  combo: ['ai_labels', 'billing', 'catalogue_stock'],
  website: ['website_retail', 'website_trade'],
  build: [],
  erp: ['erp'],
  erp_suite: ['ai_labels', 'billing', 'catalogue_stock', 'erp'],
} as const satisfies Record<Code, readonly Feature[]>;
export function planTiming(current: Code, next: Code) {
  if (
    current === next ||
    current === 'build' ||
    next === 'build' ||
    current === 'website' ||
    next === 'website'
  )
    return;
  const incoming: readonly Feature[] = planAccess[next];
  return planAccess[current].every((f) => incoming.includes(f))
    ? 'now'
    : 'cycle_end';
}

export const price = z.object({ code, version, net: z.int(), amount: z.int() });
export const access = z.object({
  id,
  name: z.string(),
  status: z.string(),
  features: z.array(feature),
  trialEnd: z.string(),
  days: z.int(),
  version,
  owner: z.boolean(),
  suspended: z.boolean().default(false),
});
/** What one shop's owner sees on its Plan and billing page. */
export const billingView = z.object({
  shop: access,
  subscriptions: z.array(
    z.object({
      id,
      code,
      status: z.string(),
      method: z.string(),
      amount: z.int(),
      periodEnd: z.string().nullable(),
      accessEnd: z.string().nullable(),
      next: code.nullable(),
      invoice: z.string().nullable(),
      date: z.string(),
      version: version.optional(),
    }),
  ),
  /** Timely notes for the owner: trial end, renewals, failed payments, pauses. */
  reminders: z
    .array(
      z.object({
        kind: reminderKind,
        date: z.string(),
        amount: z.int().optional(),
        code: code.optional(),
      }),
    )
    .default([]),
  /** One-time setup orders, newest first. */
  setupOrders: z
    .array(
      z.object({
        id,
        amount: z.int(),
        status: z.string(),
        date: z.string(),
        lines: z.array(
          z.object({
            id: z.string(),
            en: z.string(),
            hi: z.string(),
            units: z.int(),
            inr: z.int(),
          }),
        ),
      }),
    )
    .default([]),
  /** Self-serve pause allowance over the last 365 days. */
  pause: z
    .object({
      used: z.int(),
      left: z.int(),
      resumeAt: z.string().nullable(),
    })
    .default({ used: 0, left: PAUSE_DAYS_PER_YEAR, resumeAt: null }),
  /** Who issues Newvora's receipts and invoices, and who they are made out to. */
  seller: z
    .object({
      name: z.string(),
      address: z.string(),
      gstin: z.string().nullable(),
      pan: z.string().nullable().optional(),
      udyam: z.string().nullable().optional(),
      email: z.string(),
      phone: z.string(),
    })
    .optional(),
  buyer: z
    .object({
      name: z.string(),
      address: z.string().nullable(),
      gstin: z.string().nullable(),
    })
    .optional(),
  usage: z.array(z.object({ metric: z.string(), units: z.int() })),
  terms: z.object({
    current: z.string(),
    accepted: z.string().nullable(),
    at: z.string().nullable(),
  }),
  prices: z.array(price),
});
export type BillingView = z.infer<typeof billingView>;
export const membership = z.object({
  shops: z.array(
    access.extend({
      orders: z.array(code).optional(),
      built: z.boolean().optional(),
    }),
  ),
  prices: z.array(price),
});
export const dashboard = z.object({
  accounts: z.array(
    z.object({
      id,
      email: z.string(),
      name: z.string().nullable(),
      joined: z.string(),
      lastSignIn: z.string().nullable(),
      signIns: z.int(),
      shop: id.nullable(),
    }),
  ),
  shops: z.array(
    access.extend({
      mrr: z.int(),
      last: z.string().nullable(),
      kind: businessKind.nullable(),
      city: z.string().nullable(),
      phone: z.string().nullable(),
      created: z.string(),
      usage: z.array(
        z.object({
          metric: z.string(),
          provider: z.string().nullable(),
          units: z.int(),
          cost: z.int().nullable(),
        }),
      ),
      grants: z.array(
        z.object({ id, version, feature, end: z.string(), note: z.string() }),
      ),
    }),
  ),
  prices: z.array(price),
  payments: z.array(
    z.object({
      id,
      version,
      shop: id,
      code,
      status: z.string(),
      method: z.string(),
      amount: z.int(),
      invoice: z.string().nullable(),
      date: z.string(),
      events: z.array(z.string()),
    }),
  ),
  leads: z.array(
    z.object({
      id,
      version,
      name: text,
      phone: z.string(),
      area: z.string(),
      status: z.string(),
      followUp: z.string(),
      notes: z.string(),
    }),
  ),
});
export type Dashboard = z.infer<typeof dashboard>;
export const result = z.object({
  ok: z.literal(true),
  url: z.url().optional(),
  view: access.optional(),
});
