import { describe, expect, it } from 'vitest';

import {
  COUNT_MAX_ROWS,
  countedQty,
  countRows,
  ErpError,
  planStockCount,
} from '../src';

const items = [
  { id: 'a', sku: 'TEE-M-BLACK', barcode: '8901234500017', uom: 'PCS' },
  { id: 'b', sku: 'TEE-L-BLACK', barcode: null, uom: 'PCS' },
  { id: 'c', sku: 'FAB-COTTON-WHITE', barcode: null, uom: 'MTR' },
  { id: 'd', sku: 'CAP-FREE-RED', barcode: null, uom: 'PCS' },
];
const code = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    if (e instanceof ErpError) return e.code;
    throw e;
  }
  return 'NO_ERROR';
};
// 10 tees at ₹300 = ₹3,000; 4 L tees at ₹250; 20 m fabric at ₹180.
const book = new Map([
  ['a', { qty: 10_000, value: 300_000 }],
  ['b', { qty: 4_000, value: 100_000 }],
  ['c', { qty: 20_000, value: 360_000 }],
]);

describe('stock count', () => {
  it('reads common column names; the cost column is optional', () => {
    expect(
      countRows([
        ['Barcode', 'Physical Qty', 'Notes'],
        ['8901234500017', ' 9 ', 'x'],
        ['', '', ''],
      ]),
    ).toEqual([{ sku: '8901234500017', qty: '9' }]);
    expect(code(() => countRows([]))).toBe('EMPTY_FILE');
    expect(code(() => countRows([['SKU', 'Rate']]))).toBe('MISSING_COLUMN');
    expect(code(() => countRows([['SKU', 'Qty', 'Count']]))).toBe(
      'DUPLICATE_COLUMN',
    );
    const big = [
      ['SKU', 'Qty'],
      ...Array.from({ length: COUNT_MAX_ROWS + 1 }, () => ['A', '1']),
    ];
    expect(code(() => countRows(big))).toBe('TOO_MANY_ROWS');
  });

  it('accepts zero counts', () => {
    expect(countedQty('0', 'PCS')).toBe(0);
    expect(countedQty('0.000', 'MTR')).toBe(0);
    expect(countedQty('1,200', 'PCS')).toBe(1_200_000);
    expect(code(() => countedQty('1.5', 'PCS'))).toBe('WHOLE_UNITS_ONLY');
    expect(code(() => countedQty('-1', 'PCS'))).toBe('INVALID_QTY');
  });

  it('works out shortages at book cost and excess at average cost', () => {
    const plan = planStockCount(
      [
        { sku: '8901234500017', qty: '8' },
        { sku: 'tee-l-black', qty: '5' },
        { sku: 'FAB-COTTON-WHITE', qty: '20' },
      ],
      items,
      book,
      new Map(),
      { full: false },
    );
    expect(plan.summary).toEqual({
      rows: 3,
      ok: 3,
      errors: 0,
      uncounted: 0,
      matched: 1,
      shortQty: 2_000,
      shortValue: 60_000,
      excessQty: 1_000,
      excessValue: 25_000,
    });
    expect(plan.lines[0]).toEqual({
      line: 2,
      item: 'a',
      sku: 'TEE-M-BLACK',
      book: 10_000,
      counted: 8_000,
      diff: -2_000,
      value: -60_000,
      rate: 0,
    });
  });

  it('counts what the books hold but the file left out as gone in a full count', () => {
    const plan = planStockCount(
      [{ sku: 'TEE-M-BLACK', qty: '10' }],
      items,
      book,
      new Map(),
      { full: true, skus: new Map([['b', 'TEE-L-BLACK']]) },
    );
    expect(plan.summary.uncounted).toBe(2);
    expect(plan.summary.shortValue).toBe(460_000);
    expect(plan.lines.map((l) => [l.line, l.sku, l.diff])).toEqual([
      [2, 'TEE-M-BLACK', 0],
      [null, 'TEE-L-BLACK', -4_000],
      [null, 'c', -20_000],
    ]);
    // A partial count leaves the rest alone.
    expect(
      planStockCount(
        [{ sku: 'TEE-M-BLACK', qty: '10' }],
        items,
        book,
        new Map(),
        {
          full: false,
        },
      ).lines,
    ).toHaveLength(1);
  });

  it('costs an excess from the last receipt, then the file, else refuses it', () => {
    const plan = planStockCount(
      [
        { sku: 'CAP-FREE-RED', qty: '2' },
        { sku: 'CAP-FREE-RED', qty: '1' },
        { sku: 'NOPE', qty: '1' },
        { sku: '', qty: '1' },
        { sku: 'TEE-M-BLACK', qty: '' },
        { sku: 'TEE-L-BLACK', qty: '1.5' },
        { sku: 'FAB-COTTON-WHITE', qty: '21', rate: 'abc' },
      ],
      items,
      book,
      new Map(),
      { full: false },
    );
    expect(plan.results.map((r) => r.errors)).toEqual([
      ['NO_COST'],
      ['DUPLICATE_ROW'],
      ['UNKNOWN_SKU'],
      ['SKU_REQUIRED'],
      ['QTY_REQUIRED'],
      ['WHOLE_UNITS_ONLY'],
      ['INVALID_RATE'],
    ]);
    expect(plan.summary.errors).toBe(7);
    expect(
      planStockCount(
        [{ sku: 'CAP-FREE-RED', qty: '2' }],
        items,
        book,
        new Map([['d', 15_000]]),
        {
          full: false,
        },
      ).lines[0],
    ).toMatchObject({ diff: 2_000, rate: 15_000, value: 30_000 });
    expect(
      planStockCount(
        [{ sku: 'CAP-FREE-RED', qty: '2', rate: '₹120.50' }],
        items,
        book,
        new Map(),
        { full: false },
      ).lines[0],
    ).toMatchObject({ rate: 12_050, value: 24_100 });
  });

  it('covers stock sold short: the count brings it back to what is on the shelf', () => {
    const plan = planStockCount(
      [{ sku: 'CAP-FREE-RED', qty: '1' }],
      items,
      new Map([['d', { qty: -2_000, value: 0 }]]),
      new Map([['d', 15_000]]),
      { full: true },
    );
    expect(plan.lines).toEqual([
      expect.objectContaining({
        book: -2_000,
        counted: 1_000,
        diff: 3_000,
        value: 45_000,
      }),
    ]);
    expect(
      code(() =>
        planStockCount(
          Array(COUNT_MAX_ROWS + 1).fill({}),
          items,
          book,
          new Map(),
          { full: false },
        ),
      ),
    ).toBe('TOO_MANY_ROWS');
  });
});
