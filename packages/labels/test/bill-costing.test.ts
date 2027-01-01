import { describe, expect, it } from 'vitest';

import {
  costFromPrinted,
  costing,
  fromDivisor,
  isPlain,
  NO_COSTING,
  suspiciousRates,
} from '../src/bill-costing';

describe('bill costing', () => {
  it('multiplies, then takes the less % off, to the paisa', () => {
    // ₹9.45 printed, ×5, 10% less = ₹42.525 → ₹42.53
    expect(costFromPrinted(945, { mult: 5, less: 10 })).toBe(4253);
    expect(costFromPrinted(945, NO_COSTING)).toBe(945);
    expect(isPlain(NO_COSTING)).toBe(true);
  });

  it('turns a supplier divisor into the same calculation', () => {
    const c = fromDivisor(1.2, 0);
    expect(c).toBeDefined();
    // ₹120 printed ÷ 1.2 = ₹100
    expect(c && costFromPrinted(12000, c)).toBe(10000);
    expect(fromDivisor(0, 5)).toBeUndefined();
  });

  it('rejects impossible terms and leaves bad costs alone', () => {
    expect(costing(0, 0)).toBeUndefined();
    expect(costing(2, 95)).toBeUndefined();
    expect(costing(Number.NaN, 0)).toBeUndefined();
    expect(costFromPrinted(0, { mult: 2, less: 0 })).toBe(0);
  });

  it('flags selling prices over ten times the cost', () => {
    expect(
      suspiciousRates([
        { cost: 945, rate: 1420 },
        { cost: 100, rate: 1200 },
        { rate: 500 },
      ]),
    ).toEqual([1]);
  });
});

it('rounds exact half-paise ties upwards even for decimal supplier terms', () => {
  expect(costFromPrinted(25, { mult: 0.58, less: 0 })).toBe(15);
  expect(costFromPrinted(100, { mult: 1, less: 12.5 })).toBe(88);
});
