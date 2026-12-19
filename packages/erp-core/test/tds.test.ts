import { describe, expect, it } from 'vitest';

import {
  panFromGstin,
  parseQuarter,
  quarterDates,
  tdsDepositDue,
  type TdsEntry,
  tdsReturn,
} from '../src';

describe('TDS return', () => {
  it('reads a quarter of the financial year', () => {
    expect(parseQuarter('2026-27 Q3')).toEqual({ fiscalYear: '2026-27', q: 3 });
    for (const bad of ['2026-28 Q1', '2026-27 Q5', '2026 Q1'])
      expect(() => parseQuarter(bad)).toThrow('INVALID_QUARTER');
    expect(quarterDates({ fiscalYear: '2026-27', q: 1 })).toEqual({
      from: '2026-04-01',
      to: '2026-06-30',
      returnDue: '2026-07-31',
    });
    expect(quarterDates({ fiscalYear: '2026-27', q: 2 })).toMatchObject({
      to: '2026-09-30',
      returnDue: '2026-10-31',
    });
    expect(quarterDates({ fiscalYear: '2026-27', q: 3 })).toEqual({
      from: '2026-10-01',
      to: '2026-12-31',
      returnDue: '2027-01-31',
    });
    expect(quarterDates({ fiscalYear: '2027-28', q: 4 })).toEqual({
      from: '2028-01-01',
      to: '2028-03-31',
      returnDue: '2028-05-31',
    });
  });

  it('dates the deposit: 7th of next month, 30 April for March', () => {
    expect(tdsDepositDue('2026-11-30')).toBe('2026-12-07');
    expect(tdsDepositDue('2026-12-01')).toBe('2027-01-07');
    expect(tdsDepositDue('2027-03-31')).toBe('2027-04-30');
    expect(() => tdsDepositDue('2027-02-30x')).toThrow('INVALID_DATE');
  });

  it('takes PAN from the GSTIN', () => {
    expect(panFromGstin('27AAPFU0939F1ZV')).toBe('AAPFU0939F');
    expect(panFromGstin(null)).toBeNull();
    expect(panFromGstin('27AAPFU09391F1Z')).toBeNull();
  });

  it('builds deductee rows, monthly deposits and section totals', () => {
    const e = (x: Partial<TdsEntry>): TdsEntry => ({
      kind: 'bill',
      date: '2026-11-10',
      vendor: 'V1',
      gstin: '27AAPFU0939F1ZV',
      section: '194C',
      amount: 1_000_000,
      tds: 10_000,
      ...x,
    });
    const r = tdsReturn([
      e({}),
      e({
        date: '2026-12-02',
        vendor: 'V2',
        gstin: null,
        amount: 500_000,
        tds: 5_000,
      }),
      e({
        kind: 'debit_note',
        date: '2026-11-20',
        amount: 100_000,
        tds: 1_000,
      }),
      e({ date: '2026-11-11', section: '194Q', amount: 2_000_000, tds: 2_000 }),
      e({ date: '2026-11-12', section: null, tds: 100 }),
      e({ date: '2026-11-13', tds: 0 }),
    ]);
    expect(r.rows.map((x) => [x.date, x.tds, x.rateBp, x.notes])).toEqual([
      ['2026-11-10', 10_000, 100, []],
      ['2026-11-11', 2_000, 10, []],
      ['2026-11-12', 100, 1, ['SECTION_MISSING']],
      ['2026-11-20', -1_000, 100, []],
      ['2026-12-02', 5_000, 100, ['PAN_MISSING']],
    ]);
    expect(r.rows[3]?.amount).toBe(-100_000);
    expect(r.months).toEqual([
      {
        month: '2026-11',
        section: '194C',
        deducted: 9_000,
        depositDue: '2026-12-07',
      },
      {
        month: '2026-11',
        section: '194Q',
        deducted: 2_000,
        depositDue: '2026-12-07',
      },
      {
        month: '2026-11',
        section: '—',
        deducted: 100,
        depositDue: '2026-12-07',
      },
      {
        month: '2026-12',
        section: '194C',
        deducted: 5_000,
        depositDue: '2027-01-07',
      },
    ]);
    expect(r.sections).toEqual([
      { section: '194C', amount: 1_400_000, tds: 14_000 },
      { section: '194Q', amount: 2_000_000, tds: 2_000 },
      { section: '—', amount: 1_000_000, tds: 100 },
    ]);
    expect(r.total).toBe(16_100);
    expect(r.flagged).toBe(2);
    expect(tdsReturn([e({ amount: 0, tds: 5 })]).rows[0]?.rateBp).toBe(0);
  });
});
