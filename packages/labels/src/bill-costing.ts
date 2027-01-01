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

/** Cost in paise from the printed rate in paise, rounded to the nearest paisa. */
export function costFromPrinted(printed: number, c: Costing): number {
  if (!Number.isSafeInteger(printed) || printed <= 0) return printed;
  return Math.round((printed * c.mult * (100 - c.less)) / 100);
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
