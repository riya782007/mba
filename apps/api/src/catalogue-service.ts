import type { CatalogueCommand } from '@mba/contracts';
import { normalize } from '@mba/labels';
import {
  isValidPriceSet,
  type PriceOverrides,
  resolvePrices,
} from '@mba/pricing';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';
import { type CatalogueSession, conflict, digest } from './catalogue';
import { parseCount } from './catalogue-import';
import { media } from './catalogue-media';
import { prices } from './catalogue-prices';
import { step, supplier } from './catalogue-purchases';
import { ledger, view } from './catalogue-queries';

async function codes(s: CatalogueSession, values: string[], except?: string) {
  const keys = values.map(normalize);
  if (!keys.length) return;
  if (new Set(keys).size !== keys.length) return conflict('DUPLICATE');
  const args = sql.join(
    keys.map((k) => sql`${k}`),
    sql`,`,
  );
  if (
    (
      await s.rows(sql`select 1 from variant v where lower(v.sku) in (${args}) or
 (v.id is distinct from ${except ?? null}::uuid and exists(select from jsonb_array_elements_text(v.aliases) t where lower(t) in (${args})))
 union all select 1 from billing_settings b,jsonb_object_keys(b.config->'aliases') k where lower(k) in (${args}) limit 1`)
    ).length
  )
    return conflict('DUPLICATE');
}
type Position = {
  variant: string;
  rack: string;
  available: number;
  held: number;
  version: number;
};
/** Stock added to a rack below zero settles a sale made before stock entry: owner only. */
async function ownerSettles(
  s: CatalogueSession,
  variant: string,
  rack: string,
) {
  const short = await s.rows(
    sql`select 1 from stock where variant_id=${variant} and rack_id=${rack} and pieces<0`,
  );
  if (
    short.length &&
    !(
      await s.rows(
        sql`select 1 from org_member where user_id=${s.user} and role='owner'`,
      )
    ).length
  )
    fail('OWNER_SETTLES', 403);
}
async function counts(
  s: CatalogueSession,
  x: Extract<CatalogueCommand, { action: 'adjust' | 'import' }>,
) {
  if (x.action === 'import') s.need('import');
  if (['count', 'opening'].includes(x.mode)) s.need('count');
  const positions = sql`select v.id variant,r.id rack,coalesce(p.pieces,0)::float8 available,coalesce(p.held,0) held,coalesce(p.version,0) version from variant v cross join rack r left join catalogue_positions p on p.variant_id=v.id and p.rack_id=r.id`;
  if (x.action === 'adjust') {
    const item =
      (
        await s.rows<Position>(
          sql`${positions} where v.id=${x.variant} and r.id=${x.rack}`,
        )
      )[0] ?? conflict();
    if (x.version !== item.version || (x.mode === 'opening' && item.version))
      return conflict();
    const delta =
      x.mode === 'count' || x.mode === 'opening'
        ? x.pieces - item.available - item.held
        : x.mode === 'remove' || (x.mode === 'correction' && x.negative)
          ? -x.pieces
          : x.pieces;
    if (!delta && x.mode !== 'count') return fail('INVALID_QUANTITY');
    if (delta) s.need(delta < 0 ? 'remove' : 'add');
    if (delta > 0) await ownerSettles(s, x.variant, x.rack);
    return s.record({
      steps: [
        {
          ...step(x.variant, x.rack, delta),
          version: x.version,
          pieces: x.pieces,
        },
      ],
    });
  }
  let data;
  try {
    data = parseCount(x.data, x.format);
  } catch {
    return fail('INVALID_FILE');
  }
  const seen = new Set<string>();
  const rows = [];
  for (const line of data) {
    const key = normalize(line.sku);
    const matches = await s.rows<Position>(
      sql`${positions} where lower(r.code)=${normalize(line.rack)} and (lower(v.sku)=${key} or exists(select from jsonb_array_elements_text(v.aliases)t where lower(t)=${key})) limit 2`,
    );
    const item = matches[0] ?? conflict('UNKNOWN_CODE');
    const ref = item.variant + '/' + item.rack;
    if (
      matches.length !== 1 ||
      seen.has(ref) ||
      (x.mode === 'opening' && (item.version || !line.pieces))
    )
      return conflict('DUPLICATE');
    seen.add(ref);
    const delta = line.pieces - item.available - item.held;
    if (delta + item.available < 0) return conflict('STOCK_SHORT');
    if (delta) s.need(delta < 0 ? 'remove' : 'add');
    rows.push({ ...line, ...item, code: line.rack, delta });
  }
  const token = digest([s.org, s.user, x.mode, x.reason, rows]);
  if (!x.token) return { rows, token };
  if (x.token !== token) return conflict();
  return s.record({
    steps: rows.map((r) => ({ ...r, ...step(r.variant, r.rack, r.delta) })),
  });
}
export async function runCatalogue(s: CatalogueSession, x: CatalogueCommand) {
  switch (x.action) {
    case 'view':
      return view(s, x);
    case 'ledger':
      return ledger(s, x);
    case 'purchases':
    case 'purchase':
    case 'supplierReturn':
    case 'openReturn':
    case 'cancel':
      return supplier(s, x);
    case 'image':
    case 'print':
    case 'photo':
      return media(s, x);
    case 'settings':
    case 'preview':
    case 'price':
      return prices(s, x);
    case 'adjust':
    case 'import':
      return counts(s, x);
    case 'move': {
      s.need('move');
      // Settling a shortfall left by billing before stock entry is the owner's call
      // (owner, 31 Dec): only the owner moves stock into a rack that is below zero.
      await ownerSettles(s, x.toVariant, x.toRack);
      return s.record({
        steps: [
          step(x.variant, x.rack, -x.pieces),
          step(x.toVariant, x.toRack, x.pieces),
        ],
      });
    }
    case 'rack':
      s.need('edit');
      if (
        (
          await s.rows(
            sql`select 1 from rack where lower(code)=${normalize(x.code)}`,
          )
        ).length
      )
        return conflict('DUPLICATE');
      return s.record();
    case 'edit':
      s.need('edit');
      if (x.aliases) {
        if (x.targets.length !== 1) return fail('INVALID_TARGET');
        await codes(s, x.aliases, x.targets[0]?.id);
      }
      return s.record();
    case 'visibility':
      s.need('visibility');
      return s.record();
    case 'create': {
      s.need('edit', 'price');
      await codes(s, [x.sku, ...x.aliases]);
      if (Boolean(x.base) === Boolean(x.rate)) return fail('INVALID_PRICE');
      const design = x.product
        ? (
            await s.rows<{ overrides: PriceOverrides }>(
              sql`select overrides from product where id=${x.product}`,
            )
          )[0]?.overrides
        : undefined;
      const result = x.base
        ? resolvePrices(x.base, s.config.formula, design)
        : undefined;
      if (result && (!isValidPriceSet(result) || result.mrp > 999999999))
        return fail('INVALID_PRICE');
      return s.record({
        rate: result?.retailPrice ?? x.rate,
        pricing: result
          ? {
              base: x.base,
              overrides: {},
              rate: result.retailPrice,
              wholesale: result.wholesaleRate,
              mrp: result.mrp,
            }
          : undefined,
        productId: v7(),
        identity: 'explicit:' + normalize(x.article),
        supplierKey: normalize(x.supplier),
        sku: x.sku.toUpperCase(),
        colourKey: [x.colour, x.size, x.polish]
          .map(normalize)
          .filter(Boolean)
          .join(' / '),
      });
    }
  }
}
