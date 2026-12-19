// E14: shop-in-shop (SIS) secondary sales. The brand's stock sits at a counter
// inside a department store; the store sells it and reports what it sold. The
// brand enters that report: stock leaves the counter at FIFO cost and the
// brand bills the store for the sale value less the store's margin. The billed
// amount includes GST, which is worked back per line at the item's HSN rate.
// Pure: the API loads the items named in the report and the stock on hand at
// the counter, calls planSisSale, and posts only when there are no errors.

import { APPAREL_RATES, fromInclusive, type RateRule, splitTax } from './gst';
import { quantity } from './opening';
import { ErpError, mulDiv, UNIT } from './units';

export const SIS_MAX_ROWS = 1000;

export type SisRow = { sku?: string; qty?: string; value?: string };
export type SisItem = {
  id: string;
  sku: string;
  barcode: string | null;
  uom: string;
  hsn: string;
  /** Paise per unit. */
  mrp: number;
};
export type SisLine = {
  line: number;
  item: string;
  sku: string;
  hsn: string;
  /** Milli-units. */
  qty: number;
  /** What shoppers paid, GST included, paise. */
  saleValue: number;
  /** The store's share, paise. */
  margin: number;
  /** Sale value less margin, GST included, paise. */
  billed: number;
  taxable: number;
  taxBp: number;
  cgst: number;
  sgst: number;
  igst: number;
};
export type SisResult = {
  line: number;
  sku: string;
  status: 'ok' | 'error';
  errors: string[];
};

const HEADERS: Record<string, keyof SisRow> = {
  sku: 'sku',
  itemcode: 'sku',
  code: 'sku',
  barcode: 'sku',
  ean: 'sku',
  qty: 'qty',
  quantity: 'qty',
  soldqty: 'qty',
  qtysold: 'qty',
  pcs: 'qty',
  value: 'value',
  amount: 'value',
  salevalue: 'value',
  salesvalue: 'value',
  netsale: 'value',
  netsales: 'value',
  netamount: 'value',
  netvalue: 'value',
};

/** Rows keyed by field from a parsed table; the first line is the header. */
export function sisRows(table: string[][]): SisRow[] {
  const [head, ...body] = table;
  if (!head) throw new ErpError('EMPTY_FILE');
  const cols = head.map(
    (h) => HEADERS[h.toLowerCase().replace(/[^a-z0-9]/g, '')] ?? null,
  );
  for (const need of ['sku', 'qty', 'value'] as const) {
    const n = cols.filter((c) => c === need).length;
    if (!n) throw new ErpError('MISSING_COLUMN', { column: need });
    if (n > 1) throw new ErpError('DUPLICATE_COLUMN', { column: need });
  }
  if (body.length > SIS_MAX_ROWS)
    throw new ErpError('TOO_MANY_ROWS', { max: SIS_MAX_ROWS });
  return body.map((cells) => {
    const r: SisRow = {};
    cols.forEach((c, i) => {
      const v = (cells[i] ?? '').trim();
      if (c && v) r[c] = v;
    });
    return r;
  });
}

function paise(value: string): number {
  const v = value.replace(/^(₹|rs\.?|inr)\s*/i, '').replace(/,/g, '');
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(v)) throw new ErpError('INVALID_VALUE');
  const [whole, frac = ''] = v.split('.') as [string, string?];
  const out = Number(whole) * 100 + Number((frac + '00').slice(0, 2));
  if (!out) throw new ErpError('INVALID_VALUE');
  return out;
}

type Checked = {
  line: number;
  code: string;
  item?: SisItem;
  qty: number;
  saleValue: number;
  errors: string[];
};

// Row checks shared by shop-in-shop and franchise reports: a known SKU or
// barcode, each item once, a quantity, a sale value, not above MRP.
function checkRows(
  rows: readonly SisRow[],
  items: readonly SisItem[],
): Checked[] {
  if (rows.length > SIS_MAX_ROWS)
    throw new ErpError('TOO_MANY_ROWS', { max: SIS_MAX_ROWS });
  const bySku = new Map(items.map((i) => [i.sku, i]));
  const byBarcode = new Map(
    items.filter((i) => i.barcode).map((i) => [i.barcode as string, i]),
  );
  const seen = new Set<string>();
  return rows.map((r, index) => {
    const code = (r.sku ?? '').trim().toUpperCase();
    const errors: string[] = [];
    const item = bySku.get(code) ?? byBarcode.get(code);
    if (!code) errors.push('SKU_REQUIRED');
    else if (!item) errors.push('UNKNOWN_SKU');
    else if (seen.has(item.id)) errors.push('DUPLICATE_ROW');
    if (item) seen.add(item.id);
    let qty = 0,
      saleValue = 0;
    try {
      if (!r.qty) throw new ErpError('QTY_REQUIRED');
      qty = quantity(r.qty, item?.uom ?? 'MTR');
    } catch (e) {
      if (!(e instanceof ErpError)) throw e;
      errors.push(e.code);
    }
    try {
      if (!r.value) throw new ErpError('VALUE_REQUIRED');
      saleValue = paise(r.value);
    } catch (e) {
      if (!(e instanceof ErpError)) throw e;
      errors.push(e.code);
    }
    if (item && qty && saleValue && saleValue > mulDiv(item.mrp, qty, UNIT))
      errors.push('VALUE_ABOVE_MRP');
    return { line: index + 2, code, item, qty, saleValue, errors };
  });
}

const result = (c: Checked): SisResult => ({
  line: c.line,
  sku: c.item?.sku ?? c.code,
  status: c.errors.length ? 'error' : 'ok',
  errors: c.errors,
});

/**
 * Shop-in-shop: the row checks, plus enough stock at the counter (unless the
 * counter allows negative stock); then the store's margin, the amount billed
 * to the store and its GST per line.
 */
export function planSisSale(
  rows: readonly SisRow[],
  items: readonly SisItem[],
  onHand: ReadonlyMap<string, number>,
  terms: {
    marginBp: number;
    date: string;
    supplierState: string;
    placeOfSupply: string;
    allowNegative?: boolean;
  },
  rules: readonly RateRule[] = APPAREL_RATES,
) {
  if (
    !Number.isInteger(terms.marginBp) ||
    terms.marginBp < 0 ||
    terms.marginBp >= 10_000
  )
    throw new ErpError('INVALID_MARGIN');
  const lines: SisLine[] = [];
  const results = checkRows(rows, items).map((c) => {
    const { item, qty, saleValue, errors } = c;
    if (item && qty && !terms.allowNegative && qty > (onHand.get(item.id) ?? 0))
      errors.push('NOT_ENOUGH_STOCK');
    if (!errors.length && item) {
      const margin = mulDiv(saleValue, terms.marginBp, 10_000);
      const billed = saleValue - margin;
      try {
        // The band is chosen on the billed price per piece, GST included.
        const { rate } = fromInclusive(
          item.hsn,
          mulDiv(billed, UNIT, qty),
          terms.date,
          rules,
        );
        const taxable = mulDiv(billed, 10_000, 10_000 + rate);
        const tax = splitTax(
          taxable,
          rate,
          terms.supplierState,
          terms.placeOfSupply,
        );
        lines.push({
          line: c.line,
          item: item.id,
          sku: item.sku,
          hsn: item.hsn,
          qty,
          saleValue,
          margin,
          billed,
          taxable,
          taxBp: rate,
          cgst: tax.cgst,
          sgst: tax.sgst,
          igst: tax.igst,
        });
      } catch (e) {
        if (!(e instanceof ErpError)) throw e;
        errors.push(e.code);
      }
    }
    return result(c);
  });
  const sum = (k: keyof SisLine) =>
    lines.reduce((a, l) => a + (l[k] as number), 0);
  return {
    lines,
    results,
    summary: {
      rows: rows.length,
      ok: lines.length,
      errors: results.filter((r) => r.status === 'error').length,
      qty: sum('qty'),
      saleValue: sum('saleValue'),
      margin: sum('margin'),
      taxable: sum('taxable'),
      gst: sum('cgst') + sum('sgst') + sum('igst'),
    },
  };
}

export type FranchiseLine = {
  line: number;
  item: string;
  sku: string;
  qty: number;
  saleValue: number;
};

/**
 * Franchise (unmanaged) store: its stock is not in the brand's books, so the
 * report is kept for sell-through only. The row checks, no stock or GST.
 */
export function planFranchiseSale(
  rows: readonly SisRow[],
  items: readonly SisItem[],
) {
  const lines: FranchiseLine[] = [];
  const results = checkRows(rows, items).map((c) => {
    if (!c.errors.length && c.item)
      lines.push({
        line: c.line,
        item: c.item.id,
        sku: c.item.sku,
        qty: c.qty,
        saleValue: c.saleValue,
      });
    return result(c);
  });
  return {
    lines,
    results,
    summary: {
      rows: rows.length,
      ok: lines.length,
      errors: results.filter((r) => r.status === 'error').length,
      qty: lines.reduce((a, l) => a + l.qty, 0),
      saleValue: lines.reduce((a, l) => a + l.saleValue, 0),
    },
  };
}
