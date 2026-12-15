import { describe, expect, it } from 'vitest';

import {
  cutterTestJob,
  escpos,
  formatThermalReceipt,
  sanitizeEscposText,
} from '../src/escpos';

describe('Phase D — universal thermal ESC/POS receipt formatter', () => {
  it('sanitizes ₹ and diacritics cleanly when sanitize: true while keeping default strict guard', () => {
    expect(sanitizeEscposText('₹1,250 — Café\nGold')).toBe(
      'Rs.1,250 - Cafe Gold',
    );
    expect(() => escpos([{ t: '₹500' }])).toThrow();
    const safe = escpos([{ t: '₹500' }], { sanitize: true, cut: 'partial' });
    expect(new TextDecoder().decode(safe)).toContain('Rs.500');
  });

  it('formats 32, 42, and 48 column receipts with totals, taxes, UPI QR & cutter', () => {
    for (const widthCols of [32, 42, 48] as const) {
      const bytes = formatThermalReceipt(
        {
          shopName: 'New Era Jewellers',
          phone: '9810012345',
          gstin: '07AABCU9603R1ZM',
          billNumber: 'INV-104',
          dateText: '15 Dec',
          customerName: 'Rohan',
          items: [
            {
              name: 'Kundan Ring',
              sku: 'RNG-104',
              pieces: 2,
              ratePaise: 245000,
              netPaise: 490000,
            },
          ],
          goodsPaise: 490000,
          cgstPaise: 7350,
          sgstPaise: 7350,
          grandPaise: 504700,
          upiUri: 'upi://pay?pa=test@upi&am=5047.00',
        },
        { widthCols, dpi: 300, cut: 'full', footer: 'Visit again!' },
      );
      const decoded = new TextDecoder().decode(bytes);
      expect(decoded).toContain('New Era Jewellers');
      expect(decoded).toContain('Rs.5047');
      expect(decoded).toContain('Scan UPI to pay');
      // Full cut GS V 0 (29, 86, 0)
      expect(bytes[bytes.length - 3]).toBe(29);
      expect(bytes[bytes.length - 2]).toBe(86);
      expect(bytes[bytes.length - 1]).toBe(0);
    }
  });

  it('generates a calibrated cutter test slip', () => {
    const bytes = cutterTestJob({ widthCols: 32, dpi: 203, cut: 'partial' });
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain('THERMAL CUTTER TEST SLIP');
    expect(text).toContain('Width: 32 cols | 203 DPI');
    expect(text).toContain('100 mm -- cutter target line --');
  });
});
