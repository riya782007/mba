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
export const socialPlatform = z.enum([
  'instagram',
  'facebook',
  'youtube',
  'pinterest',
  'snapchat',
  'google',
  'x',
  'linkedin',
  'bio',
]);
export type SocialPlatform = z.infer<typeof socialPlatform>;
const handle = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[a-zA-Z0-9._-]+$/);
export const campaignSlug = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/);
export const youtubeId = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{11}$/);
const tagToken = z
  .string()
  .trim()
  .toLowerCase()
  .max(64)
  .regex(/^[a-z0-9][a-z0-9_-]*$/);
export const socialProfile = z.strictObject({
  instagram: handle.optional(),
  facebook: handle.optional(),
  youtube: handle.optional(),
  pinterest: handle.optional(),
  x: handle.optional(),
  linkedin: handle.optional(),
  phone: z
    .string()
    .regex(/^[6-9]\d{9}$/)
    .optional(),
  email: z.email().max(100).optional(),
  city: text.optional(),
  story: z
    .string()
    .trim()
    .max(500)
    .regex(/^[^\p{Cc}]+$/u)
    .optional(),
});
export type SocialProfile = z.infer<typeof socialProfile>;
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
  social: socialProfile.optional(),
  // Shows every visible product unless the trader hides it from the website.
  autoList: z.boolean().optional(),
});
export type SiteSettings = z.infer<typeof siteSettings>;
export const pageSort = z.enum([
  'featured',
  'new',
  'offers',
  'price_asc',
  'price_desc',
]);
export const catalogLayout = z.enum(['lookbook', 'grid', 'linesheet']);
export type CatalogLayout = z.infer<typeof catalogLayout>;
export const shareConfig = z.strictObject({
  title: text.default('Curated Catalogue'),
  titleHi: text.optional(),
  note: z
    .string()
    .trim()
    .max(240)
    .regex(/^[^\p{Cc}]+$/u)
    .optional(),
  channel: z.enum(['retail', 'trade']).default('trade'),
  layout: catalogLayout.default('lookbook'),
  showPrices: z.boolean().default(true),
});
export type ShareConfig = z.infer<typeof shareConfig>;
export const campaignPage = z.strictObject({
  slug: campaignSlug,
  platform: socialPlatform,
  active: z.boolean().default(false),
  eyebrow: text.optional(),
  headline: text,
  headlineHi: text.optional(),
  subheadline: z
    .string()
    .trim()
    .max(240)
    .regex(/^[^\p{Cc}]+$/u)
    .optional(),
  subheadlineHi: z
    .string()
    .trim()
    .max(240)
    .regex(/^[^\p{Cc}]+$/u)
    .optional(),
  ctaLabel: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^[^\p{Cc}]+$/u)
    .default('Shop now'),
  ctaLabelHi: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^[^\p{Cc}]+$/u)
    .optional(),
  badge: z
    .string()
    .trim()
    .max(60)
    .regex(/^[^\p{Cc}]+$/u)
    .optional(),
  heroProduct: id.optional(),
  videoId: youtubeId.optional(),
  products: z.array(id).max(60).default([]),
  category: z.string().trim().max(100).optional(),
  sort: pageSort.default('featured'),
  bundleCta: z.boolean().default(false),
  showTrust: z.boolean().default(true),
  links: z
    .array(
      z.strictObject({
        label: text,
        href: z
          .string()
          .trim()
          .min(1)
          .max(120)
          .regex(/^\/[a-zA-Z0-9/_-]*$/),
      }),
    )
    .max(8)
    .default([]),
});
export type CampaignPage = z.infer<typeof campaignPage>;
export const attributionTag = z.strictObject({
  page: z
    .string()
    .trim()
    .toLowerCase()
    .max(64)
    .regex(/^[a-z0-9_-]+$/)
    .default('home'),
  source: tagToken.default('direct'),
  medium: tagToken.default('none'),
  campaign: tagToken.default('none'),
  content: tagToken.optional(),
  term: tagToken.optional(),
});
export type AttributionTag = z.infer<typeof attributionTag>;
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
  attribution: attributionTag.optional(),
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
    // Only switch channels on, never off (listing straight from a purchase).
    keep: z.boolean().optional(),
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
    hours: z.int().min(1).max(720),
    title: text.optional(),
    titleHi: text.optional(),
    note: z
      .string()
      .trim()
      .max(240)
      .regex(/^[^\p{Cc}]+$/u)
      .optional(),
    channel: channel.default('trade'),
    layout: catalogLayout.default('lookbook'),
    showPrices: z.boolean().default(true),
  }),
  z.strictObject({
    action: z.literal('savePage'),
    page: campaignPage,
    version: z.int().nonnegative().optional(),
  }),
  z.strictObject({ action: z.literal('deletePage'), id }),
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
    subcategory: z.string().trim().max(100).optional(),
    style: z.string().trim().max(100).optional(),
    colour: z.string().trim().max(100).optional(),
    skus: z.array(z.string().trim().min(1).max(100)).max(250).optional(),
    offersOnly: z.boolean().optional(),
    minPrice: amount.optional(),
    maxPrice: amount.optional(),
    variant: id.optional(),
    sku: z.string().trim().min(1).max(100).optional(),
    sort: pageSort.optional(),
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
  z.strictObject({ action: z.literal('page'), slug: campaignSlug }),
  z.strictObject({ action: z.literal('links') }),
  z.strictObject({
    action: z.literal('trackEvent'),
    event: z.enum(['view', 'bag', 'checkout']),
    attribution: attributionTag,
  }),
  z.strictObject({ action: z.literal('sharedCatalog'), share: token }),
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
  subcategory?: string;
  style?: string;
  polish?: string;
  size?: string;
  tags?: string[];
  lowStock?: boolean;
  hidePrice?: boolean;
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
    image?: string | null;
    polish?: string;
    size?: string;
  }>;
};
