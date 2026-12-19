import { describe, expect, it } from 'vitest';

import { b2clThreshold, gstr1Section, setOff } from '../src';

describe('GST returns', () => {
  it('puts each invoice in its GSTR-1 table', () => {
    expect(b2clThreshold('2024-07-31')).toBe(25_000_000);
    expect(b2clThreshold('2024-08-01')).toBe(10_000_000);
    const base = { gstin: null, interState: true, date: '2026-12-01' };
    expect(
      gstr1Section({ ...base, gstin: '27AAPFU0939F1ZV', invoiceValue: 1 }),
    ).toBe('b2b');
    expect(gstr1Section({ ...base, invoiceValue: 10_000_001 })).toBe('b2cl');
    expect(gstr1Section({ ...base, invoiceValue: 10_000_000 })).toBe('b2cs');
    expect(
      gstr1Section({ ...base, interState: false, invoiceValue: 90_000_000 }),
    ).toBe('b2cs');
  });

  it('sets off credit in the legal order and never crosses CGST and SGST', () => {
    const r = setOff(
      { igst: 100, cgst: 300, sgst: 300 },
      { igst: 250, cgst: 50, sgst: 400 },
    );
    expect(r.used).toEqual({
      'igst->igst': 100,
      'igst->cgst': 150,
      'cgst->cgst': 50,
      'sgst->sgst': 300,
    });
    expect(r.cash).toEqual({ igst: 0, cgst: 100, sgst: 0 });
    expect(r.carryForward).toEqual({ igst: 0, cgst: 0, sgst: 100 });
    // CGST credit pays IGST once CGST is covered.
    expect(
      setOff({ igst: 80, cgst: 0, sgst: 0 }, { igst: 0, cgst: 100, sgst: 0 })
        .cash.igst,
    ).toBe(0);
  });
});
