import { expect, it } from 'vitest';

import {
  checkRow,
  empty,
  nameMatches,
  sampleDemoBill,
  summary,
} from '../components/labels/model';
const row = {
  ...empty,
  name: 'Silver Drops',
  quantity: '23',
  unit: 'piece',
  cost: '252',
  amount: '5796',
};
it('offers exact missing readings without silently posting them', () => {
  const partial = { ...row, quantity: '' };
  const check = checkRow(partial, 30);
  expect(check.bad.has('quantity')).toBe(true);
  expect(check.hints.quantity).toBe('23');
  expect(checkRow({ ...partial, amount: '5797' }, 30).hints).toEqual({});
  expect(checkRow({ ...row, cost: '' }, 30).hints.cost).toBe('252.00');
  expect(checkRow({ ...row, cost: '2..50' }, 30).bad.has('cost')).toBe(true);
  expect(
    summary({ ...sampleDemoBill('A1'), lines: [partial] }, 30),
  ).toBeUndefined();
});
it('flags unconfirmed packs, prices and totals and preserves zero stickers', () => {
  expect(checkRow({ ...row, unit: 'box' }, null).bad).toEqual(
    new Set(['rate', 'pack']),
  );
  expect(checkRow({ ...row, amount: '5791' }, 30).bad.has('amount')).toBe(true);
  expect(checkRow({ ...row, stickers: '0' }, 30).result).toMatchObject({
    stickers: 0,
    pieces: 23,
    calculated: true,
  });
  expect(
    nameMatches(['Silver Drops', 'Silver Drops', 'Gold Ring'], 'sd'),
  ).toEqual(['Silver Drops']);
});
