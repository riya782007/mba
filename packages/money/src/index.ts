import { z } from 'zod';

// ISO 4217 List One (minor units), maintained by SIX:
// https://www.six-group.com/en/products-services/financial-information/data-standards.html
const currencySchema = z.enum(['INR', 'USD', 'JPY']);
export type CurrencyCode = z.infer<typeof currencySchema>;
const minorDigits: Record<CurrencyCode, number> = { INR: 2, USD: 2, JPY: 0 };

type MoneyErrorCode =
  | 'CURRENCY_MISMATCH'
  | 'EMPTY_SUM'
  | 'ZERO_DENOMINATOR'
  | 'INVALID_RATIOS'
  | 'UNKNOWN_CURRENCY'
  | 'INVALID_MONEY_INPUT';

export class MoneyError extends RangeError {
  constructor(readonly code: MoneyErrorCode) {
    super(code);
  }
}

export interface Money {
  readonly amountMinor: bigint;
  readonly currency: CurrencyCode;
}

export const moneyJsonSchema = z.strictObject({
  amountMinor: z.string().regex(/^(?:0|-?[1-9][0-9]*)$/),
  currency: currencySchema,
});
export type MoneyJson = z.infer<typeof moneyJsonSchema>;

export function serializeMoney(value: Money): MoneyJson {
  return {
    amountMinor: value.amountMinor.toString(),
    currency: value.currency,
  };
}

export function deserializeMoney(input: unknown): Money {
  const { amountMinor, currency } = moneyJsonSchema.parse(input);
  return { amountMinor: BigInt(amountMinor), currency };
}

function requireSameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) throw new MoneyError('CURRENCY_MISMATCH');
}

export function add(a: Money, b: Money): Money {
  requireSameCurrency(a, b);
  return { amountMinor: a.amountMinor + b.amountMinor, currency: a.currency };
}

export function negate(value: Money): Money {
  return { amountMinor: -value.amountMinor, currency: value.currency };
}

export function subtract(a: Money, b: Money): Money {
  return add(a, negate(b));
}

function compareIntegers(a: bigint, b: bigint): -1 | 0 | 1 {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

export function compare(a: Money, b: Money): -1 | 0 | 1 {
  requireSameCurrency(a, b);
  return compareIntegers(a.amountMinor, b.amountMinor);
}

export function isZero(value: Money): boolean {
  return value.amountMinor === 0n;
}

/** An empty list has no currency and raises EMPTY_SUM. */
export function sum(values: readonly Money[]): Money {
  const first = values[0];
  if (!first) throw new MoneyError('EMPTY_SUM');
  return values.reduce(add, { amountMinor: 0n, currency: first.currency });
}

function abs(value: bigint): bigint {
  return value < 0n ? -value : value;
}

/** Rounds once to the nearest minor unit, with exact half units rounded away from zero. */
export function multiplyByRatio(
  value: Money,
  numerator: bigint,
  denominator: bigint,
): Money {
  if (denominator === 0n) throw new MoneyError('ZERO_DENOMINATOR');
  const scaled =
    value.amountMinor * (denominator < 0n ? -numerator : numerator);
  const divisor = abs(denominator);
  const magnitude = abs(scaled);
  const roundUp = 2n * (magnitude % divisor) >= divisor;
  const rounded = magnitude / divisor + (roundUp ? 1n : 0n);
  return {
    amountMinor: scaled < 0n ? -rounded : rounded,
    currency: value.currency,
  };
}

/** Apply a whole-number percentage. For 2.5%, use multiplyByRatio(value, 25n, 1000n). */
export function percentOf(value: Money, wholePercent: bigint): Money {
  return multiplyByRatio(value, wholePercent, 100n);
}

/** Weights must be nonnegative integers with a positive sum. */
export function allocate(value: Money, ratios: readonly bigint[]): Money[] {
  const total = ratios.reduce((previous, weight) => previous + weight, 0n);
  if (total === 0n || ratios.some((weight) => weight < 0n))
    throw new MoneyError('INVALID_RATIOS');
  const magnitude = abs(value.amountMinor);
  const shares = ratios.map((weight) => {
    const weighted = magnitude * weight;
    return { units: weighted / total, remainder: weighted % total };
  });

  // Stable sort breaks remainder ties by original input order. Each leftover
  // minor unit belongs to a different share; zero weights never receive one.
  let remaining =
    magnitude - shares.reduce((previous, share) => previous + share.units, 0n);
  for (const share of [...shares].sort((a, b) =>
    compareIntegers(b.remainder, a.remainder),
  )) {
    if (remaining === 0n) break;
    share.units += 1n;
    remaining -= 1n;
  }
  return shares.map(({ units }) => ({
    amountMinor: value.amountMinor < 0n ? -units : units,
    currency: value.currency,
  }));
}

export function parse(input: string, currencyCode: string): Money {
  const currencyResult = currencySchema.safeParse(currencyCode);
  if (!currencyResult.success) throw new MoneyError('UNKNOWN_CURRENCY');
  const currency = currencyResult.data;
  // Decimal input is plain ASCII or en-IN grouping, independent of display locale.
  const pattern =
    /^(-?)([0-9]+|[1-9][0-9]?(?:,[0-9]{2})*,[0-9]{3})(?:\.([0-9]+))?$/;
  const text = z.string().safeParse(input);
  if (!text.success) throw new MoneyError('INVALID_MONEY_INPUT');
  const match = pattern.exec(text.data);
  const whole = match?.[2];
  if (whole === undefined) throw new MoneyError('INVALID_MONEY_INPUT');
  const fraction = match?.[3] ?? '';
  const digits = minorDigits[currency];
  if (fraction.length > digits) throw new MoneyError('INVALID_MONEY_INPUT');
  const amount = BigInt(
    whole.replaceAll(',', '') + fraction.padEnd(digits, '0'),
  );
  return { amountMinor: match?.[1] === '-' ? -amount : amount, currency };
}

export function format(value: Money, locale = 'en-IN'): string {
  const digits = minorDigits[value.currency];
  const formatter = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: value.currency,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  if (!digits) return formatter.format(value.amountMinor);
  const scale = 10n ** BigInt(digits);
  const whole = value.amountMinor / scale;
  // BigInt has no negative zero. Use the locale's negative pattern for a
  // negative subunit value, substituting its localized zero integer below.
  const negativeSubunit = whole === 0n && value.amountMinor < 0n;
  const localizedZero = new Intl.NumberFormat(locale).format(0n);
  const fraction = new Intl.NumberFormat(locale, {
    useGrouping: false,
    minimumIntegerDigits: digits,
  }).format(abs(value.amountMinor % scale));
  return formatter
    .formatToParts(negativeSubunit ? -1n : whole)
    .map((part) => {
      if (part.type === 'fraction') return fraction;
      if (negativeSubunit && part.type === 'integer') return localizedZero;
      return part.value;
    })
    .join('');
}
