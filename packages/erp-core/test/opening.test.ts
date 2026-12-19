import { describe, expect, it } from 'vitest';

import {
  ErpError,
  OPENING_MAX_ROWS,
  openingRows,
  planOpeningStock,
  quantity,
} from '../src';

const items = [
  { id: 'a', sku: 'TEE-M-BLACK', barcode: '8901234500017', uom: 'PCS' },
  { id: 'b', sku: 'TEE-L-BLACK', barcode: null, uom: 'PCS' },
  { id: 'c', sku: 'FAB-COTTON-WHITE', barcode: null, uom: 'MTR' },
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

describe('opening stock', () => {
  it('reads common column names', () => {
    expect(
      openingRows([
        ['Item Code', 'Closing Stock', 'Cost Price', 'Notes'],
        ['tee-m-black', ' 12 ', '300', 'x'],
      ]),
    ).toEqual([{ sku: 'tee-m-black', qty: '12', rate: '300' }]);
    expect(code(() => openingRows([]))).toBe('EMPTY_FILE');
    expect(code(() => openingRows([['SKU', 'Qty']]))).toBe('MISSING_COLUMN');
    expect(code(() => openingRows([['SKU', 'Barcode', 'Qty', 'Rate']]))).toBe(
      'DUPLICATE_COLUMN',
    );
    const big = [
      ['SKU', 'Qty', 'Rate'],
      ...Array.from({ length: OPENING_MAX_ROWS + 1 }, () => ['A', '1', '1']),
    ];
    expect(code(() => openingRows(big))).toBe('TOO_MANY_ROWS');
  });

  it('reads quantities in milli-units, whole for pieces', () => {
    expect(quantity('1,200', 'PCS')).toBe(1_200_000);
    expect(quantity('12.5', 'MTR')).toBe(12_500);
    expect(code(() => quantity('12.5', 'PCS'))).toBe('WHOLE_UNITS_ONLY');
    expect(code(() => quantity('0', 'PCS'))).toBe('INVALID_QTY');
    expect(code(() => quantity('-1', 'PCS'))).toBe('INVALID_QTY');
  });

  it('plans lines at cost and lists every problem', () => {
    const plan = planOpeningStock(
      [
        { sku: 'tee-m-black', qty: '12', rate: '300' },
        { sku: 'FAB-COTTON-WHITE', qty: '25.5', rate: '₹180.50' },
        { sku: '8901234500017', qty: '1', rate: '300' },
        { sku: 'NOPE', qty: '1', rate: '1' },
        { sku: 'TEE-L-BLACK', qty: '2.5', rate: 'abc' },
        { qty: '1', rate: '1' },
        { sku: 'TEE-L-BLACK' },
      ],
      items,
      new Set(),
    );
    expect(plan.lines).toEqual([
      {
        line: 2,
        item: 'a',
        sku: 'TEE-M-BLACK',
        qty: 12_000,
        rate: 30_000,
        value: 360_000,
      },
      {
        line: 3,
        item: 'c',
        sku: 'FAB-COTTON-WHITE',
        qty: 25_500,
        rate: 18_050,
        value: 460_275,
      },
    ]);
    expect(plan.results.map((r) => [r.line, r.errors])).toEqual([
      [2, []],
      [3, []],
      [4, ['DUPLICATE_ROW']],
      [5, ['UNKNOWN_SKU']],
      [6, ['WHOLE_UNITS_ONLY', 'INVALID_RATE']],
      [7, ['SKU_REQUIRED']],
      [8, ['DUPLICATE_ROW', 'QTY_REQUIRED', 'RATE_REQUIRED']],
    ]);
    expect(plan.summary).toEqual({
      rows: 7,
      ok: 2,
      errors: 5,
      qty: 37_500,
      value: 820_275,
    });
  });

  it('opens an item only once per site', () => {
    const plan = planOpeningStock(
      [{ sku: 'TEE-M-BLACK', qty: '1', rate: '1' }],
      items,
      new Set(['a']),
    );
    expect(plan.results[0]?.errors).toEqual(['ALREADY_OPENED']);
    expect(
      code(() =>
        planOpeningStock(
          Array.from({ length: OPENING_MAX_ROWS + 1 }, () => ({})),
          items,
          new Set(),
        ),
      ),
    ).toBe('TOO_MANY_ROWS');
  });
});
