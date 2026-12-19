// Units used across the ERP core.
// Money: integer paise. Quantity: integer milli-units (1 piece = 1000, 1.25 m = 1250).
// Rates: basis points (5% = 500). Nothing here ever uses floating point for value.

export class ErpError extends Error {
  constructor(
    readonly code: string,
    readonly detail: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

export const UNIT = 1000;

export function int(value: number, what: string, min = 0): number {
  if (!Number.isSafeInteger(value) || value < min)
    throw new ErpError('INVALID_' + what.toUpperCase(), { value });
  return value;
}

// Round-half-away-from-zero of a*b/c using BigInt, exact for any safe integers.
export function mulDiv(a: number, b: number, c: number): number {
  if (c === 0) throw new ErpError('DIVIDE_BY_ZERO');
  const n = BigInt(a) * BigInt(b),
    d = BigInt(c);
  const sign = n < 0n !== d < 0n ? -1n : 1n;
  const an = n < 0n ? -n : n,
    ad = d < 0n ? -d : d;
  const q = (an * 2n + ad) / (ad * 2n);
  const out = Number(sign * q);
  if (!Number.isSafeInteger(out)) throw new ErpError('OVERFLOW');
  return out === 0 ? 0 : out;
}

export function ceilDiv(a: number, b: number): number {
  if (b <= 0) throw new ErpError('DIVIDE_BY_ZERO');
  return Number((BigInt(a) + BigInt(b) - 1n) / BigInt(b));
}

// Split `total` across `weights` so the parts sum exactly to `total`
// (largest-remainder method; ties go to the earlier line).
export function apportion(total: number, weights: readonly number[]): number[] {
  int(total, 'total');
  weights.forEach((w) => int(w, 'weight'));
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum === 0) {
    if (total === 0) return weights.map(() => 0);
    throw new ErpError('NOTHING_TO_APPORTION');
  }
  const exact = weights.map((w) => (BigInt(total) * BigInt(w)) % BigInt(sum));
  const parts = weights.map((w) =>
    Number((BigInt(total) * BigInt(w)) / BigInt(sum)),
  );
  let left = total - parts.reduce((a, b) => a + b, 0);
  const order = exact
    .map((r, i) => ({ r, i }))
    .sort((x, y) => (x.r === y.r ? x.i - y.i : x.r > y.r ? -1 : 1));
  for (const { i } of order) {
    if (left === 0) break;
    parts[i] = (parts[i] ?? 0) + 1;
    left--;
  }
  return parts;
}

export function isoDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value)))
    throw new ErpError('INVALID_DATE', { value });
  return value;
}

export function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(isoDate(to)) - Date.parse(isoDate(from))) / 86_400_000,
  );
}
