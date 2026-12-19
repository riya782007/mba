// E16: stock count (physical stock audit). One row per SKU (or barcode) with
// the quantity counted at a store or warehouse. Pure: the API loads the items
// named in the file, the book stock at the site and each item's last receipt
// cost, calls planStockCount, and posts only when the plan has no errors.
//
// A full count also treats every item with stock in the books but missing from
// the file as counted at zero; a partial count (one rack, one brand) touches
// only the items listed. Shortages leave at FIFO cost (the API replaces the
// estimate here with the cost actually issued); excess comes in at the
// average cost of the site's stock, else the item's last receipt cost, else
// the cost given in the file.

import { quantity } from './opening';
import { ErpError, mulDiv, UNIT } from './units';

export const COUNT_MAX_ROWS = 2000;

export type CountRow = { sku?: string; qty?: string; rate?: string };
export type CountItem = {
  id: string;
  sku: string;
  barcode: string | null;
  uom: string;
};
/** Book stock at the site: milli-units (negative when sold short) and paise. */
export type BookStock = { qty: number; value: number };
export type CountLine = {
  /** File line, or null for an item in the books that the file left out. */
  line: number | null;
  item: string;
  sku: string;
  book: number;
  counted: number;
  /** counted − book, milli-units. */
  diff: number;
  /** Paise: negative for a shortage, positive for an excess. */
  value: number;
  /** Paise per unit used for an excess. */
  rate: number;
};
export type CountResult = {
  line: number;
  sku: string;
  status: 'ok' | 'error';
  errors: string[];
};

const HEADERS: Record<string, keyof CountRow> = {
  sku: 'sku',
  itemcode: 'sku',
  code: 'sku',
  barcode: 'sku',
  ean: 'sku',
  qty: 'qty',
  quantity: 'qty',
  count: 'qty',
  counted: 'qty',
  countedqty: 'qty',
  physical: 'qty',
  physicalqty: 'qty',
  physicalstock: 'qty',
  actual: 'qty',
  actualqty: 'qty',
  rate: 'rate',
  cost: 'rate',
  costprice: 'rate',
  costrate: 'rate',
};

/** Rows keyed by field from a parsed table; the first line is the header. */
export function countRows(table: string[][]): CountRow[] {
  const [head, ...body] = table;
  if (!head) throw new ErpError('EMPTY_FILE');
  const cols = head.map(
    (h) => HEADERS[h.toLowerCase().replace(/[^a-z0-9]/g, '')] ?? null,
  );
  for (const need of ['sku', 'qty', 'rate'] as const) {
    const n = cols.filter((c) => c === need).length;
    if (!n && need !== 'rate')
      throw new ErpError('MISSING_COLUMN', { column: need });
    if (n > 1) throw new ErpError('DUPLICATE_COLUMN', { column: need });
  }
  if (body.length > COUNT_MAX_ROWS)
    throw new ErpError('TOO_MANY_ROWS', { max: COUNT_MAX_ROWS });
  return body
    .filter((cells) => cells.some((c) => c.trim()))
    .map((cells) => {
      const r: CountRow = {};
      cols.forEach((c, i) => {
        const v = (cells[i] ?? '').trim();
        if (c && v) r[c] = v;
      });
      return r;
    });
}

/** Counted quantity in milli-units: zero allowed, whole units for pieces. */
export function countedQty(value: string, uom: string): number {
  if (/^0+(\.0+)?$/.test(value.replace(/,/g, ''))) return 0;
  return quantity(value, uom);
}

function paise(value: string): number {
  const v = value.replace(/^(₹|rs\.?|inr)\s*/i, '').replace(/,/g, '');
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(v)) throw new ErpError('INVALID_RATE');
  const [whole, frac = ''] = v.split('.') as [string, string?];
  return Number(whole) * 100 + Number((frac + '00').slice(0, 2));
}

const shortValue = (book: BookStock, qty: number) =>
  book.qty <= 0
    ? 0
    : qty >= book.qty
      ? book.value
      : mulDiv(book.value, qty, book.qty);

/**
 * Checks every row (known SKU or barcode, valid count, each item once, a cost
 * for any excess) and works out the difference to the books per item.
 */
export function planStockCount(
  rows: readonly CountRow[],
  items: readonly CountItem[],
  book: ReadonlyMap<string, BookStock>,
  lastCost: ReadonlyMap<string, number>,
  opts: { full: boolean; skus?: ReadonlyMap<string, string> },
) {
  if (rows.length > COUNT_MAX_ROWS)
    throw new ErpError('TOO_MANY_ROWS', { max: COUNT_MAX_ROWS });
  const bySku = new Map(items.map((i) => [i.sku, i]));
  const byBarcode = new Map(
    items.filter((i) => i.barcode).map((i) => [i.barcode as string, i]),
  );
  const seen = new Set<string>();
  const lines: CountLine[] = [];
  const results: CountResult[] = rows.map((r, index) => {
    const line = index + 2;
    const code = (r.sku ?? '').trim().toUpperCase();
    const errors: string[] = [];
    const item = bySku.get(code) ?? byBarcode.get(code);
    if (!code) errors.push('SKU_REQUIRED');
    else if (!item) errors.push('UNKNOWN_SKU');
    else if (seen.has(item.id)) errors.push('DUPLICATE_ROW');
    if (item) seen.add(item.id);
    let counted = 0,
      given: number | null = null;
    try {
      if (!r.qty) throw new ErpError('QTY_REQUIRED');
      counted = countedQty(r.qty, item?.uom ?? 'MTR');
    } catch (e) {
      if (!(e instanceof ErpError)) throw e;
      errors.push(e.code);
    }
    try {
      if (r.rate) given = paise(r.rate);
    } catch (e) {
      if (!(e instanceof ErpError)) throw e;
      errors.push(e.code);
    }
    if (!errors.length && item) {
      const b = book.get(item.id) ?? { qty: 0, value: 0 };
      const diff = counted - b.qty;
      let rate = 0,
        value = 0;
      if (diff > 0) {
        const own =
          b.qty > 0 && b.value > 0 ? mulDiv(b.value, UNIT, b.qty) : null;
        const found = own ?? lastCost.get(item.id) ?? given;
        if (found === null || found === undefined) errors.push('NO_COST');
        else {
          rate = found;
          value = mulDiv(diff, rate, UNIT);
        }
      } else if (diff < 0) value = -shortValue(b, -diff);
      if (!errors.length)
        lines.push({
          line,
          item: item.id,
          sku: item.sku,
          book: b.qty,
          counted,
          diff,
          value,
          rate,
        });
    }
    return {
      line,
      sku: item?.sku ?? code,
      status: errors.length ? 'error' : 'ok',
      errors,
    };
  });
  // A full count: what the books hold but nobody counted is gone.
  let uncounted = 0;
  if (opts.full)
    for (const [id, b] of book) {
      if (seen.has(id) || b.qty <= 0) continue;
      uncounted++;
      lines.push({
        line: null,
        item: id,
        sku: opts.skus?.get(id) ?? id,
        book: b.qty,
        counted: 0,
        diff: -b.qty,
        value: -b.value,
        rate: 0,
      });
    }
  const short = lines.filter((l) => l.diff < 0);
  const excess = lines.filter((l) => l.diff > 0);
  return {
    lines,
    results,
    summary: {
      rows: rows.length,
      ok: results.filter((r) => r.status === 'ok').length,
      errors: results.filter((r) => r.status === 'error').length,
      uncounted,
      matched: lines.filter((l) => !l.diff).length,
      shortQty: short.reduce((a, l) => a - l.diff, 0),
      shortValue: short.reduce((a, l) => a - l.value, 0),
      excessQty: excess.reduce((a, l) => a + l.diff, 0),
      excessValue: excess.reduce((a, l) => a + l.value, 0),
    },
  };
}
