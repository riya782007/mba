import { describe, expect, it } from 'vitest';

import {
  checkCounterCode,
  checkCounterPrefix,
  counterDocNo,
  counterGaps,
  counterSeqWidth,
  financialYearShort,
  nextCounterSeq,
  priceCounterBill,
  promotionsOn,
  suggestCounterPrefix,
} from '../src/counter';
import { priceBill, roundBill } from '../src/pos';

describe('offline counter numbering', () => {
  it('uses the Indian financial year', () => {
    expect(financialYearShort('2026-04-01')).toBe('26');
    expect(financialYearShort('2027-03-31')).toBe('26');
    expect(financialYearShort('2027-04-01')).toBe('27');
    expect(financialYearShort('2100-01-15')).toBe('99');
    expect(() => financialYearShort('2026-13-01')).toThrow();
  });

  it('fills sixteen characters', () => {
    expect(counterDocNo('MUM1C1', '2026-12-20', 1)).toBe('MUM1C1/26/000001');
    expect(counterDocNo('AB', '2026-12-20', 42)).toBe('AB/26/0000000042');
    expect(counterDocNo('MUM01C1', '2027-05-01', 12345)).toBe(
      'MUM01C1/27/12345',
    );
    for (const p of ['AB', 'MUM1C1', 'MUM01C1'])
      expect(counterDocNo(p, '2026-12-20', 7)).toHaveLength(16);
    expect(counterSeqWidth('MUM01C1')).toBe(5);
    expect(() => counterDocNo('MUM01C1', '2026-12-20', 100_000)).toThrow(
      'COUNTER_SERIES_EXHAUSTED',
    );
    expect(() => counterDocNo('MUM1C1', '2026-12-20', 0)).toThrow();
  });

  it('checks codes and prefixes', () => {
    expect(checkCounterCode('C1')).toBe('C1');
    expect(() => checkCounterCode('c1')).toThrow('INVALID_COUNTER_CODE');
    expect(() => checkCounterCode('C123')).toThrow('INVALID_COUNTER_CODE');
    expect(checkCounterPrefix('S12C2')).toBe('S12C2');
    expect(() => checkCounterPrefix('S')).toThrow('INVALID_COUNTER_PREFIX');
    expect(() => checkCounterPrefix('S12-C2')).toThrow(
      'INVALID_COUNTER_PREFIX',
    );
    expect(suggestCounterPrefix('MUM-01', 'C1')).toBe('MUM01C1');
    expect(suggestCounterPrefix('andheri-west', 'C12')).toBe('ANDHC12');
    expect(() => suggestCounterPrefix('-', 'C')).toThrow(
      'INVALID_COUNTER_PREFIX',
    );
  });

  it('starts each financial year again and finds gaps', () => {
    const used = [
      { date: '2026-12-19', seq: 4 },
      { date: '2026-12-20', seq: 6 },
      { date: '2026-03-31', seq: 90 },
    ];
    expect(nextCounterSeq(used, '2026-12-21')).toBe(7);
    expect(nextCounterSeq(used, '2027-04-01')).toBe(1);
    expect(nextCounterSeq([], '2026-12-21')).toBe(1);
    expect(counterGaps([1, 2, 4, 7])).toEqual([3, 5, 6]);
    expect(counterGaps([])).toEqual([]);
  });

  it('prices a bill exactly as the server does', () => {
    const lines = [
      {
        id: '0',
        article: 'TEE',
        hsn: '6109',
        mrp: 99_900,
        price: 89_900,
        qty: 2000,
      },
      {
        id: '1',
        article: 'JEAN',
        hsn: '6203',
        mrp: 249_900,
        price: 249_900,
        qty: 1000,
      },
    ];
    const promotions = [
      {
        id: 'p1',
        basis: 'net' as const,
        buyPool: new Set(['TEE']),
        slabs: [{ min: 2, benefit: { kind: 'percent' as const, bp: 1000 } }],
      },
    ];
    const got = priceCounterBill(lines, {
      date: '2026-12-20',
      promotions,
      manualBp: 500,
      maxManualBp: 1000,
      roundTo: 'rupee',
    });
    const server = priceBill(lines, {
      date: '2026-12-20',
      promotions,
      manualBp: 500,
      maxManualBp: 1000,
    });
    expect(got.net).toBe(server.net);
    expect(got.payable).toBe(roundBill(server.net, 'rupee'));
    expect(got.net + got.roundOff).toBe(got.payable);
    expect(got.promotions[0]?.id).toBe('p1');
    expect(() =>
      priceCounterBill(lines, {
        date: '2026-12-20',
        promotions: [],
        manualBp: 2000,
        maxManualBp: 1000,
        roundTo: 'paise',
      }),
    ).toThrow('MANUAL_DISCOUNT_ABOVE_LIMIT');
  });

  it('turns stored offers into pricing rules for a date', () => {
    const stored = [
      {
        id: 'a',
        basis: 'mrp' as const,
        buy: ['TEE'],
        get: null,
        slabs: [{ min: 1, percentBp: 1000 }],
        from: '2026-12-01',
        to: '2026-12-31',
      },
      {
        id: 'b',
        basis: 'net' as const,
        buy: ['TEE'],
        get: ['CAP'],
        slabs: [{ min: 2, max: 9, amount: 5000 }, { min: 10 }],
        from: '2026-12-15',
        to: '2026-12-16',
      },
    ];
    expect(promotionsOn(stored, '2026-12-10').map((p) => p.id)).toEqual(['a']);
    const both = promotionsOn(stored, '2026-12-15');
    expect(both.map((p) => p.id)).toEqual(['a', 'b']);
    expect(both[0]?.slabs[0]?.benefit).toEqual({ kind: 'percent', bp: 1000 });
    expect(both[1]?.getPool?.has('CAP')).toBe(true);
    expect(both[1]?.slabs.map((x) => x.benefit)).toEqual([
      { kind: 'amount', paise: 5000 },
      { kind: 'amount', paise: 0 },
    ]);
  });
});
