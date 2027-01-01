import { expect, it } from 'vitest';

import { draftPayload, labelCommand } from '../src/commands';
import { applyDefaults, bulkPacks, review } from '../src/review';
const line = {
  name: 'Ring',
  article: '',
  colour: '',
  sr: '7',
  unit: 'packet' as const,
  quantity: 13,
  pack: 12,
  cost: 41400,
};
it('keeps serials, prices and packet quantities separate', () => {
  expect(review(line, 0)).toMatchObject({
    pieces: 156,
    goods: 538200,
    unitCost: 3450,
    stickers: 13,
  });
  for (const stickers of [0, 1, 27])
    expect(review({ ...line, stickers }, 0)).toMatchObject({
      pieces: 156,
      stickers,
    });
  expect(review({ ...line, unit: 'piece' }, 0)).toMatchObject({
    pieces: 13,
    stickers: 2,
  });
});
it('guards ambiguous conversions', () =>
  expect(() => review({ ...line, pack: undefined }, 0)).toThrow());
it('applies a whole column atomically and keeps edits on recovery', () => {
  const rows = Array.from({ length: 26 }, () => ({ ...line }));
  expect(() => bulkPacks(rows, '6 '.repeat(25) + '0')).toThrow();
  expect(rows[0]?.pack).toBe(12);
  expect(bulkPacks(rows, '6 '.repeat(26)).every((x) => x.pack === 6)).toBe(
    true,
  );
  expect(applyDefaults(rows, { ring: 6 })[0]?.pack).toBe(12);
});
it('rejects an unstructured draft or arbitrary remote photo', () => {
  for (const payload of [
    { lines: 'broken' },
    { lines: [], photo: 'https://example.invalid/sample' },
  ])
    expect(
      labelCommand.safeParse({ action: 'draft', payload, version: 0 }).success,
    ).toBe(false);
});
it('keeps expected row count in incomplete drafts and bounds it to the bill limit', () => {
  const data = {
    supplier: '',
    bill: '',
    date: '',
    rack: '',
    tax: '',
    freight: '',
    total: '',
    expected: 2,
    lines: [
      {
        ...line,
        quantity: '13',
        pack: '12',
        cost: '414',
        rate: '',
        amount: '',
        stickers: '0',
      },
    ],
  };
  expect(draftPayload.safeParse(data).success).toBe(true);
  for (const expected of [-1, 251, 1.5])
    expect(draftPayload.safeParse({ ...data, expected }).success).toBe(false);
});

it('groups saved full and last packet stickers for a single line reprint', async () => {
  const { purchasePrintRows } = await import('../src/purchase-labels');
  const { blankProduct } = await import('../src/products');
  const a = {
    p: { ...blankProduct(), id: 'a' },
    line: '02',
    qtyOnLabel: 6,
    copies: 7,
  };
  const odd = { ...a, qtyOnLabel: 5, copies: 1 };
  const b = { ...a, p: { ...a.p, id: 'b' } };
  expect(purchasePrintRows([a, odd, b])).toEqual([
    { first: 0, copies: 8, runs: [a, odd] },
    { first: 2, copies: 7, runs: [b] },
  ]);
  expect(purchasePrintRows([{ ...a, tag: 'CARTON|1' }])).toEqual([]);
});
