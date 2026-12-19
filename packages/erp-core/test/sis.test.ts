import { describe, expect, it } from 'vitest';

import {
  ErpError,
  planFranchiseSale,
  planSisSale,
  SIS_MAX_ROWS,
  sisRows,
} from '../src';

const items = [
  {
    id: 'a',
    sku: 'TEE-M-BLACK',
    barcode: '8901234500017',
    uom: 'PCS',
    hsn: '6109',
    mrp: 99_900,
  },
  {
    id: 'b',
    sku: 'JKT-L-NAVY',
    barcode: null,
    uom: 'PCS',
    hsn: '6201',
    mrp: 499_900,
  },
  {
    id: 'c',
    sku: 'FAB-COTTON-WHITE',
    barcode: null,
    uom: 'MTR',
    hsn: '5208',
    mrp: 30_000,
  },
];
const stock = new Map([
  ['a', 10_000],
  ['b', 1_000],
  ['c', 5_000],
]);
const terms = {
  marginBp: 2_500,
  date: '2026-12-10',
  supplierState: '27',
  placeOfSupply: '27',
};
const code = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    if (e instanceof ErpError) return e.code;
    throw e;
  }
  return 'NO_ERROR';
};

describe('shop-in-shop secondary sales', () => {
  it('reads common column names from a store report', () => {
    expect(
      sisRows([
        ['EAN', 'Sold Qty', 'Net Sales', 'Store'],
        ['8901234500017', '2', '1,798.00', 'Phoenix'],
        ['', '', '', ''],
      ]),
    ).toEqual([{ sku: '8901234500017', qty: '2', value: '1,798.00' }, {}]);
    expect(code(() => sisRows([]))).toBe('EMPTY_FILE');
    expect(code(() => sisRows([['sku', 'qty']]))).toBe('MISSING_COLUMN');
    expect(code(() => sisRows([['sku', 'qty', 'value', 'amount']]))).toBe(
      'DUPLICATE_COLUMN',
    );
    expect(
      code(() =>
        sisRows([
          ['sku', 'qty', 'value'],
          ...Array.from({ length: SIS_MAX_ROWS + 1 }, () => ['A', '1', '1']),
        ]),
      ),
    ).toBe('TOO_MANY_ROWS');
  });

  it('bills the store the sale value less its margin, GST worked back', () => {
    const plan = planSisSale(
      [
        { sku: '8901234500017', qty: '2', value: '1798' },
        { sku: 'jkt-l-navy', qty: '1', value: '4999' },
      ],
      items,
      stock,
      terms,
    );
    expect(plan.summary).toMatchObject({ rows: 2, ok: 2, errors: 0 });
    const [tee, jacket] = plan.lines;
    // ₹1,798 less 25% = ₹1,348.50; ₹674.25 a piece is in the 5% band.
    expect(tee).toMatchObject({
      item: 'a',
      qty: 2_000,
      saleValue: 179_800,
      margin: 44_950,
      billed: 134_850,
      taxBp: 500,
      igst: 0,
    });
    expect(tee?.cgst).toBe(tee?.sgst);
    expect(
      Math.abs(
        (tee?.taxable ?? 0) +
          (tee?.cgst ?? 0) +
          (tee?.sgst ?? 0) -
          (tee?.billed ?? 0),
      ),
    ).toBeLessThanOrEqual(1);
    // ₹4,999 less 25% = ₹3,749.25; above ₹2,500 before GST, so 18%.
    expect(jacket).toMatchObject({ billed: 374_925, taxBp: 1_800 });
    expect(plan.summary.saleValue).toBe(679_700);
    expect(plan.summary.margin).toBe(44_950 + 124_975);
  });

  it('charges IGST when the store is in another state', () => {
    const plan = planSisSale(
      [{ sku: 'TEE-M-BLACK', qty: '1', value: '999' }],
      items,
      stock,
      { ...terms, placeOfSupply: '29' },
    );
    expect(plan.lines[0]).toMatchObject({ cgst: 0, sgst: 0 });
    expect(plan.lines[0]?.igst).toBeGreaterThan(0);
  });

  it('lists every problem in the report', () => {
    const plan = planSisSale(
      [
        { qty: '1', value: '10' },
        { sku: 'NOPE', qty: '1', value: '10' },
        { sku: 'TEE-M-BLACK', qty: '1', value: '1000' },
        { sku: 'TEE-M-BLACK', qty: '1', value: '10' },
        { sku: 'JKT-L-NAVY', qty: '2', value: '9000' },
        { sku: 'FAB-COTTON-WHITE', value: '10' },
        { sku: 'FAB-COTTON-WHITE', qty: '1.5' },
        { sku: 'JKT-L-NAVY', qty: '0.5', value: 'abc' },
      ],
      items,
      stock,
      terms,
    );
    expect(plan.results.map((r) => r.errors)).toEqual([
      ['SKU_REQUIRED'],
      ['UNKNOWN_SKU'],
      ['VALUE_ABOVE_MRP'],
      ['DUPLICATE_ROW'],
      ['NOT_ENOUGH_STOCK'],
      ['QTY_REQUIRED'],
      ['DUPLICATE_ROW', 'VALUE_REQUIRED'],
      ['DUPLICATE_ROW', 'WHOLE_UNITS_ONLY', 'INVALID_VALUE'],
    ]);
    expect(plan.lines).toEqual([]);
    expect(plan.summary.errors).toBe(8);
  });

  it('allows a short counter when the store policy does', () => {
    const plan = planSisSale(
      [{ sku: 'JKT-L-NAVY', qty: '3', value: '12000' }],
      items,
      stock,
      { ...terms, allowNegative: true },
    );
    expect(plan.results[0]?.errors).toEqual([]);
  });

  it('refuses a margin outside 0 to 99.99%', () => {
    for (const marginBp of [-1, 10_000, 12.5])
      expect(
        code(() => planSisSale([], items, stock, { ...terms, marginBp })),
      ).toBe('INVALID_MARGIN');
    expect(
      code(() =>
        planSisSale(
          Array.from({ length: SIS_MAX_ROWS + 1 }, () => ({})),
          items,
          stock,
          terms,
        ),
      ),
    ).toBe('TOO_MANY_ROWS');
  });

  it('reports a missing GST rate on the row', () => {
    const plan = planSisSale(
      [{ sku: 'FAB-COTTON-WHITE', qty: '1', value: '250' }],
      items,
      stock,
      terms,
    );
    expect(plan.results[0]?.errors).toEqual(['NO_GST_RATE']);
  });

  it('keeps a franchise report for sell-through: row checks only', () => {
    const plan = planFranchiseSale(
      [
        { sku: 'TEE-M-BLACK', qty: '3', value: '2500' },
        { sku: 'FAB-COTTON-WHITE', qty: '2.5', value: '600' },
        { sku: 'JKT-L-NAVY', qty: '9', value: '1' },
        { sku: 'TEE-M-BLACK', qty: '1', value: '999' },
        { sku: 'JKT-L-NAVY', qty: '1', value: '6000' },
      ],
      items,
    );
    expect(plan.lines).toEqual([
      { line: 2, item: 'a', sku: 'TEE-M-BLACK', qty: 3000, saleValue: 250_000 },
      {
        line: 3,
        item: 'c',
        sku: 'FAB-COTTON-WHITE',
        qty: 2500,
        saleValue: 60_000,
      },
      { line: 4, item: 'b', sku: 'JKT-L-NAVY', qty: 9000, saleValue: 100 },
    ]);
    // No stock check and no GST rate needed; MRP and duplicates still count.
    expect(plan.results.map((r) => r.errors)).toEqual([
      [],
      [],
      [],
      ['DUPLICATE_ROW'],
      ['DUPLICATE_ROW', 'VALUE_ABOVE_MRP'],
    ]);
    expect(plan.summary).toEqual({
      rows: 5,
      ok: 3,
      errors: 2,
      qty: 14_500,
      saleValue: 310_100,
    });
  });
});
