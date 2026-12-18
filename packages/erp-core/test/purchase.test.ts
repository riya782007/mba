import { describe, expect, it } from 'vitest';

import { againstList, ErpError, purchaseRate, type VendorPrice } from '../src';

const tee = { id: 'item-m', style: 'style-tee' };
const prices: VendorPrice[] = [
  {
    id: 's1',
    item: null,
    style: 'style-tee',
    rate: 30_000,
    from: '2026-04-01',
  },
  {
    id: 's2',
    item: null,
    style: 'style-tee',
    rate: 32_000,
    from: '2026-10-01',
  },
  { id: 'i1', item: 'item-m', style: null, rate: 31_000, from: '2026-11-15' },
  {
    id: 'x',
    item: null,
    style: 'style-polo',
    rate: 50_000,
    from: '2026-01-01',
  },
];

describe('vendor price lists', () => {
  it('uses the style rate in force on the order date', () => {
    expect(purchaseRate(prices, tee, '2026-03-31')).toBeNull();
    expect(purchaseRate(prices, tee, '2026-04-01')).toEqual({
      id: 's1',
      rate: 30_000,
      from: '2026-04-01',
      basis: 'style',
    });
    expect(purchaseRate(prices, tee, '2026-10-01')?.id).toBe('s2');
  });

  it('prefers the SKU rate once it applies', () => {
    expect(purchaseRate(prices, tee, '2026-11-14')?.id).toBe('s2');
    expect(purchaseRate(prices, tee, '2026-11-15')).toMatchObject({
      id: 'i1',
      basis: 'item',
      rate: 31_000,
    });
    // Another size of the same style still takes the style rate.
    expect(
      purchaseRate(prices, { id: 'item-l', style: 'style-tee' }, '2026-12-01')
        ?.id,
    ).toBe('s2');
  });

  it('refuses a bad date or a rate with no single target', () => {
    expect(() => purchaseRate(prices, tee, '2026-13-01')).toThrow(ErpError);
    expect(() =>
      purchaseRate(
        [{ id: 'bad', item: 'a', style: 'b', rate: 1, from: '2026-01-01' }],
        tee,
        '2026-12-01',
      ),
    ).toThrow('PRICE_TARGET_INVALID');
    expect(() =>
      purchaseRate(
        [
          {
            id: 'neg',
            item: 'item-m',
            style: null,
            rate: -1,
            from: '2026-01-01',
          },
        ],
        tee,
        '2026-12-01',
      ),
    ).toThrow('INVALID_RATE');
  });

  it('compares a typed rate with the list rate', () => {
    expect(againstList(33_000, 30_000)).toEqual({
      diff: 3_000,
      bp: 1_000,
      above: true,
    });
    expect(againstList(29_999, 30_000)).toEqual({
      diff: -1,
      bp: 0,
      above: false,
    });
    expect(againstList(0, 0)).toEqual({ diff: 0, bp: 0, above: false });
    expect(againstList(100, 0)).toEqual({ diff: 100, bp: null, above: true });
  });
});
