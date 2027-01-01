import { describe, expect, it } from 'vitest';

import {
  allocation,
  decodeCost,
  encodeCost,
  encodeLabelCost,
  price,
} from '../src';
describe('confirmed purchase rules', () => {
  it.each([
    [23400, 12, 124, 4400],
    [7500, 1, 0, 7600],
    [1991, 1, 0, 2000],
    [1841, 1, 0, 1860],
    [1800, 1, 0, 1800],
  ])('calculates %i per %i at +%i%%', (cost, pack, margin, result) =>
    expect(price(cost, pack, margin)).toBe(result),
  );
  it('never changes a printed or typed price', () =>
    expect(price(23400, 12, null, 11501)).toBe(11501));
  it('requires owner rule for missing rates', () =>
    expect(() => price(1000, 1, null)).toThrow());
  it('allocates the exact cost including indivisible paise', () =>
    expect(allocation(511200, 216)).toEqual({ base: 2366, extra: 144 }));
  it.each([0, 1, 10, 25, 2550, 3450, 999999999])(
    'decodes exact paise %i',
    (cost) => {
      const key = 'ABCDEFGHIJ';
      expect(decodeCost(encodeCost(cost, key), key)).toBe(cost);
    },
  );
  it('rejects ambiguous keys', () =>
    expect(() => encodeCost(1, 'AAAAABBBBB')).toThrow());
  it('prints rupees when the shop learned its old labels wrote rupees', () => {
    const key = 'EBLACKHORS';
    expect(encodeLabelCost(12500, key)).toBe('BLKEE');
    expect(encodeLabelCost(12500, key, 'rupees')).toBe('BLK');
    expect(encodeLabelCost(12549, key, 'rupees')).toBe('BLK');
    expect(encodeLabelCost(40, key, 'rupees')).toBe('EEB');
  });
});
