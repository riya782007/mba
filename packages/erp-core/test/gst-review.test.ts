import { expect, it } from 'vitest';

import { read2B } from '../src/gst-import';
import { reconcile2B, review2B } from '../src/reconcile';
const b = {
  gstin: '27AAPFU0939F1ZV',
  number: 'TK/007',
  taxable: 10000,
  tax: 1800,
};
const p = { ...b, number: 'tk-7' };
it('preserves all normalized collisions on both sides without clearing any bill', () => {
  for (const [books, portal] of [
    [[b], [p, p]],
    [[b, p], [p]],
    [[b, b], []],
    [[], [p, p]],
  ] as const) {
    const rows = reconcile2B(books, portal);
    expect(rows.length).toBe(books.length + portal.length);
    expect(rows.every((r) => r.status === 'ambiguous')).toBe(true);
  }
});
it('reserves exact matches first and declines ambiguous fuzzy pairs', () => {
  const x = { ...b, number: 'X7' },
    y = { ...b, number: 'Y7' };
  expect(reconcile2B([x, b], [p]).map((r) => r.status)).toEqual([
    'match',
    'only_in_books',
  ]);
  expect(reconcile2B([x, b], [y]).map((r) => r.status)).toEqual([
    'ambiguous',
    'ambiguous',
    'ambiguous',
  ]);
  expect(reconcile2B([b], [x, y]).map((r) => r.status)).toEqual([
    'ambiguous',
    'ambiguous',
    'ambiguous',
  ]);
  expect(
    reconcile2B([{ ...b, number: 'ABC' }], [{ ...p, number: 'XYZ' }]).map(
      (r) => r.status,
    ),
  ).toEqual(['only_in_books', 'only_in_portal']);
  expect(
    reconcile2B([{ ...b, number: '///' }], [{ ...p, number: '---' }]).every(
      (r) => r.status === 'ambiguous',
    ),
  ).toBe(true);
});
it('keeps vendor tax exposure separate from portal-only values and negative rows', () => {
  const rows = reconcile2B(
    [b, { ...b, number: 'B-3', tax: -400 }, { ...b, number: 'Z' }],
    [
      { ...p, tax: 1000 },
      { ...p, number: 'Z' },
      { ...p, gstin: '29ABCDE1234F1Z5' },
    ],
  );
  const review = review2B(rows);
  expect(review.exceptions).toBe(3);
  expect(review.bookTax).toBe(1800);
  expect(review.vendors).toMatchObject([
    {
      gstin: b.gstin,
      bookCount: 2,
      portalCount: 1,
      bookTax: 1800,
      portalTax: 1000,
      bookReversals: 400,
    },
    { bookCount: 0, portalTax: 1800 },
  ]);
  expect(review2B(reconcile2B([b], [p])).vendors).toEqual([]);
});

const csv = 'gstin,invoice,taxable,tax,ims\n';
const gstin = '33AAPFU0939F1Z2';
const scope = { month: '2026-12', gstin };
const file = (inv: unknown[], rtnprd = '122026') =>
  JSON.stringify({
    data: { gstin, rtnprd, docdata: { b2b: [{ ctin: gstin, inv }] } },
  });
it('imports item and invoice amounts in paise and flags unavailable ITC even with a matching number', () => {
  const portal = read2B(
    file([
      {
        inum: 'A1',
        items: [
          { txval: 2.01, igst: 0.11 },
          { txval: 3, cgst: 0.15, sgst: 0.15 },
        ],
        itcavl: 'N',
      },
      { inum: 'A2', txval: 5.01, igst: 0.41 },
    ]),
    scope,
  );
  expect(portal[0]).toEqual({
    gstin,
    number: 'A1',
    taxable: 501,
    tax: 41,
    itcUnavailable: true,
  });
  expect(
    reconcile2B([{ gstin, number: 'A1', taxable: 501, tax: 41 }], portal)[0]
      ?.status,
  ).toBe('credit_review');
});
it('respects an explicit IMS decision without equating it with ITC eligibility', () => {
  const book = { gstin, number: 'A', taxable: 110, tax: 3 };
  for (const ims of ['Pending', 'rejected', 'accepted', '']) {
    const portal = read2B(csv + gstin + ',A,1.10,0.03,' + ims);
    expect(reconcile2B([book], portal)[0]?.status).toBe(
      ['accepted', ''].includes(ims) ? 'match' : 'credit_review',
    );
  }
  expect(
    read2B('gstin,invoice,taxable,tax\n' + gstin + ',ABC,-1,-0.01')[0]?.tax,
  ).toBe(-1);
});
it('rejects conflicting scope, unrecognized exports and malformed rows as a whole', () => {
  expect(() => read2B(file([], '112026'), scope)).toThrow('WRONG_PERIOD');
  expect(() =>
    read2B(file([]), { month: scope.month, gstin: 'other' }),
  ).toThrow('WRONG_GSTIN');
  const line = gstin + ',A,2,1,';
  for (const bad of [
    'bad',
    csv,
    csv + line + 'bad',
    csv + line + '\n' + gstin + ',B,1,,pending',
    csv + line + '\n' + line + '1,23',
    csv + gstin + ',B,0.001,1,',
    '{}',
    file([{ inum: '1', items: [] }]),
    file([{ inum: '2', txval: 0 }]),
    file([{ txval: 2, igst: 1 }]),
    file([{ inum: '2', txval: 3, igst: 1, itcavl: '?' }]),
    csv + '33AAPFU0939F1ZW,X,1,2,',
  ])
    expect(() => read2B(bad)).toThrow();
});
