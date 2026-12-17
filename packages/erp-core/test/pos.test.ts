import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { inclusiveTax, priceBill, roundBill, settleTenders } from '../src';

const day = '2026-12-17';
const line = (
  id: string,
  price: number,
  qty = 1000,
  article = 'A',
  mrp = price,
) => ({
  id,
  article,
  hsn: '6109',
  mrp,
  price,
  qty,
});

describe('POS bill pricing', () => {
  it('back-calculates GST per line from the inclusive price', () => {
    // ₹1,050 shirt at 5%: taxable 1000.00, CGST 25, SGST 25.
    expect(inclusiveTax('6109', 105_000, 1000, day)).toEqual({
      rate: 500,
      taxable: 100_000,
      cgst: 2_500,
      sgst: 2_500,
      igst: 0,
    });
    // ₹2,999 falls in the 18% band; odd paisa stays in taxable.
    const t = inclusiveTax('6109', 299_900, 1000, day);
    expect(t.rate).toBe(1800);
    expect(t.taxable + t.cgst + t.sgst).toBe(299_900);
    expect(t.cgst).toBe(t.sgst);
    // Band is chosen per piece: 2 × ₹1,500 stays at 5%.
    expect(inclusiveTax('6109', 300_000, 2000, day).rate).toBe(500);
  });

  it('applies promotions in priority, then manual discount, then rounds', () => {
    const bill = priceBill(
      [
        line('a', 100_000, 2000, 'TEE'),
        line('b', 250_000, 1000, 'JEANS'),
        line('c', 49_900, 1000, 'SOCK'),
      ],
      {
        date: day,
        promotions: [
          {
            id: 'TEE2',
            buyPool: new Set(['TEE']),
            basis: 'net',
            slabs: [{ min: 200_000, benefit: { kind: 'percent', bp: 2000 } }],
          },
          {
            id: 'FLAT',
            buyPool: new Set(['TEE', 'JEANS']),
            basis: 'net',
            slabs: [
              { min: 100_000, benefit: { kind: 'amount', paise: 10_000 } },
            ],
          },
        ],
        manualBp: 500,
        maxManualBp: 1000,
        roundTo: 'rupee',
      },
    );
    const [a, b, c] = bill.lines;
    expect(a?.promotion).toBe('TEE2');
    expect(a?.promoDiscount).toBe(40_000);
    expect(b?.promotion).toBe('FLAT'); // tee already promoted, out of FLAT's pool
    expect(b?.promoDiscount).toBe(10_000);
    expect(c?.promotion).toBeNull();
    expect(bill.manualDiscount).toBe(mulOpen(160_000 + 240_000 + 49_900));
    for (const l of bill.lines)
      expect(l.taxable + l.cgst + l.sgst + l.igst).toBe(l.net);
    expect(bill.payable % 100).toBe(0);
    expect(bill.payable - bill.net).toBe(bill.roundOff);
  });

  it('refuses manual discount above the store limit and price above MRP', () => {
    expect(() =>
      priceBill([line('a', 1000)], {
        date: day,
        manualBp: 1500,
        maxManualBp: 1000,
      }),
    ).toThrow('MANUAL_DISCOUNT_ABOVE_LIMIT');
    expect(() =>
      priceBill([line('a', 2000, 1000, 'A', 1000)], { date: day }),
    ).toThrow('PRICE_ABOVE_MRP');
  });

  it('keeps exchange-parity lines out of every discount', () => {
    const bill = priceBill(
      [{ ...line('a', 80_000), fixed: true }, line('b', 100_000)],
      { date: day, manualBp: 1000, maxManualBp: 1000 },
    );
    expect(bill.lines[0]?.net).toBe(80_000);
    expect(bill.lines[1]?.net).toBe(90_000);
  });

  it('rounds half away from zero and checks tenders', () => {
    expect(roundBill(10_050, 'rupee')).toBe(10_100);
    expect(roundBill(-10_050, 'rupee')).toBe(-10_100);
    expect(roundBill(10_049, 'rupee')).toBe(10_000);
    expect(
      settleTenders(
        10_000,
        [
          { mode: 'cash', amount: 6_000 },
          { mode: 'upi', amount: 4_000 },
        ],
        10_000,
      ),
    ).toEqual({ change: 4_000 });
    expect(() =>
      settleTenders(10_000, [{ mode: 'cash', amount: 9_000 }]),
    ).toThrow('TENDER_MISMATCH');
    expect(() =>
      settleTenders(10_000, [{ mode: 'cash', amount: 10_000 }], 5_000),
    ).toThrow('CASH_SHORT');
  });

  it('never loses a paisa, whatever the cart', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.tuple(
            fc.integer({ min: 100, max: 1_000_000 }),
            fc.integer({ min: 1, max: 9 }),
          ),
          { minLength: 1, maxLength: 8 },
        ),
        fc.integer({ min: 0, max: 3000 }),
        (cart, bp) => {
          const bill = priceBill(
            cart.map(([p, q], i) =>
              line('l' + i, p, q * 1000, i % 2 ? 'A' : 'B'),
            ),
            {
              date: day,
              manualBp: bp,
              maxManualBp: 3000,
              roundTo: 'rupee',
              promotions: [
                {
                  id: 'P',
                  buyPool: new Set(['A']),
                  basis: 'mrp',
                  slabs: [{ min: 0, benefit: { kind: 'percent', bp: 1000 } }],
                },
              ],
            },
          );
          expect(bill.gross - bill.promoDiscount - bill.manualDiscount).toBe(
            bill.net,
          );
          expect(bill.taxable + bill.cgst + bill.sgst + bill.igst).toBe(
            bill.net,
          );
          expect(bill.net + bill.roundOff).toBe(bill.payable);
          expect(Math.abs(bill.roundOff)).toBeLessThanOrEqual(50);
        },
      ),
    );
  });
});

function mulOpen(v: number) {
  return Math.round((v * 500) / 10_000);
}
