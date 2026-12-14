import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

import type { CheckoutRequest, SiteCard } from '@mba/contracts';

import { fail } from './billing-book';

export const hash = (value: string) =>
  createHash('sha256').update(value).digest();
function encryptionKey() {
  const key = Buffer.from(process.env.WEBSITE_ENCRYPTION_KEY ?? '', 'base64');
  if (key.length !== 32) return fail('STORAGE_UNAVAILABLE', 503);
  return key;
}
export function seal(value: string, context: string) {
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  cipher.setAAD(Buffer.from(context));
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]);
}
export function unseal(data: Buffer, context: string) {
  const cipher = createDecipheriv(
    'aes-256-gcm',
    encryptionKey(),
    data.subarray(0, 12),
  );
  cipher.setAAD(Buffer.from(context));
  cipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([
    cipher.update(data.subarray(28)),
    cipher.final(),
  ]).toString();
}
export const sign = (scope: string) =>
  createHmac('sha256', encryptionKey()).update(scope).digest('base64url');
export function equal(a: string, b: string) {
  return timingSafeEqual(hash(a), hash(b));
}
export function offer(mrp: number, price: number) {
  const savings = Math.max(0, mrp - price);
  return {
    savings,
    offerPct: savings
      ? Number((BigInt(savings) * 200n + BigInt(mrp)) / (BigInt(mrp) * 2n))
      : 0,
    hasOffer: savings > 0,
  };
}
export const title = (name: string, sku: string) => name.trim() || sku;
export function isGenericName(name: string, sku: string) {
  const clean = name.trim();
  if (!clean) return true;
  const upper = clean.toUpperCase();
  const code = sku.trim().toUpperCase();
  if (upper === code) return true;
  return /^(?:ITEM|PRODUCT|DESIGN|SKU|ARTICLE)?[\s#_-]*[A-Z]{0,4}\d{2,}$/.test(
    upper,
  );
}
export function productSeo(input: {
  shopName: string;
  name: string;
  sku: string;
  category: string;
  colour: string;
  description: string;
}) {
  const heading = title(input.name, input.sku);
  const category =
    input.category && !/^uncategorized$/i.test(input.category)
      ? input.category.trim()
      : 'Jewellery';
  const fallbackDesc = [
    heading,
    input.colour.trim() ? `${input.colour.trim()} finish` : '',
    category,
    `Code ${input.sku}`,
  ]
    .filter(Boolean)
    .join(' · ');
  const description = input.description.trim() || fallbackDesc;
  return {
    title: `${heading} · ${input.shopName}`,
    description: description.slice(0, 160),
    isGeneric: isGenericName(input.name, input.sku),
  };
}
export type Item = Pick<
  SiteCard,
  | 'sku'
  | 'variant'
  | 'product'
  | 'name'
  | 'colour'
  | 'description'
  | 'category'
  | 'mrp'
> & {
  subcategory?: string;
  style?: string;
  polish?: string;
  size?: string;
  tags?: string;
  available: number;
  rate: number;
  wholesale: number | null;
  retail: boolean;
  trade: boolean;
  photo: string | null;
};
export function project(x: Item, channel: 'retail' | 'trade'): SiteCard | null {
  const price = channel === 'retail' ? x.rate : x.wholesale;
  if (!x[channel] || x.available <= 0 || !price || price < 1) return null;
  const tags = [
    ...new Set(
      (x.tags ?? '')
        .split(/[,;]+/)
        .map((t) => t.trim())
        .filter(Boolean),
    ),
  ].slice(0, 6);
  const subcategory = x.subcategory?.trim() || undefined;
  const style = x.style?.trim() || undefined;
  const polish = x.polish?.trim() || undefined;
  const size = x.size?.trim() || undefined;
  return {
    variant: x.variant,
    product: x.product,
    name: title(x.name, x.sku),
    sku: x.sku,
    description: x.description,
    category: x.category,
    ...(subcategory ? { subcategory } : {}),
    ...(style ? { style } : {}),
    ...(polish ? { polish } : {}),
    ...(size ? { size } : {}),
    ...(tags.length ? { tags } : {}),
    ...(x.available <= 3 ? { lowStock: true } : {}),
    colour: x.colour,
    price,
    mrp: x.mrp,
    image: null,
    ...offer(x.mrp ?? price, price),
  };
}
export function tradeRequest(
  items: Item[],
  lines: CheckoutRequest['lines'],
  minimum: number,
) {
  const quoted = lines.map((l) => {
    const item = items.find((x) => x.variant === l.variant);
    const product = item && project(item, 'trade');
    if (!item || !product || item.available < l.pieces)
      return fail('STOCK_SHORT', 409);
    return { ...l, sku: product.sku, price: product.price };
  });
  const total = quoted.reduce((sum, l) => sum + l.price * l.pieces, 0);
  if (!Number.isSafeInteger(total) || total < minimum)
    return fail('MINIMUM_ORDER');
  return { total, lines: quoted };
}
export type Rack = {
  variant: string;
  rack: string;
  location: string;
  pieces: number;
};
export function allocateStock(
  racks: Rack[],
  variant: string,
  quantity: number,
) {
  let remaining = quantity;
  const allocated = [];
  for (const row of racks) {
    if (row.variant !== variant || row.pieces < 1) continue;
    const pieces = Math.min(row.pieces, remaining);
    allocated.push({ ...row, pieces });
    remaining -= pieces;
    if (!remaining) return allocated;
  }
  return null;
}
