// Loyalty points. Pure: the API loads the program rule in force and the
// customer's point lots, and these functions decide what a bill earns, what
// paying with points takes from which lots, what a return takes back and what
// has expired.
//
// Points are kept in lots. Each lot remembers what one point was worth when it
// was earned (paise), so a later change to the point value never changes what
// the books owe: the liability is always the sum of points left × their own
// value. Paying with points uses the lots that expire first.

import { ErpError } from './units';

export type LoyaltyRule = {
  /** Points earned for every ₹100 paid (0 switches earning off). */
  pointsPer100: number;
  /** What one point is worth when paying, in paise. */
  pointValue: number;
  /** Days a point lasts from the day it is earned; 0 means it never expires. */
  expiryDays: number;
  /** Fewest points a customer must use at a time. */
  minRedeem: number;
  /** Largest share of a bill that points may pay, basis points. */
  maxRedeemBp: number;
};

export type PointLot = {
  id: string;
  /** Day earned (YYYY-MM-DD). */
  earned: string;
  /** Last day the points can be used, or null for never. */
  expires: string | null;
  /** Points still unused. */
  points: number;
  /** Paise per point for this lot. */
  pointValue: number;
};

export type PointUse = { lot: string; points: number; value: number };

const int = (v: number, lo: number, hi: number) =>
  Number.isInteger(v) && v >= lo && v <= hi;

export function checkLoyaltyRule(r: LoyaltyRule): LoyaltyRule {
  const bad: string[] = [];
  if (!int(r.pointsPer100, 0, 1000)) bad.push('pointsPer100');
  if (!int(r.pointValue, 1, 100_000)) bad.push('pointValue');
  if (!int(r.expiryDays, 0, 3650)) bad.push('expiryDays');
  if (!int(r.minRedeem, 0, 1_000_000)) bad.push('minRedeem');
  if (!int(r.maxRedeemBp, 0, 10_000)) bad.push('maxRedeemBp');
  if (bad.length) throw new ErpError('INVALID_LOYALTY_RULE', { fields: bad });
  return r;
}

/** Points a bill earns on the amount paid other than with points. */
export function pointsEarned(rule: LoyaltyRule, paid: number): number {
  if (paid <= 0 || rule.pointsPer100 <= 0) return 0;
  return Math.floor((paid * rule.pointsPer100) / 10_000);
}

/** The last day points earned on `date` can be used, or null. */
export function expiryOf(rule: LoyaltyRule, date: string): string | null {
  if (!rule.expiryDays) return null;
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + rule.expiryDays);
  return d.toISOString().slice(0, 10);
}

const alive = (l: PointLot, on: string) =>
  l.points > 0 && (l.expires === null || l.expires >= on);

// Soonest expiry first, never-expiring last, then oldest first, then id, so the
// same lots always give the same answer.
const order = (a: PointLot, b: PointLot) =>
  (a.expires ?? '9999-12-31').localeCompare(b.expires ?? '9999-12-31') ||
  a.earned.localeCompare(b.earned) ||
  a.id.localeCompare(b.id);

export function pointBalance(lots: PointLot[], on: string) {
  const live = lots.filter((l) => alive(l, on));
  return {
    points: live.reduce((a, l) => a + l.points, 0),
    value: live.reduce((a, l) => a + l.points * l.pointValue, 0),
  };
}

/** Lots whose points ran out before `on` and still hold points. */
export function expiredLots(lots: PointLot[], on: string): PointUse[] {
  return lots
    .filter((l) => l.points > 0 && l.expires !== null && l.expires < on)
    .sort(order)
    .map((l) => ({
      lot: l.id,
      points: l.points,
      value: l.points * l.pointValue,
    }));
}

/**
 * Most a customer can pay with points on a bill of `payable` paise: whole
 * points only, within the program's share of the bill and the minimum use.
 */
export function maxRedeem(
  rule: LoyaltyRule,
  lots: PointLot[],
  payable: number,
  on: string,
): { points: number; amount: number } {
  const cap = Math.floor((Math.max(payable, 0) * rule.maxRedeemBp) / 10_000);
  let left = cap,
    points = 0;
  for (const l of lots.filter((x) => alive(x, on)).sort(order)) {
    const k = Math.min(l.points, Math.floor(left / l.pointValue));
    points += k;
    left -= k * l.pointValue;
  }
  if (points < rule.minRedeem || points === 0) return { points: 0, amount: 0 };
  return { points, amount: cap - left };
}

/**
 * Takes points worth exactly `amount` paise, soonest-expiring first. The
 * amount must come out in whole points; the counter screen offers amounts
 * that do.
 */
export function redeemPoints(
  rule: LoyaltyRule,
  lots: PointLot[],
  amount: number,
  payable: number,
  on: string,
): { uses: PointUse[]; points: number } {
  if (!Number.isInteger(amount) || amount <= 0)
    throw new ErpError('INVALID_POINTS_AMOUNT');
  const cap = Math.floor((Math.max(payable, 0) * rule.maxRedeemBp) / 10_000);
  if (amount > cap) throw new ErpError('POINTS_OVER_LIMIT', { cap });
  let left = amount;
  const uses: PointUse[] = [];
  for (const l of lots.filter((x) => alive(x, on)).sort(order)) {
    if (!left) break;
    const k = Math.min(l.points, Math.floor(left / l.pointValue));
    if (!k) continue;
    uses.push({ lot: l.id, points: k, value: k * l.pointValue });
    left -= k * l.pointValue;
  }
  const points = uses.reduce((a, u) => a + u.points, 0);
  if (left) {
    const have = pointBalance(lots, on).value;
    throw new ErpError(
      have < amount ? 'POINTS_BALANCE_LOW' : 'POINTS_AMOUNT_NOT_EXACT',
      { balance: have },
    );
  }
  if (points < rule.minRedeem)
    throw new ErpError('POINTS_BELOW_MINIMUM', { min: rule.minRedeem });
  return { uses, points };
}

/**
 * Points to take back when goods from a bill come back: the share of what the
 * bill earned that the returned value bears, less what earlier returns took.
 */
export function pointsToReverse(
  earned: number,
  base: number,
  returned: number,
  already: number,
): number {
  if (earned <= 0 || base <= 0 || returned <= 0) return 0;
  const share = Math.floor((earned * Math.min(returned, base)) / base);
  return Math.max(0, Math.min(earned - already, share));
}

/**
 * Takes up to `points` from the customer's live lots (soonest-expiring
 * first). Returns what was taken and what could not be, because the customer
 * had already used those points.
 */
export function takeBack(
  lots: PointLot[],
  points: number,
  on: string,
): { uses: PointUse[]; short: number } {
  let left = Math.max(0, points);
  const uses: PointUse[] = [];
  for (const l of lots.filter((x) => alive(x, on)).sort(order)) {
    if (!left) break;
    const k = Math.min(l.points, left);
    uses.push({ lot: l.id, points: k, value: k * l.pointValue });
    left -= k;
  }
  return { uses, short: left };
}

/** Points given back when a refund goes onto points: whole points only. */
export function refundPoints(rule: LoyaltyRule, amount: number): number {
  if (!Number.isInteger(amount) || amount <= 0 || amount % rule.pointValue)
    throw new ErpError('POINTS_AMOUNT_NOT_EXACT', {
      pointValue: rule.pointValue,
    });
  return amount / rule.pointValue;
}
