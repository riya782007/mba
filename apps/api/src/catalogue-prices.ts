import { catalogueActions } from '@mba/authz';
import type { CatalogueCommand } from '@mba/contracts';
import { type PriceOverrides, priceProduct, resolvePrices } from '@mba/pricing';
import { sql } from 'drizzle-orm';

import { fail } from './billing-book';
import { type CatalogueSession, conflict, digest } from './catalogue';

type Pricing = {
  base?: number;
  overrides: PriceOverrides;
  rate: number;
  wholesale?: number;
  mrp?: number;
};
type Row = {
  id: string;
  sku: string;
  version: number;
  pricing: Pricing | null;
  rate: number;
  cost: number;
  design: PriceOverrides;
  fixed: number | null;
};
export async function prices(
  s: CatalogueSession,
  x: Extract<CatalogueCommand, { action: 'price' | 'preview' | 'settings' }>,
) {
  s.need(x.action === 'price' ? 'price' : 'settings');
  const config = x.action === 'price' ? s.config : x.config;
  if (!priceProduct(15000, config.formula).valid) return fail('INVALID_PRICE');
  for (const grants of Object.values(config.grants)) {
    if (
      grants?.some(
        (g) =>
          !catalogueActions.some((a) => a === g) ||
          ['settings', 'cancel', 'openReturn'].includes(g),
      )
    )
      return fail('INVALID_GRANT');
  }
  const rows =
    await s.rows<Row>(sql`select v.id,v.sku,v.version,v.pricing,v.rate_paise::float8 rate,v.cost_paise::float8 cost,p.overrides design,(b.config->'prices'->>v.id::text)::float8 fixed
 from variant v join product p on p.id=v.product_id left join billing_settings b on b.org_id=v.org_id
 where ${x.action !== 'price' ? sql`v.pricing->>'base' is not null` : x.design ? sql`p.id=(select product_id from variant where id=${x.variant})` : sql`v.id=${x.variant}`} order by v.id`);
  if (
    x.action === 'price' &&
    !rows.some((r) => r.id === x.variant && r.version === x.version)
  )
    return conflict();
  const changes = [],
    errors: string[] = [];
  for (const row of rows) {
    const current = row.pricing;
    const edited = x.action === 'price' && row.id === x.variant ? x : null;
    const base = edited ? edited.base : current?.base;
    const overrides = edited?.overrides ??
      current?.overrides ?? { retail: row.rate };
    const design = x.action === 'price' ? (x.design ?? row.design) : row.design;
    const calculated = base
      ? resolvePrices(base, config.formula, overrides, design)
      : null;
    const rate =
      calculated?.retailPrice ?? overrides.retail ?? design.retail ?? 0;
    const inherited =
      calculated?.wholesaleRate ??
      overrides.wholesale ??
      design.wholesale ??
      undefined;
    const wholesale = row.fixed ?? inherited;
    const mrp = calculated?.mrp ?? overrides.mrp ?? design.mrp ?? undefined;
    if (
      !rate ||
      [rate, wholesale, mrp].some(
        (n) =>
          n !== undefined &&
          (!Number.isSafeInteger(n) || n < 1 || n > 999999999),
      ) ||
      (wholesale !== undefined && wholesale >= rate) ||
      (mrp !== undefined && rate > mrp) ||
      (edited?.overrides.wholesale &&
        row.fixed &&
        edited.overrides.wholesale !== row.fixed) ||
      (Math.min(wholesale ?? rate, rate) < row.cost &&
        !(
          x.action === 'price' &&
          x.approveBelowCost &&
          s.actions.includes('settings')
        ))
    ) {
      errors.push(row.sku);
      continue;
    }
    const pricing = { base, rate, wholesale: inherited, mrp, overrides };
    if (
      x.action === 'price' ||
      rate !== current?.rate ||
      mrp !== current?.mrp ||
      inherited !== current?.wholesale
    )
      changes.push({
        id: row.id,
        version: row.version,
        sku: row.sku,
        before: current?.rate ?? row.rate,
        priorWholesale: row.fixed ?? current?.wholesale,
        priorMrp: current?.mrp,
        afterWholesale: wholesale,
        pricing,
      });
  }
  if (x.action === 'price') {
    if (errors.length) return fail('INVALID_PRICE');
    return s.record({ prices: changes });
  }
  const token = digest([s.org, s.version, config, changes, errors]);
  if (x.action === 'preview')
    return {
      token,
      errors: errors.slice(0, 10),
      count: changes.length,
      examples: changes.slice(0, 5),
    };
  if (token !== x.token || x.version !== s.version) return conflict();
  if (errors.length) return fail('INVALID_PRICE');
  return s.record({ prices: changes });
}
