import { type Code, type Feature, planAccess } from '@mba/contracts';
export const baseCodes = [
  'labels',
  'labels_billing',
  'combo',
  'erp',
  'erp_suite',
] as const;
export type Core = (typeof baseCodes)[number];
export type Rates = Partial<Record<Code, number>>;
export type Need = Exclude<Feature, 'website_trade'>;

export function bestPlan(needs: Need[], rates: Rates) {
  const core = needs.filter((f) => f !== 'website_retail');
  const site = needs.includes('website_retail');
  if (!core.length && !site) return;
  const eligible = baseCodes.filter((code) =>
    core.every((f) => (planAccess[code] as readonly Feature[]).includes(f)),
  );
  const base = core.length
    ? eligible
        .flatMap((code) => {
          const amount = rates[code];
          return amount != null && Number.isSafeInteger(amount) && amount > 0
            ? [{ code, amount }]
            : [];
        })
        .sort((a, b) => a.amount - b.amount)[0]
    : undefined;
  const extra = site ? rates.website : 0;
  if (
    (core.length && !base) ||
    extra == null ||
    !Number.isSafeInteger(extra) ||
    (site && extra <= 0)
  )
    return;
  return {
    base: base?.code,
    site,
    monthly: (base?.amount ?? 0) + extra,
  };
}

// Money is in paise. Use a measured time saving, never a presumed sales uplift.
export function valueOfTime(
  cost: number,
  minutes: number,
  days: number,
  hourly: number,
) {
  if (
    ![minutes, days, hourly].every(Number.isSafeInteger) ||
    minutes < 0 ||
    minutes > 1440 ||
    days < 1 ||
    days > 31 ||
    hourly < 1 ||
    hourly > 100000 ||
    !Number.isSafeInteger(cost) ||
    cost <= 0
  )
    return;
  const monthlyMinutes = minutes * days;
  const value = Math.round((monthlyMinutes * hourly * 100) / 60);
  return {
    monthlyMinutes,
    value,
    net: value - cost,
    minutesToCover: Math.ceil((cost * 60) / (days * hourly * 100)),
  };
}
