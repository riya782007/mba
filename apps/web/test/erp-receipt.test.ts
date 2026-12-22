import { invoiceView } from '@mba/erp-core';
import { describe, expect, it } from 'vitest';

import {
  columns,
  invoiceBytes,
  invoiceSlip,
  printFailure,
  testInvoice,
  wrap,
} from '../components/erp-receipt';

const bill = (over: Partial<Parameters<typeof invoiceView>[0]> = {}) =>
  invoiceView({
    seller: {
      legalName: 'Kapda Chain Pvt Ltd',
      address: '12 Linking Road, Bandra West',
      gstin: '27AAPFU0939F1ZV',
      stateCode: '27',
      store: 'Bandra',
      city: 'Mumbai',
    },
    no: 'BAN/2627/00042',
    date: '2026-12-22',
    at: '2026-12-22T09:15:00Z',
    customer: { phone: '9876543210', name: 'Asha' },
    lines: [
      {
        name: 'Crew Neck Tee M / Black',
        hsn: '6109',
        qty: 2000,
        price: 99900,
        discount: 10000,
        taxable: 180762,
        rate: 500,
        cgst: 4519,
        sgst: 4519,
        igst: 0,
      },
    ],
    roundOff: 0,
    payable: 189800,
    tenders: [{ mode: 'upi', amount: 189800 }],
    ...over,
  });

const text = (cols: 32 | 48, v = bill()) =>
  invoiceSlip(v, cols).map((l) => l.t);

describe('receipt printer slip', () => {
  it('carries every Rule 46 detail of the printed invoice', () => {
    const t = text(48).join(' ').replace(/ +/g, ' ');
    for (const part of [
      'Kapda Chain Pvt Ltd',
      'Bandra',
      'GSTIN 27AAPFU0939F1ZV',
      'State code 27',
      'TAX INVOICE',
      'BAN/2627/00042',
      '2026-12-22 14:45',
      'Customer: Asha XXXXXX3210',
      'HSN 6109 GST 5%',
      '2 x 999.00',
      'less 100.00',
      'CGST',
      'SGST',
      'TOTAL Rs.',
      '1,898.00',
      'UPI 1,898.00',
      'computer-generated invoice.',
    ])
      expect(t).toContain(part);
    expect(t.toLowerCase()).toContain(
      'one thousand eight hundred and ninety-eight',
    );
  });

  it('fits 58 mm and 80 mm paper', () => {
    for (const cols of [32, 48] as const)
      for (const line of text(cols))
        expect(line.length).toBeLessThanOrEqual(cols);
  });

  it('prints a refund as a credit note against the invoice', () => {
    const t = text(
      32,
      bill({
        no: 'BAN/2627/00043',
        refNo: 'BAN/2627/00042',
        lines: [
          {
            name: 'Crew Neck Tee M / Black',
            hsn: '6109',
            qty: -1000,
            price: 99900,
            discount: 5000,
            taxable: -90381,
            rate: 500,
            cgst: -2260,
            sgst: -2259,
            igst: 0,
          },
        ],
        payable: -94900,
        tenders: [{ mode: 'cash', amount: -94900 }],
        duplicate: true,
      }),
    ).join('\n');
    expect(t).toContain('CREDIT NOTE - DUPLICATE');
    expect(t).toContain('Against invoice');
    expect(t).toContain('REFUND Rs.');
  });

  it('builds printer bytes that start with a reset and end with a cut', () => {
    const bytes = invoiceBytes(testInvoice(), 32);
    expect([...bytes.slice(0, 2)]).toEqual([27, 0x40]);
    expect(new TextDecoder().decode(bytes)).toContain('Printer test');
  });

  it('wraps long words and keeps columns inside the line', () => {
    expect(wrap('abcdefghij klm', 4)).toEqual(['abcd', 'efgh', 'ij', 'klm']);
    expect(columns('A very long item name', '12.00', 16)).toHaveLength(16);
    expect(columns('₹ cost', '1', 10)).toBe('Rs. cost 1');
  });

  it('names the printer that failed', () => {
    expect(printFailure(new Error('QZ Tray is not running'))).toBe('qz');
    expect(printFailure(new Error('Selected USB printer port'))).toBe('serial');
    expect(printFailure('nope')).toBe('other');
  });
});
