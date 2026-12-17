import { describe, expect, it } from 'vitest';

import { creditCheck, exclusiveLine, returnShare } from '../src';

const day = '2026-12-17';
describe('B2B sales', () => {
  it('taxes exclusive prices on the discounted value per piece', () => {
    // 10 shirts at ₹1,200 less 10% = ₹10,800 taxable, ₹1,080/piece → 5%.
    expect(
      exclusiveLine({
        hsn: '6205',
        rate: 120_000,
        qty: 10_000,
        discountBp: 1000,
        date: day,
        supplierState: '27',
        placeOfSupply: '27',
      }),
    ).toEqual({
      gross: 1_200_000,
      taxable: 1_080_000,
      taxBp: 500,
      cgst: 27_000,
      sgst: 27_000,
      igst: 0,
    });
    // Across states it is IGST; ₹3,000/piece is in the 18% band.
    expect(
      exclusiveLine({
        hsn: '6205',
        rate: 300_000,
        qty: 2_000,
        date: day,
        supplierState: '27',
        placeOfSupply: '29',
      }),
    ).toMatchObject({ taxable: 600_000, taxBp: 1800, igst: 108_000, cgst: 0 });
    // Services carry their own rate.
    expect(
      exclusiveLine({
        hsn: '998599',
        rate: 50_000,
        qty: 1000,
        taxBp: 1800,
        date: day,
        supplierState: '27',
        placeOfSupply: '27',
      }),
    ).toMatchObject({ cgst: 4_500, sgst: 4_500 });
  });

  it('holds orders over the credit limit', () => {
    expect(creditCheck(null, 900_000, 0, 500_000).hold).toBe(false);
    expect(creditCheck(1_000_000, 400_000, 200_000, 400_000).hold).toBe(false);
    expect(creditCheck(1_000_000, 400_000, 200_000, 400_001)).toMatchObject({
      hold: true,
      over: 1,
    });
    expect(creditCheck(0, 0, 0, 1).hold).toBe(true);
  });

  it('returns credit in proportion and nets a full return to zero', () => {
    const line = { qty: 3000, taxable: 100_000, igst: 5_000 };
    const first = returnShare(line, { qty: 0, taxable: 0, igst: 0 }, 1000, [
      'taxable',
      'igst',
    ] as const);
    expect(first).toEqual({ taxable: 33_333, igst: 1_667 });
    const rest = returnShare(line, { qty: 1000, ...first }, 2000, [
      'taxable',
      'igst',
    ] as const);
    expect(first.taxable + rest.taxable).toBe(100_000);
    expect(() =>
      returnShare(line, { qty: 3000, taxable: 0, igst: 0 }, 1, [
        'taxable',
        'igst',
      ] as const),
    ).toThrow('RETURN_EXCEEDS_SOLD');
  });
});
