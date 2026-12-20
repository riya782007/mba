// Store customer profiles. Pure: the API sums each mobile number's bills up to
// a date (bills, spend, first and last visit, returns) and these rules sort
// shoppers into groups a store can act on: new, regular, occasional and
// lapsed, with the top spenders flagged.

import { ErpError } from './units';

export type ShopperRow = {
  phone: string;
  name: string | null;
  /** Sale bills (payable above zero). */
  bills: number;
  /** Return bills (payable below zero). */
  returns: number;
  /** Paise: what the shopper paid less what was refunded. */
  spend: number;
  /** YYYY-MM-DD. */
  first: string;
  last: string;
  points?: number;
};

export type ShopperGroup = 'new' | 'regular' | 'occasional' | 'lapsed';

export type ShopperRules = {
  /** No visit for this many days makes a shopper lapsed. */
  lapseDays: number;
  /** A first visit within this many days makes a shopper new. */
  newDays: number;
  /** This many sale bills or more makes a shopper regular. */
  regularBills: number;
  /** Share of shoppers, by spend, flagged as top (basis points). */
  topBp: number;
};

export const SHOPPER_RULES: ShopperRules = {
  lapseDays: 90,
  newDays: 30,
  regularBills: 3,
  topBp: 1000,
};

export type Shopper = ShopperRow & {
  group: ShopperGroup;
  top: boolean;
  /** Paise per sale bill, rounded down. */
  average: number;
  daysSince: number;
};

const day = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;

export function checkShopperRules(r: ShopperRules): ShopperRules {
  const ok = (v: number, lo: number, hi: number) =>
    Number.isInteger(v) && v >= lo && v <= hi;
  const bad = [
    !ok(r.lapseDays, 7, 1095) && 'lapseDays',
    !ok(r.newDays, 1, 365) && 'newDays',
    !ok(r.regularBills, 2, 100) && 'regularBills',
    !ok(r.topBp, 0, 5000) && 'topBp',
  ].filter(Boolean);
  if (bad.length) throw new ErpError('INVALID_SHOPPER_RULES', { fields: bad });
  return r;
}

export function groupOf(
  r: ShopperRow,
  asOf: string,
  rules: ShopperRules = SHOPPER_RULES,
): ShopperGroup {
  const since = day(asOf) - day(r.last);
  if (since > rules.lapseDays) return 'lapsed';
  if (day(asOf) - day(r.first) < rules.newDays && r.bills <= 1) return 'new';
  if (r.bills >= rules.regularBills) return 'regular';
  return 'occasional';
}

/**
 * Profiles every shopper as of a day, biggest spenders first. The top flag
 * goes to the highest spenders (at least one shopper when any spent), ties at
 * the cut-off included.
 */
export function profileShoppers(
  rows: ShopperRow[],
  asOf: string,
  rules: ShopperRules = SHOPPER_RULES,
) {
  checkShopperRules(rules);
  const sorted = [...rows].sort(
    (a, b) => b.spend - a.spend || a.phone.localeCompare(b.phone),
  );
  const spenders = sorted.filter((r) => r.spend > 0);
  const n = rules.topBp
    ? Math.max(1, Math.floor((spenders.length * rules.topBp) / 10_000))
    : 0;
  const cut = n && spenders.length ? (spenders[n - 1] as ShopperRow).spend : 0;
  const shoppers: Shopper[] = sorted.map((r) => ({
    ...r,
    group: groupOf(r, asOf, rules),
    top: !!cut && r.spend >= cut,
    average: r.bills ? Math.floor(r.spend / r.bills) : 0,
    daysSince: Math.max(0, day(asOf) - day(r.last)),
  }));
  const summary = {
    shoppers: shoppers.length,
    spend: shoppers.reduce((a, s) => a + s.spend, 0),
    new: 0,
    regular: 0,
    occasional: 0,
    lapsed: 0,
    top: shoppers.filter((s) => s.top).length,
  };
  for (const s of shoppers) summary[s.group] += 1;
  return { shoppers, summary };
}
