import { multiplyByRatio } from '@mba/money';
function check(n: number, min = 0) {
  if (!Number.isSafeInteger(n) || n < min || n > 999999999)
    throw new RangeError('INVALID_PRICE');
  return n;
}
export function perPiece(cost: number, pack: number) {
  return Number(
    multiplyByRatio(
      { currency: 'INR', amountMinor: BigInt(check(cost)) },
      1n,
      BigInt(check(pack, 1)),
    ).amountMinor,
  );
}
export function price(
  cost: number,
  pack: number,
  margin: number | null,
  explicit?: number,
) {
  if (explicit !== undefined) return check(explicit, 1);
  if (margin === null || check(margin) > 1000)
    throw new RangeError('MARGIN_REQUIRED');
  const n = BigInt(check(cost, 1)) * BigInt(100 + margin),
    d = 100n * BigInt(check(pack, 1));
  const step = n < 2000n * d ? 20n : 200n;
  return check(Number(((n + d * step - 1n) / (d * step)) * step), 1);
}
// Compact representation of equal-weight largest-remainder allocation. The
// first extra pieces receive one more paise. Never fan out by piece count.
export function allocation(total: number, pieces: number) {
  if (!Number.isSafeInteger(total) || total < 0)
    throw new RangeError('INVALID_TOTAL');
  const amount = BigInt(total),
    n = BigInt(check(pieces, 1));
  return { base: Number(amount / n), extra: Number(amount % n) };
}
function validateKey(key: string) {
  if (!/^[A-Z]{10}$/.test(key) || new Set(key).size !== 10)
    throw new RangeError('INVALID_KEY');
}
export function encodeCost(paise: number, key: string) {
  validateKey(key);
  return String(check(paise))
    .padStart(3, '0')
    .replace(/\d/g, (d) => key.charAt(Number(d)));
}
/** The cost printed on a label: in paise, or in whole rupees when the shop's old labels did that. */
export function encodeLabelCost(
  paise: number,
  key: string,
  unit: 'paise' | 'rupees' = 'paise',
) {
  return encodeCost(
    unit === 'rupees' ? Math.max(1, Math.round(check(paise) / 100)) : paise,
    key,
  );
}
export function decodeCost(code: string, key: string) {
  validateKey(key);
  if (!/^[A-Z]{3,9}$/.test(code) || [...code].some((c) => !key.includes(c)))
    throw new RangeError('INVALID_CODE');
  return Number([...code].map((c) => key.indexOf(c)).join(''));
}
export * from './catalogue';
export * from './inventory';
export * from './search';
