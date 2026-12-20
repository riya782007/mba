import { describe, expect, it } from 'vitest';

import {
  buildDashboard,
  dashboardPeriod,
  type DashboardSource,
} from '../src/dashboard';

const range = dashboardPeriod('2028-03-01', '2028-03-03');
const empty: DashboardSource = {
  daily: [],
  locations: [],
  stock: [],
  accounts: {},
  pending: false,
  deficits: false,
  negative: false,
};
const accounts = {
  INVENTORY: '600',
  GOODS_IN_TRANSIT: '120',
  WIP_AT_JOBBER: '80',
  CUSTOMER_RECEIVABLE: '500',
  ACCOUNTS_PAYABLE: '-300',
  GRNI: '-100',
};

describe('management dashboard', () => {
  it('compares inclusive equal periods over leap day, bounds custom ranges and fills gaps', () => {
    expect(range).toMatchObject({
      previousFrom: '2028-02-27',
      previousTo: '2028-02-29',
    });
    expect(dashboardPeriod('2028-01-01', '2028-12-31').days).toBe(366);
    for (const dates of [
      ['2028-03-02', '2028-03-01'],
      ['2027-12-31', '2028-12-31'],
      [undefined, '2028-01-01'],
    ] as const)
      expect(() => dashboardPeriod(dates[0], dates[1])).toThrow(
        'INVALID_PERIOD',
      );
    const d = buildDashboard(range, empty);
    expect(d.trend).toHaveLength(3);
    expect(d.current.rateBp).toBeNull();
    expect(d.capital).toBeNull();
    expect(d.hasActivity).toBe(false);
  });
  it('weights margin from signed amounts and keeps losses and returns in the series', () => {
    const d = buildDashboard(range, {
      ...empty,
      daily: [
        { date: '2028-02-29', sales: '500', cost: '300' },
        { date: '2028-03-01', sales: '1000', cost: '800' },
        { date: '2028-03-03', sales: '-200', cost: '-40' },
      ],
      locations: [
        { code: '', sales: '-200', cost: '-40' },
        { code: 'A', sales: '1000', cost: '800' },
      ],
    });
    expect(d.current).toEqual({
      sales: 800,
      cost: 760,
      margin: 40,
      rateBp: 500,
    });
    expect(d.previous).toMatchObject({ sales: 500, margin: 200 });
    expect(d.trend.map((r) => r.margin)).toEqual([200, 0, -160]);
    expect(d.locations[1]).toMatchObject({ code: '', rateBp: null });
    expect(d.change).toEqual({ sales: 300, margin: -160, rateBp: -3500 });
  });
  it('ties each band to locations, includes stock-only sites and keeps signed advances', () => {
    const d = buildDashboard(range, {
      ...empty,
      accounts,
      stock: [0, 1, 2, 3, 4].map((band) => ({
        code: 'WH',
        band,
        value: '110',
      })),
    });
    expect(d.inventory).toEqual({
      bands: [110, 110, 110, 110, 110],
      total: 550,
      slow: 220,
    });
    expect(d.locations[0]).toMatchObject({ code: 'WH', stock: 550, slow: 220 });
    expect(d.capital).toMatchObject({
      net: 900,
      gap: -50,
      vendors: 300,
      grni: 100,
    });
    expect(
      buildDashboard(range, {
        ...empty,
        accounts: { ...accounts, ACCOUNTS_PAYABLE: '200' },
      }).capital?.net,
    ).toBe(1400);
    expect(
      buildDashboard(range, { ...empty, accounts, pending: true }).capital,
    ).toBeNull();
    expect(
      buildDashboard(range, { ...empty, accounts: { INVENTORY: '0' } }).capital,
    ).toBeNull();
  });
  it('rejects unsafe totals and does not hide a negative margin', () => {
    const row = { date: '2028-03-01', sales: '20', cost: '25', code: 'A' };
    expect(
      buildDashboard(range, { ...empty, daily: [row], locations: [row] })
        .current.rateBp,
    ).toBe(-2500);
    expect(() =>
      buildDashboard(range, {
        ...empty,
        stock: [
          { code: 'A', band: 0, value: '9007199254740991' },
          { code: 'B', band: 1, value: '1' },
        ],
      }),
    ).toThrow('OVERFLOW');
    expect(() =>
      buildDashboard(range, {
        ...empty,
        accounts: { ...accounts, GRNI: '9007199254740992' },
      }),
    ).toThrow('OVERFLOW');
  });
});
