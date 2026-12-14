import { expect, it } from 'vitest';

import { quote, returnValue, scan } from '../src';
const item = { rate: 100000, pieces: 1, bps: 300, hsn: '7117' };
it('adds interstate GST once, or extracts the two local halves', () => {
  expect(quote([item], { tax: 'exclusive', interstate: true })).toMatchObject({
    grand: 103000,
    igst: 3000,
    cgst: 0,
    sgst: 0,
  });
  expect(
    quote([{ ...item, rate: 103000 }], { tax: 'inclusive' }),
  ).toMatchObject({
    grand: 103000,
    base: 100000,
    cgst: 1500,
    sgst: 1500,
    igst: 0,
  });
  expect(
    quote([{ ...item, rate: 314000 }], { tax: 'inclusive', courier: 30000 })
      .grand,
  ).toBe(344000);
  expect(
    quote([item], { tax: 'exclusive', trade: true, courier: 10300 }).grand,
  ).toBe(113300);
});
it('retains charges, honors line overrides and tracks the final rounding separately', () => {
  expect(
    quote([{ ...item, rate: 11501, pieces: 12, discount: 0 }], {
      tax: 'none',
      discount: 1000,
      packing: 50,
      tcs: 100,
    }),
  ).toMatchObject({ goods: 138012, grand: 138200, round: 38 });
  expect(() => quote([item], { tax: 'none', fixed: 100001 })).toThrow();
});
it.each(Array.from({ length: 30 }, (_, i) => i + 1))(
  'ties mixed rates, discounts and odd paise to the printed amount %i',
  (i) => {
    const r = quote(
      [
        { ...item, pieces: i, rate: 11501 },
        { ...item, hsn: '7118', bps: 500, rate: 1701 },
      ],
      {
        tax: i % 2 ? 'exclusive' : 'inclusive',
        discount: 310,
        fixed: 103,
        packing: 80,
        adjustment: -11,
        tcs: 21,
        interstate: i % 3 === 0,
      },
    );
    expect(r.base + r.igst + r.cgst + r.sgst + 21 + r.round).toBe(r.grand);
    expect(r.lines.reduce((s, l) => s + l.gross, 0) + 21 + r.round).toBe(
      r.grand,
    );
    expect(returnValue(10001, 3, 0, 1) + returnValue(10001, 3, 1, 2)).toBe(
      10001,
    );
  },
);
it('rejects over-returns and malformed scans', () => {
  expect(() => returnValue(100, 3, 1, 3)).toThrow();
  expect(scan('RJ2-ABCD12-12-11501')).toMatchObject({
    code: 'ABCD12',
    pieces: 12,
    rate: 11501,
  });
  expect(() => scan('RJ2-ABCD12-0-11501')).toThrow();
});
it('caps partial return credit when a negative bill adjustment was applied and parses tilde stickers', () => {
  const q = quote([{ ...item, rate: 5000, pieces: 2, bps: 0 }], {
    tax: 'none',
    adjustment: -5000,
  });
  expect(q.grand).toBe(5000);
  const line = q.lines[0];
  expect(line?.refundable).toBe(5000);
  expect(returnValue(line?.refundable ?? 0, 2, 0, 1)).toBe(2500);

  expect(scan('202~24~12~183~~K5208/K-LT~W/LP/B')).toMatchObject({
    code: '202',
    pieces: 12,
    rate: 2400,
  });
});
