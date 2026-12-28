import { describe, expect, it } from 'vitest';

import { ErpError, planRestock } from '../src';

const sites = [
  { id: 'wh', code: 'WH1', unit: 'u1', sells: false },
  { id: 'pune', code: 'PUN1', unit: 'u1', sells: true },
  { id: 'mum', code: 'MUM1', unit: 'u1', sells: true },
  { id: 'blr', code: 'BLR1', unit: 'u2', sells: true },
];
const row = (
  site: string,
  item: string,
  sold: number,
  onHand: number,
  inTransit = 0,
  value = onHand * 300,
) => ({
  site,
  item,
  sku: item.toUpperCase(),
  uom: 'PCS',
  sold: sold * 1000,
  onHand: onHand * 1000,
  inTransit: inTransit * 1000,
  value,
});
const opts = { windowDays: 28, coverDays: 14 };
const code = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    if (e instanceof ErpError) return e.code;
    throw e;
  }
  return 'NO_ERROR';
};

describe('restock', () => {
  it('fills a store from the warehouse first, then buys the rest', () => {
    // Pune sold 28 in 28 days: 14 days need 14; it has 2 and 1 on the way.
    const plan = planRestock(
      sites,
      [row('pune', 'tee', 28, 2, 1), row('wh', 'tee', 0, 5)],
      opts,
    );
    expect(plan.suggestions).toEqual([
      expect.objectContaining({
        to: 'pune',
        from: 'wh',
        fromCode: 'WH1',
        qty: 5000,
        coverDays: 3,
        perWeek: 7000,
      }),
      expect.objectContaining({ to: 'pune', from: null, qty: 6000 }),
    ]);
    expect(plan.summary).toMatchObject({
      transferLines: 1,
      transferQty: 5000,
      buyLines: 1,
      buyQty: 6000,
    });
  });

  it('moves spare stock from a slow store of the same entity only', () => {
    const plan = planRestock(
      sites,
      [
        row('pune', 'tee', 28, 0),
        // Mumbai sold 4: needs 2 for 14 days, so 8 of its 10 are spare.
        row('mum', 'tee', 4, 10),
        // Bengaluru is another legal entity: never a source.
        row('blr', 'tee', 0, 50),
      ],
      opts,
    );
    expect(plan.suggestions.map((s) => [s.to, s.fromCode, s.qty])).toEqual([
      ['pune', 'MUM1', 8000],
      ['pune', null, 6000],
    ]);
    expect(plan.idle).toEqual([
      {
        site: 'blr',
        code: 'BLR1',
        item: 'tee',
        sku: 'TEE',
        qty: 50000,
        value: 15000,
      },
    ]);
    expect(plan.summary.idleValue).toBe(15000);
  });

  it('serves the store with the least cover first and leaves full stores alone', () => {
    const plan = planRestock(
      sites,
      [
        row('pune', 'tee', 28, 10),
        row('mum', 'tee', 28, 0),
        row('wh', 'tee', 0, 3),
        row('pune', 'cap', 2, 5),
        // Unknown site rows are ignored.
        row('nowhere', 'tee', 99, 0),
      ],
      opts,
    );
    expect(
      plan.suggestions.map((s) => [s.item, s.to, s.fromCode, s.qty]),
    ).toEqual([
      ['tee', 'mum', 'WH1', 3000],
      ['tee', 'mum', null, 11000],
      ['tee', 'pune', null, 4000],
    ]);
  });

  it('keeps metres fractional and refuses odd windows', () => {
    const plan = planRestock(
      sites,
      [{ ...row('pune', 'fab', 0, 0), uom: 'MTR', sold: 2_500 }],
      { windowDays: 7, coverDays: 7 },
    );
    expect(plan.suggestions[0]).toMatchObject({ qty: 2_500, from: null });
    expect(
      code(() => planRestock(sites, [], { windowDays: 3, coverDays: 7 })),
    ).toBe('INVALID_RESTOCK_WINDOW');
    expect(
      code(() => planRestock(sites, [], { windowDays: 28, coverDays: 0 })),
    ).toBe('INVALID_RESTOCK_WINDOW');
  });
});

describe('availability-adjusted planning', () => {
  const adjust = { ...opts, adjustForStockouts: true };
  it('uses net demand for each size and keeps the calendar comparison', () => {
    const medium = {
      ...row('mum', 'tee-m', 14, 4),
      availableDays: 14,
      size: 'M',
      colour: 'Blue',
    };
    const large = {
      ...row('mum', 'tee-l', 14, 4),
      availableDays: 28,
      size: 'L',
      colour: 'Blue',
    };
    const plan = planRestock(sites, [medium, large], adjust);
    expect(plan.forecasts).toMatchObject([
      {
        size: 'M',
        colour: 'Blue',
        rateDays: 14,
        daysLeft: 4,
        perWeek: 7000,
        target: 14000,
        calendarTarget: 7000,
        buy: 10000,
      },
      { size: 'L', rateDays: 28, daysLeft: 8, target: 7000, buy: 3000 },
    ]);
    expect(planRestock(sites, [medium], opts).forecasts[0]).toMatchObject({
      target: 7000,
      rateDays: 28,
    });
  });
  it('protects constrained donor stock, includes lead time and keeps incoming supply single-use', () => {
    const plan = planRestock(
      sites,
      [
        { ...row('mum', 'tee', 7, 16), availableDays: 7 },
        row('pune', 'tee', 28, 0),
        row('blr', 'tee', 0, 50),
      ],
      { ...adjust, leadDays: 1, site: 'pune' },
    );
    expect(plan.forecasts[0]).toMatchObject({ move: 1000, buy: 14000 });
  });
  it('keeps calendar demand with fewer than seven observed days and refuses invalid evidence', () => {
    for (const availableDays of [0, 1, 6, undefined])
      expect(
        planRestock(
          sites,
          [{ ...row('mum', 'tee', 2, 1), availableDays }],
          adjust,
        ).forecasts[0]?.rateDays,
      ).toBe(28);
    for (const availableDays of [-1, 1.1, 29])
      expect(
        code(() =>
          planRestock(
            sites,
            [{ ...row('mum', 'tee', 2, 1), availableDays }],
            adjust,
          ),
        ),
      ).toBe('INVALID_AVAILABLE_DAYS');
    expect(
      planRestock(
        sites,
        [{ ...row('mum', 'tee', -3, 1), availableDays: 8 }],
        adjust,
      ).forecasts,
    ).toEqual([]);
  });
});

it('scales demand before rounding and transfer allocation and preserves legal entity stock', () => {
  const plan = (demandChange: number) =>
    planRestock(
      sites,
      [
        row('pune', 'tee', 27, 2, 1),
        row('wh', 'tee', 0, 5),
        row('blr', 'tee', 0, 100),
      ],
      { ...opts, demandChange },
    );
  expect(plan(50).forecasts.find((f) => f.code === 'PUN1')).toMatchObject({
    target: 21000,
    move: 5000,
    buy: 13000,
  });
  expect(plan(-50).forecasts.find((f) => f.code === 'PUN1')).toMatchObject({
    target: 7000,
    move: 4000,
    buy: 0,
  });
  for (const x of [-51, 201, 1.25])
    expect(code(() => plan(x))).toBe('INVALID_RESTOCK_WINDOW');
});
