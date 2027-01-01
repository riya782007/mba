import {
  type SiteCard,
  type SiteSettings,
  siteSettings,
  type StorefrontCommand,
} from '@mba/contracts';
import type { ScopedTransaction } from '@mba/db';
import { rankSearch } from '@mba/pricing';
import { type SQL, sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';
import { thumbnail } from './catalogue-media';
import { type Item, project } from './website-core';

export type Tx = ScopedTransaction;
export const rows = async <T extends Record<string, unknown>>(
  tx: Tx,
  q: SQL,
): Promise<T[]> => (await tx.execute<T>(q)).rows as T[];
export const first = async <T extends Record<string, unknown>>(
  tx: Tx,
  q: SQL,
): Promise<T | undefined> => (await rows<T>(tx, q))[0];
export const lock = async (tx: Tx, org: string) => {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${org}::uuid::text,1))`,
  );
};
export async function isPreviewMode(tx: Tx): Promise<boolean> {
  const grants = await rows<{ preview: boolean }>(
    tx,
    sql`select (source='trial' or (source='grant' and lower(coalesce(note,'')) like 'preview%')) preview
      from shop_entitlement
      where feature in ('website_retail','website_trade')
        and starts_at<=now() and ends_at>now() and revoked_at is null`,
  );
  return grants.length > 0 && grants.every((g) => g.preview);
}
export async function settings(tx: Tx) {
  const data = await first<{
    theme: unknown;
    revision: string;
    version: number;
  }>(tx, sql`select theme,revision,version from website`);
  return data
    ? {
        ...siteSettings.parse(data.theme),
        revision: data.revision,
        version: data.version,
      }
    : null;
}
export async function live(tx: Tx, variants?: string[], products?: string[]) {
  return rows<Item>(
    tx,
    sql`select v.id variant,p.id product,v.sku,p.name,v.colour,coalesce(p.details->>'category','') category,
 coalesce(p.details->>'subcategory','') subcategory,coalesce(p.details->>'style','') style,
 coalesce(p.details->>'tags','') tags,coalesce(v.polish,'') polish,coalesce(v.size,'') size,
 coalesce(p.details->>'style','') description,v.photo,coalesce(l.trade,false) trade,coalesce(l.retail,w.auto) retail,
 coalesce((v.pricing->>'rate')::int,v.rate_paise::int) rate,
 coalesce((b.config->'prices'->>v.id::text)::bigint,(v.pricing->>'wholesale')::bigint)::float8 wholesale,
 (v.pricing->>'mrp')::int mrp,coalesce((select sum(pieces) from stock where variant_id=v.id),0)::float8 available
 from variant v join product p on v.product_id=p.id left join website_listing l on l.product_id=p.id
 cross join (select coalesce((theme->>'autoList')::boolean,false) auto from website) w
 left join billing_settings b on b.org_id=v.org_id where p.visible and (coalesce(l.retail,w.auto) or coalesce(l.trade,false))
 ${variants ? sql`and v.id=any(${sql.param(variants)}::uuid[])` : sql``} ${products ? sql`and p.id=any(${sql.param(products)}::uuid[])` : sql``} order by p.created_at desc,v.sku`,
  );
}
const resident = new Map<
  string,
  { revision: string; items: Item[]; expires: number }
>();
export async function catalogue(tx: Tx, org: string) {
  const cached = resident.get(org);
  const version = await first<{ revision: string }>(
    tx,
    sql`select revision from website`,
  );
  if (!version) return fail('NOT_FOUND', 404);
  if (
    cached &&
    cached.revision === version.revision &&
    cached.expires > Date.now()
  )
    return cached.items;
  const fresh = await loadCatalogue(tx, org);
  if (resident.size >= 32) resident.delete(resident.keys().next().value ?? '');
  resident.set(org, { revision: version.revision, ...fresh });
  return fresh.items;
}
async function loadCatalogue(tx: Tx, org: string) {
  // Serialize cold loads across instances. A design edit invalidates the generation in its own transaction.
  const lookup = () =>
    first<{ items: Item[]; expires: number }>(
      tx,
      sql`select items,(extract(epoch from c.updated_at)*1000+600000)::float8 expires from website_cache c join website w using(org_id) where c.generation=w.revision and c.updated_at>now()-interval '10 minutes'`,
    );
  const hit = await lookup();
  if (hit) return hit;
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${org}::uuid::text,4))`,
  );
  const warmed = await lookup();
  if (warmed) return warmed;
  const revision = await first<{ revision: string }>(
    tx,
    sql`select revision from website for share`,
  );
  if (!revision) return fail('NOT_FOUND', 404);
  const items = await live(tx);
  await tx.execute(sql`insert into website_cache(id,org_id,generation,items)values(${v7()},${org},${revision.revision},${JSON.stringify(items)}::jsonb)
 on conflict(org_id) do update set generation=excluded.generation,items=excluded.items,updated_at=now()`);
  return { items, expires: Date.now() + 600000 };
}
export async function logoUrl(tx: Tx, org: string, productId: string) {
  const row = await first<{ photo: string }>(
    tx,
    sql`select v.photo from variant v join product p on p.id=v.product_id where p.id=${productId} and p.visible and v.photo is not null order by v.sku limit 1`,
  );
  return row ? thumbnail(org, row.photo) : undefined;
}
export function branding(s: SiteSettings) {
  return {
    name: s.name,
    accent: s.accent,
    retail: s.retail,
    trade: s.trade,
    shipping: s.shipping,
    minimum: s.minimum,
    ...(s.social ? { social: s.social } : {}),
  };
}
export function sortCards<
  T extends Pick<SiteCard, 'price' | 'offerPct' | 'savings'>,
>(
  cards: T[],
  sort?: 'featured' | 'new' | 'offers' | 'price_asc' | 'price_desc',
) {
  if (!sort || sort === 'featured' || sort === 'new') return cards;
  const copy = [...cards];
  if (sort === 'offers') {
    return copy.sort(
      (a, b) => b.offerPct - a.offerPct || b.savings - a.savings,
    );
  }
  if (sort === 'price_asc') return copy.sort((a, b) => a.price - b.price);
  return copy.sort((a, b) => b.price - a.price);
}
export function buildLineSheet(
  cards: Array<SiteCard & { photo: string | null }>,
) {
  const grouped = new Map<
    string,
    {
      lead: SiteCard & { photo: string | null };
      colours: Array<{
        variant: string;
        sku: string;
        colour: string;
        price: number;
      }>;
    }
  >();
  for (const card of cards) {
    let entry = grouped.get(card.product);
    if (!entry) {
      entry = { lead: card, colours: [] };
      grouped.set(card.product, entry);
    } else if (!entry.lead.photo && card.photo) {
      entry.lead = card;
    }
    entry.colours.push({
      variant: card.variant,
      sku: card.sku,
      colour: card.colour,
      price: card.price,
    });
  }
  return [...grouped.values()]
    .filter((entry) => !!entry.lead.photo)
    .map((entry) => ({
      ...entry.lead,
      colours: entry.colours,
      colors: entry.colours.map((c) => c.colour),
    }));
}
export type SiblingMap = Map<
  string,
  Array<{
    variant: string;
    sku: string;
    colour: string;
    price: number;
    photo: string | null;
    polish?: string;
    size?: string;
  }>
>;

export function groupProductVariants<
  T extends SiteCard & { photo: string | null },
>(cards: T[]): SiblingMap {
  const byProduct: SiblingMap = new Map();
  for (const card of cards) {
    const list = byProduct.get(card.product) ?? [];
    list.push({
      variant: card.variant,
      sku: card.sku,
      colour: card.colour,
      price: card.price,
      photo: card.photo,
      ...(card.polish ? { polish: card.polish } : {}),
      ...(card.size ? { size: card.size } : {}),
    });
    byProduct.set(card.product, list);
  }
  return byProduct;
}

export async function hydrateCards<
  T extends SiteCard & { photo: string | null; colors?: string[] },
>(org: string, page: T[], siblings?: SiblingMap): Promise<SiteCard[]> {
  return Promise.all(
    page.map(async ({ photo, colors, ...item }) => {
      const siblingList = siblings?.get(item.product);
      const colours = siblingList
        ? await Promise.all(
            siblingList.map(async (s) => ({
              variant: s.variant,
              sku: s.sku,
              colour: s.colour,
              price: s.price,
              image: s.photo ? await thumbnail(org, s.photo) : null,
              ...(s.polish ? { polish: s.polish } : {}),
              ...(s.size ? { size: s.size } : {}),
            })),
          )
        : item.colours;
      return {
        ...item,
        ...(colours ? { colours } : {}),
        colour: colors?.join(', ') || item.colour,
        image: photo ? await thumbnail(org, photo) : null,
      };
    }),
  );
}

export async function browse(
  tx: Tx,
  org: string,
  x: Extract<StorefrontCommand, { action: 'catalogue' | 'sheet' }>,
  selection?: string[],
) {
  const sheet = x.action === 'sheet',
    channel = sheet ? 'trade' : x.channel;
  const inventory = await catalogue(tx, org);
  const projected = inventory.flatMap((i) => {
    if (selection && !selection.includes(i.product)) return [];
    const card = project(i, channel);
    return card ? [{ ...card, photo: i.photo }] : [];
  });
  const categories = [
    ...new Set(
      projected
        .map((c) => c.category)
        .filter((c) => c && !/^uncategorized$/i.test(c)),
    ),
  ].sort();

  if (sheet) {
    const lineSheet = buildLineSheet(projected);
    const items = await hydrateCards(org, lineSheet);
    return {
      categories,
      facets: {
        subcategories: [] as string[],
        styles: [] as string[],
        colours: [] as string[],
        priceRange: { min: 0, max: 0 },
      },
      items,
      total: lineSheet.length,
    };
  }

  const siblings = groupProductVariants(projected);
  const activeCategory = x.category?.trim();
  const facetPool = activeCategory
    ? projected.filter(
        (c) => c.category.toLowerCase() === activeCategory.toLowerCase(),
      )
    : projected;
  const subcategories = [
    ...new Set(facetPool.map((c) => c.subcategory ?? '').filter(Boolean)),
  ].sort();
  const styles = [
    ...new Set(facetPool.map((c) => c.style ?? '').filter(Boolean)),
  ].sort();
  const colours = [
    ...new Set(facetPool.map((c) => c.colour.trim()).filter(Boolean)),
  ].sort();
  const prices = facetPool.map((c) => c.price);
  const priceRange = prices.length
    ? { min: Math.min(...prices), max: Math.max(...prices) }
    : { min: 0, max: 0 };

  const ranked = x.query.trim() ? rankSearch(projected, x.query) : projected;
  const wantSkus = x.skus?.length
    ? new Set(x.skus.map((s) => s.trim().toLowerCase()).filter(Boolean))
    : null;
  const filtered = ranked.filter(
    (c) =>
      (!x.variant || x.variant === c.variant) &&
      (!x.sku || x.sku.toLowerCase() === c.sku.toLowerCase()) &&
      (!wantSkus || wantSkus.has(c.sku.toLowerCase())) &&
      (!x.category || x.category.toLowerCase() === c.category.toLowerCase()) &&
      (!x.subcategory ||
        x.subcategory.toLowerCase() === (c.subcategory ?? '').toLowerCase()) &&
      (!x.style || x.style.toLowerCase() === (c.style ?? '').toLowerCase()) &&
      (!x.colour || x.colour.toLowerCase() === c.colour.toLowerCase()) &&
      (!x.offersOnly || c.hasOffer) &&
      (x.minPrice === undefined || c.price >= x.minPrice) &&
      (x.maxPrice === undefined || c.price <= x.maxPrice),
  );
  const results = !x.query.trim() ? sortCards(filtered, x.sort) : filtered;
  const page = results.slice(x.page * 24, x.page * 24 + 24);
  const items = await hydrateCards(org, page, siblings);
  return {
    categories,
    facets: { subcategories, styles, colours, priceRange },
    items,
    total: results.length,
  };
}
