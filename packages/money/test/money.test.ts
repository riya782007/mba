import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  add,
  allocate,
  compare,
  deserializeMoney,
  format,
  isZero,
  type Money,
  multiplyByRatio,
  negate,
  parse,
  percentOf,
  serializeMoney,
  subtract,
  sum,
} from '../src';

const inr = (amountMinor: bigint): Money => ({ amountMinor, currency: 'INR' });

describe('minor-unit arithmetic', () => {
  it('preserves arbitrary bigint precision and currency', () => {
    const large = inr(10n ** 28n + 1n);
    expect(subtract(add(large, inr(3n)), inr(3n))).toEqual(large);
    expect(negate(large)).toEqual(inr(-large.amountMinor));
    expect(sum([large, inr(-1n), inr(1n)])).toEqual(large);
    expect(isZero(add(large, negate(large)))).toBe(true);
    expect(compare(large, large)).toBe(0);
    expect(compare(large, inr(0n))).toBe(1);
    expect(compare(inr(-1n), large)).toBe(-1);
  });

  it('rejects currency mixing and an empty sum', () => {
    const usd = parse('2.25', 'USD');
    for (const operation of [add, subtract, compare]) {
      expect(() => operation(inr(100n), usd)).toThrow('CURRENCY_MISMATCH');
    }
    expect(() => sum([usd, inr(0n)])).toThrow('CURRENCY_MISMATCH');
    expect(() => sum([])).toThrow('EMPTY_SUM');
  });

  it.each([
    [1n, 1n, 2n, 1n],
    [-1n, 1n, 2n, -1n],
    [1n, 1n, -2n, -1n],
    [-3n, 1n, -2n, 2n],
    [7n, 1n, 3n, 2n],
    [8n, 1n, 3n, 3n],
    [0n, 1n, 7n, 0n],
    [3n, -3n, 2n, -5n],
  ])(
    'rounds %s times %s/%s to %s minor units',
    (amount, num, den, expected) => {
      expect(multiplyByRatio(inr(amount), num, den)).toEqual(inr(expected));
    },
  );

  it('applies a whole percentage with one final rounding', () => {
    expect(percentOf(inr(205n), 10n)).toEqual(inr(21n));
    expect(percentOf(inr(-205n), 10n)).toEqual(inr(-21n));
    expect(() => multiplyByRatio(inr(2n), 3n, 0n)).toThrow('ZERO_DENOMINATOR');
  });
});

describe('allocation', () => {
  it('uses largest remainders with input-order tie breaking', () => {
    expect(allocate(parse('100', 'INR'), [1n, 1n, 1n])).toEqual(
      [3334n, 3333n, 3333n].map(inr),
    );
    expect(allocate(inr(-2n), [0n, 1n, 3n])).toEqual([0n, -1n, -1n].map(inr));
    expect(allocate(inr(1n), [1n, 3n])).toEqual([0n, 1n].map(inr));
    expect(allocate(inr(0n), [0n, 2n])).toEqual([0n, 0n].map(inr));
  });

  it('rejects ratios that cannot describe a distribution', () => {
    for (const ratios of [[], [0n, 0n], [2n, -1n]]) {
      expect(() => allocate(inr(1n), ratios)).toThrow('INVALID_RATIOS');
    }
  });

  it('conserves signed minor units for arbitrary amounts and weights', () => {
    fc.assert(
      fc.property(
        fc.bigInt(),
        fc
          .array(fc.bigInt({ min: 0n, max: 10n ** 30n }), {
            minLength: 1,
            maxLength: 30,
          })
          .filter((weights) => weights.some((weight) => weight > 0n)),
        (amount, weights) => {
          const parts = allocate(inr(amount), weights);
          expect(parts).toHaveLength(weights.length);
          expect(sum(parts)).toEqual(inr(amount));
          expect(allocate(inr(-amount), weights)).toEqual(parts.map(negate));
        },
      ),
      { numRuns: 500 },
    );
  });
});

describe('decimal input and localized display', () => {
  it('reads grouped and plain decimal text without precision loss', () => {
    expect(parse('12,34,567.50', 'INR')).toEqual(inr(123456750n));
    expect(parse('1234567.5', 'INR')).toEqual(inr(123456750n));
    expect(parse('99999999999999999999999999.01', 'INR')).toEqual(
      inr(9999999999999999999999999901n),
    );
    expect(parse('-0.01', 'INR')).toEqual(inr(-1n));
    expect(parse('1,000', 'JPY')).toEqual({
      amountMinor: 1000n,
      currency: 'JPY',
    });
  });

  it.each([
    '',
    '.50',
    '1.234',
    '1.',
    '1,00',
    '999,999',
    '1,234,567',
    '0,001',
    '1e3',
    'NaN',
    ' 42',
    '1\n',
  ])('rejects ambiguous or malformed input %j', (input) => {
    expect(() => parse(input, 'INR')).toThrow('INVALID_MONEY_INPUT');
  });

  it('rejects a JSON number passed by an untyped caller', () => {
    expect(() => Reflect.apply(parse, undefined, [12.5, 'INR'])).toThrow(
      'INVALID_MONEY_INPUT',
    );
  });

  it('rejects fractional yen and unsupported currencies', () => {
    expect(() => parse('12.0', 'JPY')).toThrow('INVALID_MONEY_INPUT');
    expect(() => parse('9.00', 'XYZ')).toThrow('UNKNOWN_CURRENCY');
  });

  it('formats Indian groups, local separators and amounts below one major unit', () => {
    expect(format(inr(123456750n), 'en-IN')).toBe('₹12,34,567.50');
    expect(format(inr(-1n))).toBe('-₹0.01');
    expect(format(inr(900719925474099301n), 'en-US')).toBe(
      '₹9,007,199,254,740,993.01',
    );
    expect(format(parse('1250', 'JPY'), 'en-US')).toBe('¥1,250');
    expect(format(parse('1.02', 'USD'), 'de-DE')).toMatch(/^1,02\s\$$/);
  });
});

describe('JSON transport', () => {
  it('roundtrips a signed decimal-integer string exactly', () => {
    const value = inr(-(2n ** 130n));
    const dto = serializeMoney(value);
    expect(dto).toEqual({
      amountMinor: value.amountMinor.toString(),
      currency: 'INR',
    });
    expect(deserializeMoney(JSON.parse(JSON.stringify(dto)))).toEqual(value);
  });

  it.each([
    { amountMinor: 0, currency: 'INR' },
    { amountMinor: '2.0', currency: 'USD' },
    { amountMinor: '001', currency: 'JPY' },
    { amountMinor: '-0', currency: 'INR' },
    { amountMinor: '100', currency: 'XYZ' },
    { amountMinor: '123\n', currency: 'INR' },
    null,
  ])('rejects invalid wire formats', (dto) => {
    expect(() => deserializeMoney(dto)).toThrow();
  });
});
