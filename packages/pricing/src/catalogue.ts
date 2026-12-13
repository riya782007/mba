import { multiplyByRatio } from '@mba/money';

// Source defaults at Yogendra 493afea. The entered base is independent of cost.
export const DEFAULT_FORMULA = {
  wholesaleMarkupPct: 10,
  retailMultiplier: 2.2,
  mrpMultiplier: 2.75,
  roundToPaise: 100,
  useBuildup: false,
  shippingPct: 10,
  packingFlat: 2500,
  promotionFlat: 2500,
  resellerPct: 15,
  customerDiscountPct: 5,
  mrpPct: 25,
  retailEnding: true,
  mrpEnding: true,
};
export type PricingFormula = typeof DEFAULT_FORMULA;
export type PriceSet = {
  wholesaleRate: number;
  retailPrice: number;
  mrp: number;
};
function integer(n: number, min = 0) {
  if (!Number.isSafeInteger(n) || n < min)
    throw new RangeError('INVALID_PRICE');
  return BigInt(n);
}
function scaled(n: number) {
  if (!/^\d+(\.\d{1,2})?$/.test(String(n)))
    throw new RangeError('INVALID_RATIO');
  const [units = '0', fraction = ''] = String(n).split('.');
  return BigInt(units) * 100n + BigInt(fraction.padEnd(2, '0'));
}
function rounded(n: bigint, d: bigint, step: bigint) {
  return (
    multiplyByRatio({ currency: 'INR', amountMinor: n }, 1n, d * step)
      .amountMinor * step
  );
}
function result(n: bigint) {
  if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('PRICE_LIMIT');
  return Number(n);
}
export function stages(base: number, f: PricingFormula) {
  const b = integer(base, 1),
    step = integer(f.roundToPaise, 1);
  const factor = (pct: number) => 10000n + scaled(pct);
  const delivered = b * factor(f.shippingPct);
  const packed = delivered + 10000n * integer(f.packingFlat);
  const promoted = packed + 10000n * integer(f.promotionFlat);
  const reseller = promoted * factor(f.resellerPct);
  const raw = f.useBuildup
    ? reseller * factor(f.customerDiscountPct)
    : b * scaled(f.retailMultiplier);
  const denominator = f.useBuildup ? 10000n ** 3n : 100n;
  const list = f.useBuildup
    ? raw * factor(f.mrpPct)
    : b * scaled(f.mrpMultiplier);
  const divisor = f.useBuildup ? denominator * 10000n : 100n;
  const wholesale = rounded(
    b * (f.useBuildup ? 10000n : factor(f.wholesaleMarkupPct)),
    10000n,
    step,
  );
  const retail = f.retailEnding
    ? (rounded(raw, denominator, 100n) / 1000n) * 1000n + 900n
    : rounded(raw, denominator, step);
  const mrp = rounded(list, divisor, f.mrpEnding ? 500n : step);
  return {
    prices: {
      wholesaleRate: result(wholesale),
      retailPrice: result(retail),
      mrp: result(
        f.mrpEnding && mrp < retail ? ((retail + 499n) / 500n) * 500n : mrp,
      ),
    },
    breakdown: [delivered, packed, promoted, reseller, raw, list].map((n, i) =>
      result(
        rounded(
          n,
          [10000n, 10000n, 10000n, 100000000n, denominator, divisor][i] ??
            divisor,
          1n,
        ),
      ),
    ),
  };
}
export function computePrices(base: number, f: PricingFormula) {
  return stages(base, f).prices;
}
export function isValidPriceSet(p: PriceSet) {
  return (
    Object.values(p).every((n) => Number.isSafeInteger(n) && n > 0) &&
    p.wholesaleRate < p.retailPrice &&
    p.retailPrice <= p.mrp
  );
}
export function priceProduct(base: number, f: PricingFormula) {
  const prices =
    Number.isSafeInteger(base) && base > 0
      ? computePrices(base, f)
      : { wholesaleRate: 0, retailPrice: 0, mrp: 0 };
  return { prices, valid: isValidPriceSet(prices) };
}
export type PriceTier = 'wholesale' | 'retail' | 'mrp';

export type PriceOverrides = {
  wholesale?: number | null; // paise
  retail?: number | null; // paise
  mrp?: number | null; // paise
};

/** Pull a PriceOverrides out of a DB row (products/variants) with *_override columns. */
export function overridesOf(
  row:
    | {
        wholesale_override?: number | null;
        retail_override?: number | null;
        mrp_override?: number | null;
      }
    | null
    | undefined,
): PriceOverrides {
  return {
    wholesale: row?.wholesale_override ?? null,
    retail: row?.retail_override ?? null,
    mrp: row?.mrp_override ?? null,
  };
}

function firstPositive(
  ...vals: (number | null | undefined)[]
): number | undefined {
  for (const v of vals)
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v;
  return undefined;
}

/**
 * Resolve the effective price set, applying override layers in priority order
 * (highest priority first), falling back to the formula-computed value per tier.
 *
 *   resolvePrices(base, formula, variantOverrides, productOverrides)
 *
 * Each layer may set any subset of tiers; a tier with no override anywhere uses
 * the formula. Pure & deterministic.
 */
export function resolvePrices(
  baseWholesalePaise: number,
  formula: PricingFormula,
  ...layers: (PriceOverrides | null | undefined)[]
): PriceSet {
  const computed = computePrices(baseWholesalePaise, formula);
  return {
    wholesaleRate:
      firstPositive(...layers.map((l) => l?.wholesale)) ??
      computed.wholesaleRate,
    retailPrice:
      firstPositive(...layers.map((l) => l?.retail)) ?? computed.retailPrice,
    mrp: firstPositive(...layers.map((l) => l?.mrp)) ?? computed.mrp,
  };
}

/** Read one tier out of a resolved price set. */
export function priceForTier(p: PriceSet, tier: PriceTier): number {
  return tier === 'wholesale'
    ? p.wholesaleRate
    : tier === 'retail'
      ? p.retailPrice
      : p.mrp;
}

/** Which tier a given customer type pays. Wholesale buyers → wholesale; everyone else → retail. */
export function tierForCustomer(customerType?: string | null): PriceTier {
  return customerType === 'wholesale' ? 'wholesale' : 'retail';
}

/** Format paise as an Indian-rupee display string. Display-only. */
export function formatPaise(paise: number): string {
  if (!Number.isFinite(paise)) return '—';
  const rupees = paise / 100;
  return (
    '₹' +
    rupees.toLocaleString('en-IN', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    })
  );
}

/**
 * Parse a sales-register search term as rupees and return integer paise.
 * Accepts 900, 900.00, ₹900, Rs 900, 1,200, 900/-.
 * Returns null for names, invoice codes, and 8+ digit phone numbers.
 */
export function parseRupeeSearch(
  raw: string | null | undefined,
): number | null {
  const t = String(raw ?? '').trim();
  if (!t) return null;
  let s = t
    .replace(/^(rs\.?|inr)\s*/i, '')
    .replace(/^₹\s*/, '')
    .replace(/\s*\/-?\s*$/, '');
  s = s.replace(/,/g, '').replace(/\s+/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const whole = s.split('.')[0] ?? s;
  if (whole.length >= 8) return null;
  const rupees = Number(s);
  if (!Number.isFinite(rupees) || rupees <= 0) return null;
  return Number(whole) * 100 + Number((s.split('.')[1] ?? '').padEnd(2, '0'));
}
