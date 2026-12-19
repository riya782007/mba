// Restock suggestions (Ginesys calls the AI version a replenishment agent).
// Pure rules, no model: for every item a store sells, the stock it needs to
// cover the next N days at its recent rate of sale. A shortfall is filled
// first from warehouses of the same legal entity, then from stores of that
// entity holding more than they need (slowest sellers first), and whatever is
// left is a quantity to buy. Items a store holds but has not sold in the
// window are listed as idle stock, the first candidates to move or mark down.

import { ErpError, mulDiv, UNIT } from './units';

export type RestockSite = {
  id: string;
  code: string;
  unit: string;
  /** Stores sell; warehouses, DCs and head office only supply. */
  sells: boolean;
};
export type RestockStock = {
  site: string;
  item: string;
  sku: string;
  uom: string;
  /** Milli-units sold (net of returns) in the window. */
  sold: number;
  /** Milli-units on hand (negative when sold short). */
  onHand: number;
  /** Milli-units on the way in from transfers not yet received. */
  inTransit: number;
  /** Paise at cost of the stock on hand. */
  value: number;
};
export type RestockOptions = {
  windowDays: number;
  coverDays: number;
};
export type Suggestion = {
  item: string;
  sku: string;
  to: string;
  toCode: string;
  /** Source site for a transfer, or null to buy. */
  from: string | null;
  fromCode: string | null;
  qty: number;
  /** Days the store's stock (with what is on the way) lasts today. */
  coverDays: number | null;
  /** Milli-units sold per week at the store. */
  perWeek: number;
};
export type IdleStock = {
  site: string;
  code: string;
  item: string;
  sku: string;
  qty: number;
  value: number;
};

const WHOLE = new Set(['PCS', 'PAIR', 'SET']);
const ceilUnits = (milli: number, uom: string) =>
  WHOLE.has(uom) ? Math.ceil(milli / UNIT) * UNIT : Math.ceil(milli);

export function planRestock(
  sites: readonly RestockSite[],
  stock: readonly RestockStock[],
  opts: RestockOptions,
) {
  if (
    !Number.isInteger(opts.windowDays) ||
    opts.windowDays < 7 ||
    opts.windowDays > 365 ||
    !Number.isInteger(opts.coverDays) ||
    opts.coverDays < 1 ||
    opts.coverDays > 180
  )
    throw new ErpError('INVALID_RESTOCK_WINDOW');
  const siteOf = new Map(sites.map((s) => [s.id, s]));
  // Need (positive) or spare (negative) per site and item.
  type Row = RestockStock & { need: number; spare: number; target: number };
  const rows: Row[] = [];
  for (const r of stock) {
    const s = siteOf.get(r.site);
    if (!s) continue;
    const sold = Math.max(r.sold, 0);
    const target = s.sells
      ? ceilUnits(mulDiv(sold, opts.coverDays, opts.windowDays), r.uom)
      : 0;
    const have = r.onHand + r.inTransit;
    rows.push({
      ...r,
      target,
      need: s.sells && sold > 0 ? Math.max(target - have, 0) : 0,
      // A store keeps its own target; a warehouse can give all it holds.
      spare: Math.max(r.onHand - (s.sells ? target : 0), 0),
    });
  }
  const byItem = new Map<string, Row[]>();
  for (const r of rows) byItem.set(r.item, [...(byItem.get(r.item) ?? []), r]);

  const suggestions: Suggestion[] = [];
  const cover = (r: Row) =>
    r.sold > 0
      ? Math.floor(
          (Math.max(r.onHand + r.inTransit, 0) * opts.windowDays) / r.sold,
        )
      : null;
  // By SKU, so the list reads the same however the rows arrive.
  const ordered = [...byItem.values()].sort((a, b) =>
    (a[0]?.sku ?? '').localeCompare(b[0]?.sku ?? ''),
  );
  for (const list of ordered) {
    // Most urgent first: least cover, then the faster seller.
    const needs = list
      .filter((r) => r.need > 0)
      .sort(
        (a, b) =>
          (cover(a) ?? 0) - (cover(b) ?? 0) ||
          b.sold - a.sold ||
          a.site.localeCompare(b.site),
      );
    for (const n of needs) {
      const to = siteOf.get(n.site) as RestockSite;
      const sources = list
        .filter((r) => r.site !== n.site && r.spare > 0)
        .filter((r) => siteOf.get(r.site)?.unit === to.unit)
        .sort((a, b) => {
          const sa = siteOf.get(a.site)?.sells ? 1 : 0,
            sb = siteOf.get(b.site)?.sells ? 1 : 0;
          // Warehouses first, then the slowest-selling store, then most spare.
          return sa - sb || a.sold - b.sold || b.spare - a.spare;
        });
      let left = n.need;
      const base = {
        item: n.item,
        sku: n.sku,
        to: n.site,
        toCode: to.code,
        coverDays: cover(n),
        perWeek: mulDiv(n.sold, 7, opts.windowDays),
      };
      for (const src of sources) {
        if (!left) break;
        // Whole pieces only, never more than the source can spare.
        const give = WHOLE.has(n.uom)
          ? Math.min(
              Math.floor(src.spare / UNIT) * UNIT,
              Math.ceil(left / UNIT) * UNIT,
            )
          : Math.min(src.spare, left);
        if (give <= 0) continue;
        src.spare -= give;
        left = Math.max(left - give, 0);
        suggestions.push({
          ...base,
          from: src.site,
          fromCode: siteOf.get(src.site)?.code ?? null,
          qty: give,
        });
      }
      if (left > 0)
        suggestions.push({
          ...base,
          from: null,
          fromCode: null,
          qty: ceilUnits(left, n.uom),
        });
    }
  }
  const idle: IdleStock[] = rows
    .filter((r) => siteOf.get(r.site)?.sells && r.sold <= 0 && r.onHand > 0)
    .map((r) => ({
      site: r.site,
      code: siteOf.get(r.site)?.code ?? '',
      item: r.item,
      sku: r.sku,
      qty: r.onHand,
      value: r.value,
    }))
    .sort((a, b) => b.value - a.value || a.sku.localeCompare(b.sku));
  const transfers = suggestions.filter((s) => s.from);
  const buys = suggestions.filter((s) => !s.from);
  return {
    suggestions,
    idle,
    summary: {
      transferLines: transfers.length,
      transferQty: transfers.reduce((a, s) => a + s.qty, 0),
      buyLines: buys.length,
      buyQty: buys.reduce((a, s) => a + s.qty, 0),
      idleLines: idle.length,
      idleValue: idle.reduce((a, s) => a + s.value, 0),
    },
  };
}
