import { describe, expect, it } from 'vitest';

import {
  computePrices,
  DEFAULT_FORMULA,
  formatPaise,
  isValidPriceSet,
  parseRupeeSearch,
  priceProduct,
  type PricingFormula,
} from '../src/catalogue';

const F: PricingFormula = DEFAULT_FORMULA;

describe('computePrices', () => {
  it('computes wholesale/retail/mrp from base wholesale (₹150 base)', () => {
    const p = computePrices(15000, {
      ...F,
      retailEnding: false,
      mrpEnding: false,
    }); // ₹150 in paise
    expect(p.wholesaleRate).toBe(16500); // 150 * 1.10 = 165
    expect(p.retailPrice).toBe(33000); // 150 * 2.2 = 330
    expect(p.mrp).toBe(41300); // 150 * 2.75 = 412.5 -> round to ₹413 (41300)
  });

  it('rounds to the configured granularity (nearest rupee by default)', () => {
    const p = computePrices(12345, F); // ₹123.45
    expect(p.retailPrice % 100).toBe(0);
    expect(p.mrp % 100).toBe(0);
    expect(p.wholesaleRate % 100).toBe(0);
  });

  it('recomputes when the formula changes (one formula re-prices)', () => {
    const cheap = computePrices(15000, { ...F, retailMultiplier: 2.0 });
    const rich = computePrices(15000, { ...F, retailMultiplier: 3.0 });
    expect(rich.retailPrice).toBeGreaterThan(cheap.retailPrice);
  });
});

describe('isValidPriceSet', () => {
  it('accepts a normal set', () => {
    expect(isValidPriceSet(computePrices(15000, F))).toBe(true);
  });
  it('rejects non-positive base', () => {
    expect(priceProduct(0, F).valid).toBe(false);
    expect(priceProduct(-500, F).valid).toBe(false);
  });
  it('rejects NaN / non-finite base', () => {
    expect(priceProduct(NaN, F).valid).toBe(false);
  });
  it('rejects retail above MRP', () => {
    expect(
      isValidPriceSet({ wholesaleRate: 100, retailPrice: 500, mrp: 400 }),
    ).toBe(false);
  });
  it('rejects wholesale >= retail', () => {
    expect(
      isValidPriceSet({ wholesaleRate: 400, retailPrice: 400, mrp: 600 }),
    ).toBe(false);
  });
});

describe('formatPaise', () => {
  it('formats paise to rupees with Indian grouping', () => {
    expect(formatPaise(150000)).toBe('₹1,500');
    expect(formatPaise(NaN)).toBe('—');
  });
});

describe('parseRupeeSearch', () => {
  it('parses plain rupees, currency prefixes, commas and paise decimals', () => {
    expect(parseRupeeSearch('900')).toBe(90000);
    expect(parseRupeeSearch('₹929')).toBe(92900);
    expect(parseRupeeSearch('Rs 1,200')).toBe(120000);
    expect(parseRupeeSearch('900.50')).toBe(90050);
    expect(parseRupeeSearch('900/-')).toBe(90000);
  });
  it('rejects names, invoices and phone numbers', () => {
    expect(parseRupeeSearch('Priya')).toBeNull();
    expect(parseRupeeSearch('YJI/2026-27/0398')).toBeNull();
    expect(parseRupeeSearch('9876543210')).toBeNull();
    expect(parseRupeeSearch('')).toBeNull();
    expect(parseRupeeSearch('0')).toBeNull();
  });
});
it('uses the pinned source endings by default and preserves fractional build-up stages', () => {
  expect(computePrices(15000, DEFAULT_FORMULA)).toEqual({
    wholesaleRate: 16500,
    retailPrice: 33900,
    mrp: 41500,
  });
  expect(computePrices(15000, { ...F, useBuildup: true })).toEqual({
    wholesaleRate: 15000,
    retailPrice: 26900,
    mrp: 32500,
  });
  expect(
    computePrices(19900, { ...F, retailMultiplier: 1, mrpMultiplier: 0.5 }).mrp,
  ).toBe(20000);
  expect(() => computePrices(10000, { ...F, roundToPaise: 0 })).toThrow();
  expect(() => computePrices(Number.MAX_SAFE_INTEGER, F)).toThrow();
});
