import { describe, expect, it } from 'vitest';

import { reconcileLoyalty } from '../src/loyalty-report';

describe('loyalty liability by legal entity', () => {
  it('keeps signed historical amounts when the point value changes', () => {
    const report = reconcileLoyalty(
      {
        opening: { points: '100', value: '5000' },
        earn: { points: '30', value: '3000' },
        redeem: { points: '-15', value: '-750' },
        refund: { points: '5', value: '250' },
        reverse: { points: '-2', value: '-200' },
        expire: { points: '-10', value: '-500' },
      },
      '6800',
    );
    expect(report.closing).toEqual({ points: 108, value: 6800 });
    expect(report.difference).toBe(0);
    expect(report.redeem).toEqual({ points: -15, value: -750 });
  });
  it('keeps opposite differences separate and distinguishes missing books from zero', () => {
    const opening = { points: '1', value: '100' };
    expect(reconcileLoyalty({ opening }, '0').difference).toBe(100);
    expect(reconcileLoyalty({}, '100').difference).toBe(-100);
    expect(reconcileLoyalty({}, null)).toMatchObject({
      opening: { points: 0, value: 0 },
      closing: { points: 0, value: 0 },
      ledger: null,
      difference: null,
    });
  });
  it('refuses unsafe movement, closing, ledger and variance values', () => {
    const max = String(Number.MAX_SAFE_INTEGER);
    const opening = { points: '1', value: max };
    expect(() =>
      reconcileLoyalty({ opening: { points: max + '0', value: '0' } }, null),
    ).toThrow('OVERFLOW');
    expect(() =>
      reconcileLoyalty({ opening, earn: { points: '1', value: '1' } }, null),
    ).toThrow('OVERFLOW');
    expect(() => reconcileLoyalty({}, max + '0')).toThrow('OVERFLOW');
    expect(() => reconcileLoyalty({ opening }, '-1')).toThrow('OVERFLOW');
  });
});
