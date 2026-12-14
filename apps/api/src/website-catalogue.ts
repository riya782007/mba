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
export async function live(tx: Tx, variants?: string[]) {
  return rows<Item>(
    tx,
    sql`select v.id variant,p.id product,v.sku,p.name,v.colour,coalesce(p.details->>'category','') category,
 coalesce(p.details->>'style','') description,v.photo,l.trade,l.retail,
 coalesce((v.pricing->>'rate')::int,v.rate_paise::int) rate,
 coalesce((b.config->'prices'->>v.id::text)::bigint,(v.pricing->>'wholesale')::bigint)::float8 wholesale,
 (v.pricing->>'mrp')::int mrp,coalesce((select sum(pieces) from stock where variant_id=v.id),0)::float8 available
 from variant v join product p on v.product_id=p.id join website_listing l on l.product_id=p.id
 left join billing_settings b on b.org_id=v.org_id where p.visible and (l.retail or l.trade)
 ${variants ? sql`and v.id=any(${sql.param(variants)}::uuid[])` : sql``} order by p.created_at desc,v.sku`,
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
    return card ? [{ ...card, colors: [card.colour], photo: i.photo }] : [];
  });
  const cards = sheet ? buildLineSheet(projected) : projected;
  const categories = [
    ...new Set(
      cards
        .map((c) => c.category)
        .filter((c) => c && !/^uncategorized$/i.test(c)),
    ),
  ].sort();
  const ranked = !sheet && x.query.trim() ? rankSearch(cards, x.query) : cards;
  const filtered = sheet
    ? ranked
    : ranked.filter(
        (c) =>
          (!x.variant || x.variant === c.variant) &&
          (!x.sku || x.sku.toLowerCase() === c.sku.toLowerCase()) &&
          (!x.category ||
            x.category.toLowerCase() === x.category.toLowerCase()),
      );
  const results =
    !sheet && !x.query.trim() ? sortCards(filtered, x.sort) : filtered;
  const page = sheet ? results : results.slice(x.page * 24, x.page * 24 + 24);
  const items = await Promise.all(
    page.map(async ({ photo, colors, ...item }) => ({
      ...item,
      colour: colors.join(', ') || item.colour,
      image: photo ? await thumbnail(org, photo) : null,
    })),
  );
  return { categories, items, total: results.length };
}
