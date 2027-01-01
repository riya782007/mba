/* Bill costing (Rungnna, owner 24 Oct): every supplier writes rates their own
   way. One multiplies by 5, another writes a rate to be divided, another takes
   "10% less". Each line's cost = the rate printed on the bill × multiply,
   less %. The printed rate is kept, so the costing can be changed or undone
   and is never applied twice. Amounts are in paise. */

export type Costing = { mult: number; less: number };

export const NO_COSTING: Costing = { mult: 1, less: 0 };

/** A usable costing, or undefined: multiply above 0 up to 1000, less 0–90%. */
export function costing(mult: number, less: number): Costing | undefined {
  if (
    !Number.isFinite(mult) ||
    !Number.isFinite(less) ||
    mult <= 0 ||
    mult > 1000 ||
    less < 0 ||
    less > 90
  )
    return undefined;
  return { mult, less };
}

/** Rungnna's supplier terms: printed rate ÷ divisor, then less %. */
export function fromDivisor(divisor: number, less: number) {
  return divisor > 0 ? costing(1 / divisor, less) : undefined;
}

export const isPlain = (c: Costing) => c.mult === 1 && c.less === 0;

// Convert entered decimals to integer fractions before multiplying. Otherwise
// values such as 25 paise × 0.58 become 14.499999999999998 instead of 14.5.
function fraction(n: number) {
  const [digits = '', power = '0'] = String(n).split('e');
  const places = (digits.split('.')[1]?.length ?? 0) - Number(power);
  return [
    BigInt(digits.replace('.', '')) * 10n ** BigInt(Math.max(0, -places)),
    10n ** BigInt(Math.max(0, places)),
  ] as const;
}

/** Cost in paise from the printed rate in paise, rounded to the nearest paisa. */
export function costFromPrinted(printed: number, c: Costing): number {
  if (!Number.isSafeInteger(printed) || printed <= 0) return printed;
  const [m, md] = fraction(c.mult);
  const [l, ld] = fraction(c.less);
  const divisor = md * ld * 100n;
  const numerator = BigInt(printed) * m * (100n * ld - l);
  return Number((numerator + divisor / 2n) / divisor);
}

/** Rows whose selling price is more than ten times the cost: usually a misread cost. */
export function suspiciousRates(
  rows: { cost?: number; rate?: number }[],
): number[] {
  const out: number[] = [];
  rows.forEach((r, i) => {
    if (r.cost && r.rate && r.cost > 0 && r.rate / r.cost > 10) out.push(i);
  });
  return out;
}
