import { describe, expect, it } from 'vitest';

import { buildPurchasePlan, type PlanningPrice } from '../src/purchase-plan';

const sites = [
  { id: 'a', unit: 'mh', code: 'A', sells: true },
  { id: 'b', unit: 'mh', code: 'B', sells: true },
  { id: 'w', unit: 'mh', code: 'W', sells: false },
  { id: 'd', unit: 'ka', code: 'D', sells: true },
];
const row = (
  site: string,
  sold = 7000,
  onHand = 0,
  onOrder = 0,
  inTransit = 0,
) => ({
  site,
  item: 'i',
  style: 't',
  sku: 'TEE-M',
  uom: 'PCS',
  sold,
  onHand,
  onOrder,
  inTransit,
  value: 0,
});
const opts = { asOf: '2027-02-15', windowDays: 7, coverDays: 7, leadDays: 2 };
const price = (
  code: string,
  rate: number,
  item = false,
  from = '2027-01-01',
): PlanningPrice => ({
  id: code + from,
  vendor: code,
  code,
  name: 'Vendor ' + code,
  item: item ? 'i' : null,
  style: item ? null : 't',
  rate,
  from,
});

describe('purchase planning', () => {
  it('protects store demand and allocates incoming warehouse stock only once, even for a filtered store', () => {
    const stock = [
      row('a', 7000, 0, 2000, 1000),
      row('b', 7000, 1000),
      row('w', 0, 2000, 5000, 1000),
      row('d'),
    ];
    const plan = buildPurchasePlan(sites, stock, [], opts);
    expect(plan.forecasts).toContainEqual(
      expect.objectContaining({
        site: 'a',
        daysLeft: 0,
        target: 9000,
        move: 2000,
        incoming: [{ code: 'W', qty: 4000 }],
        buy: 0,
      }),
    );
    expect(plan.forecasts).toContainEqual(
      expect.objectContaining({
        site: 'b',
        daysLeft: 1,
        incoming: [{ code: 'W', qty: 2000 }],
        buy: 6000,
      }),
    );
    expect(plan.forecasts).toContainEqual(
      expect.objectContaining({ site: 'd', buy: 9000 }),
    );
    expect(plan.unpriced).toBe(2);
    const filtered = buildPurchasePlan(sites, [...stock].reverse(), [], {
      ...opts,
      site: 'b',
    });
    expect(filtered.summary).toMatchObject({ buyQty: 6000, transferLines: 0 });
    expect(filtered.forecasts).toEqual(
      plan.forecasts.filter((f) => f.site === 'b'),
    );
  });
  it('uses SKU precedence, effective dates and deterministic vendor ties, and splits legal entities', () => {
    const plan = buildPurchasePlan(
      sites,
      [row('a'), row('d')],
      [
        price('A', 1),
        price('A', 800, true),
        price('Z', 600),
        price('B', 600),
        price('B', 999, true, '2027-03-01'),
        price('B', 400, false, '2026-12-01'),
      ],
      opts,
    );
    expect(plan.groups).toHaveLength(2);
    expect(plan.groups.map((g) => g.unit).sort()).toEqual(['ka', 'mh']);
    expect(plan.groups[0]).toMatchObject({
      code: 'B',
      total: 5400,
      lines: [
        {
          qty: 9000,
          amount: 5400,
          offers: [
            { code: 'B', rate: 600, basis: 'style' },
            { code: 'Z', rate: 600 },
            { code: 'A', rate: 800, basis: 'item' },
          ],
        },
      ],
    });
    expect(plan.estimated).toBe(10800);
  });
  it('rounds demand upward once, supports fractional goods and excludes returns-only demand', () => {
    const [a, b] = buildPurchasePlan(
      sites,
      [
        row('a', 7001),
        { ...row('b', 1), uom: 'MTR', sku: 'ZIP', item: 'zip' },
        row('d', -500),
      ],
      [],
      { ...opts, windowDays: 7, leadDays: 0, coverDays: 1 },
    ).forecasts.sort((l, r) => l.site.localeCompare(r.site));
    expect(a?.target).toBe(2000);
    expect(b?.target).toBe(1);
    const p = buildPurchasePlan(
      sites,
      [{ ...row('a', 1500), uom: 'MTR' }],
      [price('B', 101)],
      { ...opts, leadDays: 0 },
    );
    expect(p.estimated).toBe(152);
  });
  it('handles negative stock, no quote versus zero price and safe ranges', () => {
    const stock = [row('a', 7000, -1000)];
    expect(buildPurchasePlan(sites, stock, [], opts).groups[0]).toMatchObject({
      code: null,
      total: null,
      lines: [{ amount: null, qty: 10000 }],
    });
    expect(
      buildPurchasePlan(sites, stock, [price('V', 0)], opts),
    ).toMatchObject({ unpriced: 0, estimated: 0 });
    expect(() =>
      buildPurchasePlan(sites, stock, [], { ...opts, leadDays: -1 }),
    ).toThrow('INVALID_RESTOCK_WINDOW');
    expect(() =>
      buildPurchasePlan(
        sites,
        stock,
        [price('V', Number.MAX_SAFE_INTEGER)],
        opts,
      ),
    ).toThrow('OVERFLOW');
  });

  it('reserves warehouse receipts against deficits and keeps store orders at destination', () => {
    const rows = [
      row('a'),
      row('b', 7000, 9000, 50000),
      row('w', 0, -2000, 5000),
    ];
    const p = buildPurchasePlan(sites, rows, [], opts);
    expect(p.forecasts).toMatchObject([
      { site: 'a', move: 0, incoming: [{ code: 'W', qty: 3000 }], buy: 6000 },
      { site: 'b', daysLeft: 9, buy: 0, move: 0 },
    ]);
    expect(p.summary.buyQty).toBe(6000);
  });
  it('reconciles every line after the old 1000 suggestion limit', () => {
    const rows = Array.from({ length: 1001 }, (_, i) => ({
      ...row('a'),
      item: String(i),
      sku: 'SKU' + i,
    }));
    const p = buildPurchasePlan(sites, rows, [price('B', 100)], opts);
    expect(p.suggestions).toHaveLength(1001);
    expect(p.groups[0]?.lines).toHaveLength(1001);
    expect(p.estimated).toBe(1001 * 900);
  });
});
