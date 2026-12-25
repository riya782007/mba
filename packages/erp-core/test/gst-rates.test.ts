import { describe, expect, it } from 'vitest';

import {
  APPAREL_RATES,
  fromInclusive,
  invoiceView,
  NO_TAX_RULES,
  priceBill,
  rateFor,
  shopRates,
} from '../src';

const line = (hsn: string, price: number) => ({
  id: '1',
  article: 'A',
  hsn,
  mrp: price,
  price,
  qty: 1000,
});

describe("the shop's own GST rates", () => {
  it('bills goods outside clothing once the shop adds the HSN', () => {
    expect(() =>
      priceBill([line('7113', 103_000)], { date: '2026-12-01' }),
    ).toThrow('NO_GST_RATE');
    const rules = shopRates([{ hsn: '7113', from: '2026-04-01', rate: 300 }]);
    const bill = priceBill([line('711319', 103_000)], {
      date: '2026-12-01',
      rules,
    });
    expect(bill.lines[0]).toMatchObject({
      rate: 300,
      taxable: 100_000,
      cgst: 1500,
      sgst: 1500,
    });
    // Clothing keeps the built-in rates.
    expect(rateFor('6109', 50_000, '2026-12-01', rules)).toBe(500);
  });

  it('takes a later rate from its date and keeps older ones for older dates', () => {
    const rules = shopRates([
      { hsn: '4202', from: '2025-01-01', rate: 1800 },
      { hsn: '4202', from: '2026-10-01', rate: 1200 },
    ]);
    expect(rateFor('4202', 1000, '2026-09-30', rules)).toBe(1800);
    expect(rateFor('4202', 1000, '2026-10-01', rules)).toBe(1200);
    expect(() => rateFor('4202', 1000, '2024-12-31', rules)).toThrow(
      'NO_GST_RATE',
    );
  });

  it('lets a shop replace a built-in rate from a date, with two bands', () => {
    const rules = shopRates([
      {
        hsn: '61',
        from: '2026-11-01',
        rate: 500,
        upTo: 300_000,
        rateAbove: 1800,
      },
    ]);
    // Before the shop's date the built-in band (₹2,500) holds.
    expect(fromInclusive('6109', 280_000, '2026-10-31', rules).rate).toBe(1800);
    expect(fromInclusive('6109', 280_000, '2026-11-01', rules).rate).toBe(500);
    // Built-in rules for other HSNs are untouched.
    expect(rules.filter((r) => r.hsn === '62')).toEqual(
      APPAREL_RATES.filter((r) => r.hsn === '62'),
    );
  });

  it('refuses a bad HSN or rate', () => {
    expect(() =>
      shopRates([{ hsn: '7', from: '2026-01-01', rate: 300 }]),
    ).toThrow('INVALID_HSN');
    expect(() =>
      shopRates([{ hsn: '7113', from: '2026-01-01', rate: 4100 }]),
    ).toThrow('INVALID_RATE');
  });
});

describe('shops that may not collect GST', () => {
  it('bill with no tax and print a bill of supply', () => {
    const bill = priceBill([line('7113', 103_000)], {
      date: '2026-12-01',
      rules: NO_TAX_RULES,
    });
    expect(bill.lines[0]).toMatchObject({
      rate: 0,
      taxable: 103_000,
      cgst: 0,
      sgst: 0,
      igst: 0,
    });
    const view = (scheme: 'none' | 'composition' | 'regular') =>
      invoiceView({
        seller: {
          legalName: 'Asha Jewels',
          address: null,
          gstin: null,
          stateCode: '27',
          store: 'Asha Jewels',
          city: null,
          scheme,
        },
        no: 'AJ/26/1',
        date: '2026-12-01',
        customer: { phone: null, name: null },
        lines: [
          {
            name: 'Ring',
            hsn: '7113',
            qty: 1000,
            price: 103_000,
            discount: 0,
            taxable: 103_000,
            rate: 0,
            cgst: 0,
            sgst: 0,
            igst: 0,
          },
        ],
        roundOff: 0,
        payable: 103_000,
        tenders: [{ mode: 'cash', amount: 103_000 }],
      });
    expect(view('none')).toMatchObject({
      title: 'bill_of_supply',
      taxFree: true,
      declaration: null,
    });
    expect(view('composition')).toMatchObject({
      title: 'bill_of_supply',
      declaration:
        'Composition taxable person, not eligible to collect tax on supplies',
    });
    expect(view('regular')).toMatchObject({
      title: 'tax_invoice',
      taxFree: false,
    });
  });
});
