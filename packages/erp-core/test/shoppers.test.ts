import { describe, expect, it } from 'vitest';

import {
  checkShopperRules,
  groupOf,
  profileShoppers,
  SHOPPER_RULES,
  type ShopperRow,
} from '../src/shoppers';

const row = (p: Partial<ShopperRow> & { phone: string }): ShopperRow => ({
  name: null,
  bills: 1,
  returns: 0,
  spend: 100_000,
  first: '2026-12-01',
  last: '2026-12-01',
  ...p,
});
const asOf = '2026-12-20';

describe('shopper groups', () => {
  it('sorts each shopper into one group', () => {
    expect(
      groupOf(
        row({ phone: 'a', first: '2026-12-10', last: '2026-12-10' }),
        asOf,
      ),
    ).toBe('new');
    expect(
      groupOf(
        row({ phone: 'b', bills: 3, first: '2026-06-01', last: '2026-12-15' }),
        asOf,
      ),
    ).toBe('regular');
    expect(
      groupOf(
        row({ phone: 'c', bills: 2, first: '2026-06-01', last: '2026-12-15' }),
        asOf,
      ),
    ).toBe('occasional');
    // A second visit within the first days is no longer new.
    expect(
      groupOf(
        row({ phone: 'd', bills: 2, first: '2026-12-10', last: '2026-12-12' }),
        asOf,
      ),
    ).toBe('occasional');
    // Exactly 90 days is still active; 91 is lapsed, whatever the history.
    expect(
      groupOf(
        row({ phone: 'e', bills: 9, first: '2026-01-01', last: '2026-09-21' }),
        asOf,
      ),
    ).toBe('regular');
    expect(
      groupOf(
        row({ phone: 'f', bills: 9, first: '2026-01-01', last: '2026-09-20' }),
        asOf,
      ),
    ).toBe('lapsed');
  });
});

describe('profiles', () => {
  it('ranks by spend, flags the top tenth and counts groups', () => {
    const rows = Array.from({ length: 20 }, (_, i) =>
      row({
        phone: `98000000${String(i).padStart(2, '0')}`,
        spend: (i + 1) * 1000,
        bills: 2,
        first: '2026-01-01',
        last: '2026-12-01',
      }),
    );
    rows.push(
      row({
        phone: '9900000000',
        spend: -500,
        returns: 1,
        bills: 0,
        first: '2026-12-15',
        last: '2026-12-15',
      }),
    );
    const { shoppers, summary } = profileShoppers(rows, asOf);
    expect(shoppers[0]).toMatchObject({
      phone: '9800000019',
      top: true,
      average: 10_000,
      daysSince: 19,
      group: 'occasional',
    });
    expect(shoppers.filter((s) => s.top).map((s) => s.phone)).toEqual([
      '9800000019',
      '9800000018',
    ]);
    expect(shoppers.at(-1)).toMatchObject({
      phone: '9900000000',
      average: 0,
      top: false,
    });
    expect(summary).toMatchObject({
      shoppers: 21,
      top: 2,
      occasional: 20,
      new: 1,
      regular: 0,
      lapsed: 0,
    });
    expect(summary.spend).toBe(210_000 - 500);
  });
  it('flags at least one top spender, includes ties, and can switch the flag off', () => {
    const rows = [
      row({ phone: 'a', spend: 500 }),
      row({ phone: 'b', spend: 500 }),
      row({ phone: 'c', spend: 100 }),
    ];
    expect(profileShoppers(rows, asOf).shoppers.map((s) => s.top)).toEqual([
      true,
      true,
      false,
    ]);
    expect(
      profileShoppers(rows, asOf, { ...SHOPPER_RULES, topBp: 0 }).summary.top,
    ).toBe(0);
    expect(profileShoppers([], asOf).summary).toMatchObject({
      shoppers: 0,
      top: 0,
    });
  });
  it('refuses rules out of range and names them', () => {
    expect(() =>
      checkShopperRules({
        lapseDays: 3,
        newDays: 0,
        regularBills: 1,
        topBp: 9000,
      }),
    ).toThrowError('INVALID_SHOPPER_RULES');
    try {
      checkShopperRules({
        lapseDays: 3,
        newDays: 0,
        regularBills: 1,
        topBp: 9000,
      });
    } catch (e) {
      expect((e as { detail: { fields: string[] } }).detail.fields).toEqual([
        'lapseDays',
        'newDays',
        'regularBills',
        'topBp',
      ]);
    }
  });
});
