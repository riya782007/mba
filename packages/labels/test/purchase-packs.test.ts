import { expect, it } from 'vitest';

import { billCheck, review } from '../src/review';
const base = {
  sr: '1',
  name: 'Drops',
  article: 'D1',
  colour: '',
  quantity: 13,
  cost: 41400,
};
it.each(['packet', 'box', 'dozen'] as const)(
  'converts %s once and keeps the printed rate',
  (unit) => {
    const r = review({ ...base, unit, rate: 11500, pack: 12 }, 124);
    expect(r).toMatchObject({
      rate: 11500,
      pieces: 156,
      unitCost: 3450,
      stickers: 13,
      goods: 538200,
      calculated: false,
    });
  },
);
it('rejects contradictory dozens', () =>
  expect(() => review({ ...base, unit: 'dozen', pack: 6 }, 0)).toThrow());
it('does not multiply pieces again', () =>
  expect(
    review({ ...base, quantity: 156, unit: 'piece', pack: 12 }, 0).pieces,
  ).toBe(156));
it('does not add freight or tax into cost', () => {
  const r = billCheck(
    {
      supplier: 'S',
      date: '2026-12-10',
      rack: 'A',
      bill: 'B',
      lines: [{ ...base, unit: 'dozen' }],
      tax: 300,
      freight: 25,
      total: 538525,
    },
    124,
  );
  expect(r.payable).toBe(538525);
  expect(r.lines[0]?.unitCost).toBe(3450);
  expect(r.mismatch).toBe(false);
});
