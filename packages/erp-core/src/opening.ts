// E13: opening stock import. One row per SKU (or barcode) with the quantity
// on hand at a store or warehouse and its cost per unit. Pure: the API loads
// the items named in the file and the ones already opened at the site, calls
// planOpeningStock, and posts only when the plan has no errors.

import { ErpError, mulDiv, UNIT } from './units';

export const OPENING_MAX_ROWS = 1000;

export type OpeningRow = { sku?: string; qty?: string; rate?: string };
export type OpeningItem = {
  id: string;
  sku: string;
  barcode: string | null;
  uom: string;
};
export type OpeningLine = {
  line: number;
  item: string;
  sku: string;
  /** Milli-units. */
  qty: number;
  /** Paise per unit. */
  rate: number;
  /** Paise. */
  value: number;
};
export type OpeningResult = {
  line: number;
  sku: string;
  status: 'ok' | 'error';
  errors: string[];
};

const HEADERS: Record<string, keyof OpeningRow> = {
  sku: 'sku',
  itemcode: 'sku',
  code: 'sku',
  barcode: 'sku',
  ean: 'sku',
  qty: 'qty',
  quantity: 'qty',
  stock: 'qty',
  closingstock: 'qty',
  balance: 'qty',
  rate: 'rate',
  cost: 'rate',
  costprice: 'rate',
  costrate: 'rate',
  purchaserate: 'rate',
  purchaseprice: 'rate',
};

/** Rows keyed by field from a parsed table; the first line is the header. */
export function openingRows(table: string[][]): OpeningRow[] {
  const [head, ...body] = table;
  if (!head) throw new ErpError('EMPTY_FILE');
  const cols = head.map(
    (h) => HEADERS[h.toLowerCase().replace(/[^a-z0-9]/g, '')] ?? null,
  );
  for (const need of ['sku', 'qty', 'rate'] as const) {
    const n = cols.filter((c) => c === need).length;
    if (!n) throw new ErpError('MISSING_COLUMN', { column: need });
    if (n > 1) throw new ErpError('DUPLICATE_COLUMN', { column: need });
  }
  if (body.length > OPENING_MAX_ROWS)
    throw new ErpError('TOO_MANY_ROWS', { max: OPENING_MAX_ROWS });
  return body.map((cells) => {
    const r: OpeningRow = {};
    cols.forEach((c, i) => {
      const v = (cells[i] ?? '').trim();
      if (c && v) r[c] = v;
    });
    return r;
  });
}

/** "12", "12.5", "1,200" to milli-units; whole units for PCS, PAIR and SET. */
export function quantity(value: string, uom: string): number {
  const v = value.replace(/,/g, '');
  if (!/^\d{1,9}(\.\d{1,3})?$/.test(v)) throw new ErpError('INVALID_QTY');
  const [whole, frac = ''] = v.split('.') as [string, string?];
  const milli = Number(whole) * UNIT + Number((frac + '000').slice(0, 3));
  if (!milli) throw new ErpError('INVALID_QTY');
  if (['PCS', 'PAIR', 'SET'].includes(uom) && milli % UNIT)
    throw new ErpError('WHOLE_UNITS_ONLY');
  return milli;
}

function paise(value: string): number {
  const v = value.replace(/^(₹|rs\.?|inr)\s*/i, '').replace(/,/g, '');
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(v)) throw new ErpError('INVALID_RATE');
  const [whole, frac = ''] = v.split('.') as [string, string?];
  return Number(whole) * 100 + Number((frac + '00').slice(0, 2));
}

/**
 * Checks every row: the SKU or barcode exists, quantity and cost are valid,
 * no item appears twice in the file, and no item was already opened at the
 * site (opening stock is entered once per item and site).
 */
export function planOpeningStock(
  rows: readonly OpeningRow[],
  items: readonly OpeningItem[],
  alreadyOpened: ReadonlySet<string>,
) {
  if (rows.length > OPENING_MAX_ROWS)
    throw new ErpError('TOO_MANY_ROWS', { max: OPENING_MAX_ROWS });
  const bySku = new Map(items.map((i) => [i.sku, i]));
  const byBarcode = new Map(
    items.filter((i) => i.barcode).map((i) => [i.barcode as string, i]),
  );
  const seen = new Set<string>();
  const lines: OpeningLine[] = [];
  const results: OpeningResult[] = rows.map((r, index) => {
    const line = index + 2;
    const code = (r.sku ?? '').trim().toUpperCase();
    const errors: string[] = [];
    const item = bySku.get(code) ?? byBarcode.get(code);
    if (!code) errors.push('SKU_REQUIRED');
    else if (!item) errors.push('UNKNOWN_SKU');
    else if (seen.has(item.id)) errors.push('DUPLICATE_ROW');
    else if (alreadyOpened.has(item.id)) errors.push('ALREADY_OPENED');
    if (item) seen.add(item.id);
    let qty = 0,
      rate = 0;
    try {
      if (!r.qty) throw new ErpError('QTY_REQUIRED');
      qty = quantity(r.qty, item?.uom ?? 'MTR');
    } catch (e) {
      if (!(e instanceof ErpError)) throw e;
      errors.push(e.code);
    }
    try {
      if (!r.rate) throw new ErpError('RATE_REQUIRED');
      rate = paise(r.rate);
    } catch (e) {
      if (!(e instanceof ErpError)) throw e;
      errors.push(e.code);
    }
    if (!errors.length && item)
      lines.push({
        line,
        item: item.id,
        sku: item.sku,
        qty,
        rate,
        value: mulDiv(qty, rate, UNIT),
      });
    return {
      line,
      sku: item?.sku ?? code,
      status: errors.length ? 'error' : 'ok',
      errors,
    };
  });
  return {
    lines,
    results,
    summary: {
      rows: rows.length,
      ok: lines.length,
      errors: results.filter((r) => r.status === 'error').length,
      qty: lines.reduce((a, l) => a + l.qty, 0),
      value: lines.reduce((a, l) => a + l.value, 0),
    },
  };
}
