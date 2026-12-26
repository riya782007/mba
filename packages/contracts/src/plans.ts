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
export const TERMS_VERSION = '2026-12-26';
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
export type Checkout = z.infer<typeof checkout>;
export type Feature = z.infer<typeof feature>;
export type Code = z.infer<typeof code>;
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
    }),
  ),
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
  shops: z.array(access),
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
