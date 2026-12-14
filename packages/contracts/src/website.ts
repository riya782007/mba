import { z } from 'zod';

const id = z.uuid();
const text = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^\p{Cc}]+$/u);
const amount = z.int().min(0).max(99999999999);
const slug = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/)
  .refine(
    (x) =>
      ![
        'www',
        'trade',
        'admin',
        'api',
        'app',
        'auth',
        'mail',
        'cdn',
        'support',
        'newvora',
        'storefront',
      ].includes(x),
  );
export const hostName = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/);
export const siteSettings = z.strictObject({
  slug,
  name: text,
  retail: z.boolean().default(false),
  trade: z.boolean().default(false),
  shipping: amount.default(8000),
  minimum: amount.default(300000),
  accent: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default('#155749'),
  logo: id.optional(),
  account: text.default('Razorpay'),
});
export type SiteSettings = z.infer<typeof siteSettings>;
const person = z.strictObject({
  name: text,
  phone: z.string().regex(/^[6-9]\d{9}$/),
  address: text.min(6),
  state: z.string().regex(/^(0[1-9]|[12]\d|3[0-8]|97)$/),
});
export const basket = z
  .array(z.strictObject({ variant: id, pieces: z.int().min(1).max(10000) }))
  .min(1)
  .max(100)
  .refine((xs) => new Set(xs.map((x) => x.variant)).size === xs.length);
export const websiteCheckout = z.strictObject({
  action: z.literal('checkout'),
  key: id,
  lines: basket,
  buyer: person,
  amount: amount.positive(),
});
export type CheckoutRequest = z.infer<typeof websiteCheckout>;
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const reference = z.string().regex(/^[a-zA-Z0-9_]{5,80}$/);
export const merchant = z.strictObject({
  keyId: z.string().regex(/^rzp_(test|live)_[a-zA-Z0-9]{6,60}$/),
  keySecret: z.string().min(12).max(200),
  webhookSecret: z.string().min(16).max(200),
});
const channel = z.enum(['retail', 'trade']);
const selection = z.array(id).min(1).max(250);
export const websiteCommand = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('view') }),
  z.strictObject({
    action: z.literal('settings'),
    settings: siteSettings,
    version: z.int().nonnegative(),
  }),
  z.strictObject({ action: z.literal('keys'), merchant }),
  z.strictObject({
    action: z.literal('publish'),
    products: selection,
    retail: z.boolean(),
    trade: z.boolean(),
  }),
  z.strictObject({ action: z.literal('domain'), host: hostName, channel }),
  z.strictObject({
    action: z.enum([
      'check',
      'remove',
      'help',
      'revokeShare',
      'accept',
      'reject',
    ]),
    id,
  }),
  z.strictObject({
    action: z.literal('dealer'),
    id,
    state: z.enum(['approved', 'declined', 'revoked']),
  }),
  z.strictObject({
    action: z.literal('quote'),
    id,
    state: z.enum(['answered', 'closed']),
  }),
  z.strictObject({
    action: z.literal('share'),
    products: selection,
    hours: z.int().min(1).max(168),
  }),
]);
export type WebsiteCommand = z.infer<typeof websiteCommand>;
export const storefrontCommand = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('resolve') }),
  z.strictObject({
    action: z.literal('catalogue'),
    channel,
    share: token.optional(),
    query: z.string().max(80).default(''),
    category: z.string().max(100).optional(),
    variant: id.optional(),
    sku: z.string().trim().min(1).max(100).optional(),
    page: z.int().min(0).max(10000).default(0),
  }),
  z.strictObject({ action: z.literal('apply'), application: person }),
  z.strictObject({ action: z.literal('quote'), lines: basket, key: id }),
  z.strictObject({ action: z.literal('sheet') }),
  z.strictObject({ action: z.literal('price'), lines: basket, buyer: person }),
  websiteCheckout,
  z.strictObject({ action: z.literal('track'), order: id, token }),
  z.strictObject({
    action: z.literal('confirm'),
    order: id,
    token,
    payment: reference,
    signature: z.string().regex(/^[a-f\d]{64}$/),
  }),
]);
export type StorefrontCommand = z.infer<typeof storefrontCommand>;
export type SiteCard = {
  variant: string;
  product: string;
  sku: string;
  name: string;
  description: string;
  colour: string;
  category: string;
  price: number;
  mrp: number | null;
  image: string | null;
  savings: number;
  offerPct: number;
  hasOffer: boolean;
  colours?: Array<{
    variant: string;
    sku: string;
    colour: string;
    price: number;
  }>;
};
