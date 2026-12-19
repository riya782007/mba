import { describe, expect, it } from 'vitest';

import {
  checkLoyaltyRule,
  expiredLots,
  expiryOf,
  type LoyaltyRule,
  maxRedeem,
  pointBalance,
  type PointLot,
  pointsEarned,
  pointsToReverse,
  redeemPoints,
  refundPoints,
  takeBack,
} from '../src/loyalty';

const rule: LoyaltyRule = {
  pointsPer100: 5,
  pointValue: 100,
  expiryDays: 365,
  minRedeem: 10,
  maxRedeemBp: 5000,
};
const lot = (
  id: string,
  points: number,
  expires: string | null,
  pointValue = 100,
  earned = '2026-01-01',
): PointLot => ({ id, earned, expires, points, pointValue });

const code = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return (e as { code: string }).code;
  }
  return 'none';
};

describe('loyalty rule', () => {
  it('accepts a sensible rule and names every bad field', () => {
    expect(checkLoyaltyRule(rule)).toBe(rule);
    try {
      checkLoyaltyRule({
        pointsPer100: -1,
        pointValue: 0,
        expiryDays: 1.5,
        minRedeem: -2,
        maxRedeemBp: 10_001,
      });
      expect.unreachable();
    } catch (e) {
      expect((e as { detail: { fields: string[] } }).detail.fields).toEqual([
        'pointsPer100',
        'pointValue',
        'expiryDays',
        'minRedeem',
        'maxRedeemBp',
      ]);
    }
  });
});

describe('earning', () => {
  it('gives whole points per ₹100 paid', () => {
    expect(pointsEarned(rule, 199_900)).toBe(99); // ₹1,999 × 5 / 100
    expect(pointsEarned(rule, 1_999)).toBe(0);
    expect(pointsEarned(rule, -5000)).toBe(0);
    expect(pointsEarned({ ...rule, pointsPer100: 0 }, 100_000)).toBe(0);
  });
  it('sets the expiry from the day earned', () => {
    expect(expiryOf(rule, '2026-12-19')).toBe('2027-12-19');
    expect(expiryOf({ ...rule, expiryDays: 0 }, '2026-12-19')).toBeNull();
  });
});

describe('balance and expiry', () => {
  const lots = [
    lot('a', 30, '2026-06-30'),
    lot('b', 20, '2027-01-31', 50),
    lot('c', 10, null),
    lot('d', 0, '2026-01-31'),
  ];
  it('counts only live points, each at its own value', () => {
    expect(pointBalance(lots, '2026-06-30')).toEqual({
      points: 60,
      value: 5000,
    });
    expect(pointBalance(lots, '2026-07-01')).toEqual({
      points: 30,
      value: 2000,
    });
  });
  it('lists lots that ran out before the day', () => {
    expect(expiredLots(lots, '2026-07-01')).toEqual([
      { lot: 'a', points: 30, value: 3000 },
    ]);
    expect(expiredLots(lots, '2026-06-30')).toEqual([]);
  });
});

describe('paying with points', () => {
  const lots = [
    lot('late', 40, '2027-06-30'),
    lot('soon', 25, '2027-01-31'),
    lot('never', 100, null),
  ];
  it('offers whole points within the share of the bill', () => {
    // Half of ₹100 = ₹50 = 50 points.
    expect(maxRedeem(rule, lots, 10_000, '2026-12-19')).toEqual({
      points: 50,
      amount: 5000,
    });
    // Below the minimum use, nothing is offered.
    expect(maxRedeem(rule, lots, 1_000, '2026-12-19')).toEqual({
      points: 0,
      amount: 0,
    });
    expect(maxRedeem(rule, [], 10_000, '2026-12-19').amount).toBe(0);
  });
  it('uses the soonest-expiring points first', () => {
    expect(redeemPoints(rule, lots, 5000, 10_000, '2026-12-19')).toEqual({
      points: 50,
      uses: [
        { lot: 'soon', points: 25, value: 2500 },
        { lot: 'late', points: 25, value: 2500 },
      ],
    });
  });
  it('keeps each lot at the value it was earned at', () => {
    const mixed = [lot('old', 10, '2027-01-01', 50), lot('new', 100, null)];
    expect(maxRedeem(rule, mixed, 100_000, '2026-12-19')).toEqual({
      points: 110,
      amount: 10_500,
    });
    expect(redeemPoints(rule, mixed, 2500, 100_000, '2026-12-19').uses).toEqual(
      [
        { lot: 'old', points: 10, value: 500 },
        { lot: 'new', points: 20, value: 2000 },
      ],
    );
  });
  it('refuses amounts it cannot pay in whole points', () => {
    const on = '2026-12-19';
    expect(code(() => redeemPoints(rule, lots, 0, 10_000, on))).toBe(
      'INVALID_POINTS_AMOUNT',
    );
    expect(code(() => redeemPoints(rule, lots, 6000, 10_000, on))).toBe(
      'POINTS_OVER_LIMIT',
    );
    expect(code(() => redeemPoints(rule, lots, 2550, 10_000, on))).toBe(
      'POINTS_AMOUNT_NOT_EXACT',
    );
    expect(
      code(() => redeemPoints(rule, [lot('x', 20, null)], 3000, 10_000, on)),
    ).toBe('POINTS_BALANCE_LOW');
    expect(code(() => redeemPoints(rule, lots, 500, 10_000, on))).toBe(
      'POINTS_BELOW_MINIMUM',
    );
    // Expired points do not pay.
    expect(
      code(() =>
        redeemPoints(rule, [lot('x', 50, '2026-01-01')], 2000, 10_000, on),
      ),
    ).toBe('POINTS_BALANCE_LOW');
  });
});

describe('returns', () => {
  it('takes back the returned share of what the bill earned', () => {
    expect(pointsToReverse(100, 200_000, 50_000, 0)).toBe(25);
    expect(pointsToReverse(100, 200_000, 300_000, 90)).toBe(10);
    expect(pointsToReverse(0, 200_000, 50_000, 0)).toBe(0);
    expect(pointsToReverse(100, 200_000, 0, 0)).toBe(0);
  });
  it('takes from live lots and reports what was already spent', () => {
    const lots = [lot('a', 5, '2027-01-01'), lot('b', 10, null, 50)];
    expect(takeBack(lots, 8, '2026-12-19')).toEqual({
      uses: [
        { lot: 'a', points: 5, value: 500 },
        { lot: 'b', points: 3, value: 150 },
      ],
      short: 0,
    });
    expect(takeBack(lots, 20, '2026-12-19').short).toBe(5);
    expect(takeBack(lots, 0, '2026-12-19')).toEqual({ uses: [], short: 0 });
  });
  it('gives refunds back as whole points', () => {
    expect(refundPoints(rule, 2500)).toBe(25);
    expect(code(() => refundPoints(rule, 2550))).toBe(
      'POINTS_AMOUNT_NOT_EXACT',
    );
    expect(code(() => refundPoints(rule, -100))).toBe(
      'POINTS_AMOUNT_NOT_EXACT',
    );
  });
});
