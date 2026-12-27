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
  size?: string;
  colour?: string;
  /** Days with evidence of availability for this exact item and site. */
  availableDays?: number;
  /** Milli-units sold (net of returns) in the window. */
  sold: number;
  /** Milli-units on hand (negative when sold short). */
  onHand: number;
  /** Milli-units on the way in from transfers not yet received. */
  inTransit: number;
  onOrder?: number;
  /** Paise at cost of the stock on hand. */
  value: number;
};
export type RestockOptions = {
  windowDays: number;
  adjustForStockouts?: boolean;
  /** Planner's scenario for the buying period, as a percentage of historical demand. */
  demandChange?: number;
  coverDays: number;
  leadDays?: number;
  site?: string;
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

function safe(value: number) {
  if (!Number.isSafeInteger(value)) throw new ErpError('OVERFLOW');
  return value;
}

export type StockForecast = Pick<
  RestockStock,
  'site' | 'sku' | 'uom' | 'item' | 'sold' | 'onHand' | 'inTransit'
> & {
  code: string;
  unit: string;
  size?: string;
  colour?: string;
  availableDays?: number;
  rateDays: number;
  calendarTarget: number;
  onOrder: number;
  perWeek: number;
  daysLeft: number;
  target: number;
  move: number;
  incoming: { code: string; qty: number }[];
  buy: number;
};

export function planRestock(
  sites: readonly RestockSite[],
  stock: readonly RestockStock[],
  opts: RestockOptions,
) {
  const { windowDays, coverDays, leadDays = 0 } = opts;
  const change = opts.demandChange ?? 0;
  if (
    !Number.isInteger(change) ||
    change < -50 ||
    change > 200 ||
    !Number.isInteger(windowDays) ||
    windowDays < 7 ||
    windowDays > 365 ||
    !Number.isInteger(coverDays) ||
    coverDays < 1 ||
    coverDays > 180 ||
    !Number.isInteger(leadDays) ||
    leadDays < 0 ||
    leadDays > 90
  )
    throw new ErpError('INVALID_RESTOCK_WINDOW');
  const siteOf = new Map(sites.map((s) => [s.id, s]));
  type Row = {
    r: RestockStock;
    s: RestockSite;
    target: number;
    rateDays: number;
    calendarTarget: number;
    have: number;
    daysLeft: number;
    spare: number;
    pending: number;
    step: number;
  };
  const buckets = new Map<string, Row[]>();
  const idle: IdleStock[] = [];
  const forecasts: StockForecast[] = [];
  const suggestions: Suggestion[] = [];
  const selected = (site: string) => !opts.site || opts.site === site;
  const days = (qty: number, sold: number, rateDays: number) =>
    sold <= 0
      ? 0
      : safe(
          Number((BigInt(Math.max(0, qty)) * BigInt(rateDays)) / BigInt(sold)),
        );
  for (const r of stock) {
    const s = siteOf.get(r.site);
    if (!s) continue;
    const { site, item, sku, sold, onHand, inTransit, onOrder = 0, value } = r;
    [sold, onHand, inTransit, onOrder, value].forEach(safe);
    if (s.sells && sold <= 0 && onHand > 0 && selected(site))
      idle.push({ site, code: s.code, item, sku, qty: onHand, value });
    const step = WHOLE.has(r.uom) ? UNIT : 1;
    // Divide once, rounding the exact requirement up to the sale unit.
    const observed = r.availableDays;
    if (
      observed !== undefined &&
      (!Number.isInteger(observed) || observed < 0 || observed > windowDays)
    )
      throw new ErpError('INVALID_AVAILABLE_DAYS');
    // A single clearance or launch day is too little evidence to extrapolate.
    const rateDays =
      opts.adjustForStockouts && observed !== undefined && observed >= 7
        ? observed
        : windowDays;
    const required = (d: number) => {
      if (!s.sells || sold <= 0) return 0;
      const divisor = BigInt(d * step) * 100n;
      return safe(
        Number(
          (BigInt(sold) * BigInt(coverDays + leadDays) * BigInt(100 + change) +
            divisor -
            1n) /
            divisor,
        ) * step,
      );
    };
    const target = required(rateDays);
    const have = safe(onHand + safe(inTransit + onOrder));
    const spare = Math.max(onHand - target, 0);
    // Only warehouses can offer pending receipts. First cover their shortages.
    const pending = s.sells ? 0 : Math.max(0, have - spare);
    const key = s.unit + ':' + item;
    const bucket = buckets.get(key) ?? [];
    bucket.push({
      r,
      s,
      target,
      have,
      daysLeft: days(onHand, sold, rateDays),
      rateDays,
      calendarTarget: rateDays === windowDays ? target : required(windowDays),
      spare,
      pending,
      step,
    });
    buckets.set(key, bucket);
  }
  // Compare exact net rates, even when stores have different exposure.
  function rateOrder(a: Row, b: Row) {
    const diff =
      BigInt(a.r.sold) * BigInt(b.rateDays) -
      BigInt(b.r.sold) * BigInt(a.rateDays);
    return diff < 0n ? -1 : diff > 0n ? 1 : 0;
  }
  const ordered = [...buckets.values()].sort(
    ([a], [b]) =>
      (a?.r.sku ?? '').localeCompare(b?.r.sku ?? '') ||
      (a?.s.unit ?? '').localeCompare(b?.s.unit ?? ''),
  );
  for (const list of ordered) {
    const needs = list
      .filter((n) => n.target > 0)
      .sort(
        (a, b) =>
          a.daysLeft - b.daysLeft ||
          rateOrder(b, a) ||
          a.s.code.localeCompare(b.s.code),
      );
    const sources = list
      .filter((n) => n.spare >= n.step)
      .sort(
        (a, b) =>
          Number(a.s.sells) - Number(b.s.sells) ||
          rateOrder(a, b) ||
          b.spare - a.spare ||
          a.s.code.localeCompare(b.s.code),
      );
    const pipeline = list
      .filter((n) => n.pending >= n.step)
      .sort(
        (a, b) => b.pending - a.pending || a.s.code.localeCompare(b.s.code),
      );
    let next = 0,
      waiting = 0;
    for (const n of needs) {
      const { r, s, step, have, target, daysLeft } = n;
      const { sku, item, uom, sold, site, onHand, onOrder = 0, inTransit } = r;
      const perWeek = mulDiv(sold, 7, n.rateDays);
      const base = {
        sku,
        item,
        to: site,
        toCode: s.code,
        coverDays: days(have, sold, n.rateDays),
        perWeek,
      };
      const visible = selected(site);
      let left = safe(
        Math.ceil(Math.max(0, safe(target - have)) / step) * step,
      );
      let move = 0;
      const incoming: StockForecast['incoming'] = [];
      // Allocate before filtering. A store with a shortfall cannot also be a source.
      while (left > 0 && next < sources.length) {
        const source = sources[next];
        if (!source) break;
        const qty = Math.min(left, Math.floor(source.spare / step) * step);
        source.spare -= qty;
        if (source.spare < step) next++;
        left -= qty;
        move += qty;
        if (visible)
          suggestions.push({
            ...base,
            from: source.s.id,
            fromCode: source.s.code,
            qty,
          });
      }
      while (left > 0 && waiting < pipeline.length) {
        const source = pipeline[waiting];
        if (!source) break;
        const qty = Math.min(left, Math.floor(source.pending / step) * step);
        source.pending -= qty;
        if (source.pending < step) waiting++;
        left -= qty;
        incoming.push({ code: source.s.code, qty });
      }
      if (!visible) continue;
      if (left > 0)
        suggestions.push({ ...base, from: null, fromCode: null, qty: left });
      forecasts.push({
        size: r.size,
        colour: r.colour,
        availableDays: r.availableDays,
        rateDays: n.rateDays,
        calendarTarget: n.calendarTarget,
        sku,
        item,
        uom,
        sold,
        site,
        code: s.code,
        unit: s.unit,
        onHand,
        onOrder,
        inTransit,
        daysLeft,
        perWeek,
        target,
        move,
        incoming,
        buy: left,
      });
    }
  }
  idle.sort(
    (a, b) =>
      b.value - a.value ||
      a.sku.localeCompare(b.sku) ||
      a.code.localeCompare(b.code),
  );
  forecasts.sort(
    (a, b) =>
      a.daysLeft - b.daysLeft ||
      a.sku.localeCompare(b.sku) ||
      a.code.localeCompare(b.code),
  );
  const transfers = suggestions.filter((s) => s.from);
  const buys = suggestions.filter((s) => !s.from);
  return {
    forecasts,
    suggestions,
    idle,
    summary: {
      transferLines: transfers.length,
      transferQty: transfers.reduce((a, s) => safe(a + s.qty), 0),
      buyLines: buys.length,
      buyQty: buys.reduce((a, s) => safe(a + s.qty), 0),
      idleLines: idle.length,
      idleValue: idle.reduce((a, s) => safe(a + s.value), 0),
    },
  };
}
