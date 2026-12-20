import { describe, expect, it } from 'vitest';

import { matchSettlements, mdrBp, settlementTotals } from '../src/settlement';

describe('card and UPI settlements', () => {
  it('adds up what the provider paid', () => {
    expect(
      settlementTotals([
        {
          date: '2026-12-19',
          mode: 'card',
          gross: 1_000_000,
          fee: 15_000,
          feeGst: 2_700,
        },
        { date: '2026-12-19', mode: 'upi', gross: 500_000, fee: 0, feeGst: 0 },
        { date: '2026-12-19', mode: 'card', gross: -20_000, fee: 0, feeGst: 0 },
      ]),
    ).toEqual({
      gross: 1_480_000,
      fee: 15_000,
      feeGst: 2_700,
      net: 1_462_300,
      gstLooksOff: false,
    });
  });

  it('notices GST on the charge that is not 18%', () => {
    expect(
      settlementTotals([
        {
          date: '2026-12-19',
          mode: 'card',
          gross: 1_000_000,
          fee: 15_000,
          feeGst: 1_500,
        },
      ]).gstLooksOff,
    ).toBe(true);
    // Up to a rupee either way is rounding.
    expect(
      settlementTotals([
        {
          date: '2026-12-19',
          mode: 'card',
          gross: 1_000_000,
          fee: 15_000,
          feeGst: 2_800,
        },
      ]).gstLooksOff,
    ).toBe(false);
  });

  it('refuses settlements that cannot be right', () => {
    expect(() => settlementTotals([])).toThrow('EMPTY_SETTLEMENT');
    expect(() =>
      settlementTotals([
        { date: '2026-12-19', mode: 'card', gross: 100, fee: 100, feeGst: 18 },
      ]),
    ).toThrow('SETTLEMENT_NOT_POSITIVE');
    expect(() =>
      settlementTotals([
        {
          date: '2026-12-19',
          mode: 'cash' as 'card',
          gross: 100,
          fee: 0,
          feeGst: 0,
        },
      ]),
    ).toThrow('INVALID_MODE');
    expect(() =>
      settlementTotals([
        { date: '2026-12-19', mode: 'upi', gross: 100, fee: -1, feeGst: 0 },
      ]),
    ).toThrow('INVALID_FEE');
    expect(() =>
      settlementTotals([
        { date: '19-12-2026', mode: 'upi', gross: 100, fee: 0, feeGst: 0 },
      ]),
    ).toThrow('INVALID_DATE');
  });

  it('works out the charge rate', () => {
    expect(mdrBp(15_000, 1_000_000)).toBe(150);
    expect(mdrBp(0, 500_000)).toBe(0);
    expect(mdrBp(100, -500)).toBe(0);
  });

  it('matches counter takings with settlements by day and mode', () => {
    const out = matchSettlements(
      [
        { date: '2026-12-15', mode: 'card', amount: 1_000_000 },
        { date: '2026-12-15', mode: 'card', amount: -20_000 },
        { date: '2026-12-15', mode: 'upi', amount: 500_000 },
        { date: '2026-12-16', mode: 'card', amount: 300_000 },
        { date: '2026-12-10', mode: 'upi', amount: 200_000 },
        { date: '2026-12-19', mode: 'upi', amount: 150_000 },
        { date: '2026-12-18', mode: 'wallet', amount: 0 },
      ],
      [
        { date: '2026-12-15', mode: 'card', gross: 980_000, fee: 14_700 },
        { date: '2026-12-15', mode: 'upi', gross: 499_000, fee: 0 },
        { date: '2026-12-16', mode: 'card', gross: 310_000, fee: 4_650 },
        { date: '2026-12-17', mode: 'card', gross: 5_000, fee: 75 },
      ],
      { today: '2026-12-20' },
    );
    expect(
      out.rows.map((r) => [r.date, r.mode, r.status, r.difference]),
    ).toEqual([
      ['2026-12-19', 'upi', 'waiting', -150_000],
      ['2026-12-17', 'card', 'over', 5_000],
      ['2026-12-16', 'card', 'over', 10_000],
      ['2026-12-15', 'card', 'matched', 0],
      ['2026-12-15', 'upi', 'short', -1_000],
      ['2026-12-10', 'upi', 'not_settled', -200_000],
    ]);
    expect(out.summary).toEqual({
      pos: 2_130_000,
      settled: 1_794_000,
      fee: 19_425,
      due: 351_000,
      matched: 1,
      waiting: 1,
      notSettled: 1,
      short: 1,
      over: 2,
    });
  });

  it('allows a tolerance and a longer delay', () => {
    const out = matchSettlements(
      [
        { date: '2026-12-10', mode: 'upi', amount: 200_000 },
        { date: '2026-12-15', mode: 'upi', amount: 500_000 },
      ],
      [{ date: '2026-12-15', mode: 'upi', gross: 499_950, fee: 0 }],
      { today: '2026-12-20', lagDays: 10, tolerance: 100 },
    );
    expect(out.rows.map((r) => r.status)).toEqual(['matched', 'waiting']);
    expect(() => matchSettlements([], [], { today: 'today' })).toThrow(
      'INVALID_DATE',
    );
  });
});
