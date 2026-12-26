import { describe, expect, it } from 'vitest';

import {
  amountInWords,
  invoiceView,
  inWords,
  maskPhone,
  pieces,
} from '../src/invoice';

const seller = {
  legalName: 'Kurta Ghar LLP',
  address: '12 Link Road, Andheri West, Mumbai',
  gstin: '27AAPFU0939F1ZV',
  stateCode: '27',
  store: 'Andheri',
  city: 'Mumbai',
};
const kurta = {
  name: 'Kurta M / Red',
  hsn: '6211',
  qty: 2000,
  price: 99900,
  discount: 19980,
  taxable: 160800,
  rate: 1200,
  cgst: 9648,
  sgst: 9648,
  igst: 0,
};
const tee = {
  name: 'Tee L / Black',
  hsn: '6109',
  qty: 1000,
  price: 49900,
  discount: 0,
  taxable: 47524,
  rate: 500,
  cgst: 1188,
  sgst: 1188,
  igst: 0,
};

describe('printed store bill', () => {
  it('reads amounts the Indian way', () => {
    expect(inWords(0)).toBe('zero');
    expect(inWords(7)).toBe('seven');
    expect(inWords(45)).toBe('forty-five');
    expect(inWords(100)).toBe('one hundred');
    expect(inWords(1050)).toBe('one thousand and fifty');
    expect(inWords(250_000)).toBe('two lakh fifty thousand');
    expect(inWords(12_345_678)).toBe(
      'one crore twenty-three lakh forty-five thousand six hundred and seventy-eight',
    );
    expect(amountInWords(105020)).toBe(
      'Rupees one thousand and fifty and paise twenty only',
    );
    expect(amountInWords(-49900)).toBe(
      'Rupees four hundred and ninety-nine only',
    );
    expect(() => inWords(-1)).toThrow('INVALID_AMOUNT');
  });

  it('hides most of the mobile number and shows pieces', () => {
    expect(maskPhone('9876543210')).toBe('XXXXXX3210');
    expect(maskPhone(null)).toBe(null);
    expect(maskPhone('x1f')).toBe(null);
    expect(pieces(2000)).toBe('2');
    expect(pieces(1500)).toBe('1.5');
    expect(pieces(-1000)).toBe('-1');
  });

  it('builds a tax invoice with tax by rate', () => {
    const v = invoiceView({
      seller,
      no: 'MUM/2627/00042',
      date: '2026-12-21',
      at: '2026-12-21T09:05:00Z',
      customer: { phone: '9876543210', name: 'Meera' },
      lines: [kurta, tee],
      roundOff: 4,
      payable: 230000,
      tenders: [
        { mode: 'upi', amount: 200000 },
        { mode: 'cash', amount: 30000 },
        { mode: 'card', amount: 0 },
      ],
      contact: 'Asha, privacy@kurtaghar.example',
    });
    expect(v).toMatchObject({
      title: 'tax_invoice',
      duplicate: false,
      no: 'MUM/2627/00042',
      time: '14:35',
      customer: { phone: 'XXXXXX3210', name: 'Meera' },
      words: 'Rupees two thousand three hundred only',
      contact: 'Asha, privacy@kurtaghar.example',
      totals: {
        pieces: '3',
        discount: 19980,
        taxable: 208324,
        cgst: 10836,
        sgst: 10836,
        igst: 0,
        roundOff: 4,
        payable: 230000,
      },
    });
    expect(v.lines[0]).toEqual({
      name: 'Kurta M / Red',
      hsn: '6211',
      qty: '2',
      price: 99900,
      discount: 19980,
      taxable: 160800,
      ratePct: 12,
      tax: 19296,
      amount: 180096,
    });
    expect(v.taxes.map((t) => t.ratePct)).toEqual([5, 12]);
    expect(v.tenders).toHaveLength(2);
  });

  it('makes a refund a credit note and marks copies', () => {
    const back = {
      ...tee,
      qty: -1000,
      taxable: -47524,
      cgst: -1188,
      sgst: -1188,
    };
    const v = invoiceView({
      seller: { ...seller, address: null, gstin: null, city: null },
      no: 'MUM/2627/00043',
      date: '2026-12-21',
      customer: { phone: null, name: null },
      lines: [back],
      roundOff: 0,
      payable: -49900,
      tenders: [{ mode: 'cash', amount: -49900 }],
      refNo: 'MUM/2627/00042',
      duplicate: true,
      offline: true,
      contact: 'Asha',
    });
    expect(v).toMatchObject({
      title: 'credit_note',
      duplicate: true,
      offline: true,
      time: null,
      refNo: 'MUM/2627/00042',
      contact: null,
      words: 'Rupees four hundred and ninety-nine only',
    });
    // An exchange that still takes money is an invoice.
    expect(
      invoiceView({
        seller,
        no: 'X',
        date: '2026-12-21',
        customer: { phone: null, name: null },
        lines: [kurta, back],
        roundOff: 4,
        payable: 180096 - 49900 + 4,
        tenders: [],
      }).title,
    ).toBe('tax_invoice');
  });

  it('refuses a bill whose lines do not add up', () => {
    const base = {
      seller,
      no: 'X',
      date: '2026-12-21',
      customer: { phone: null, name: null },
      roundOff: 0,
      tenders: [],
    };
    expect(() => invoiceView({ ...base, lines: [], payable: 0 })).toThrow(
      'EMPTY_BILL',
    );
    expect(() => invoiceView({ ...base, lines: [tee], payable: 1 })).toThrow(
      'INVOICE_TOTAL_MISMATCH',
    );
  });
});
