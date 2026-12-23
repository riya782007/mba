import { describe, expect, it } from 'vitest';

import { buildEinvoice, einvoiceDate, type EinvoiceIn } from '../src';

const seller = {
  legalName: 'Rungnna Fashions',
  gstin: '27AAPFU0939F1ZV',
  stateCode: '27',
  address: 'Shop 4, Linking Road, Bandra West',
  city: 'Mumbai',
  pin: '400050',
};
const buyer = {
  legalName: 'Kapoor Stores',
  gstin: '29AABCU9603R1ZJ',
  stateCode: '29',
  address: '12 MG Road',
  city: 'Bengaluru',
  pin: '560001',
};
// Two shirts at ₹1,000 each less 10%, 12% IGST, Mumbai to Bengaluru.
const base: EinvoiceIn = {
  kind: 'goods',
  docNo: 'INV/26/0007',
  docDate: '2026-12-23',
  placeOfSupply: '29',
  seller,
  buyer,
  lines: [
    {
      lineNo: 1,
      description: 'Linen shirt',
      hsn: '620520',
      qty: 2000,
      rate: 100000,
      taxable: 180000,
      taxBp: 1200,
      cgst: 0,
      sgst: 0,
      igst: 21600,
    },
  ],
  taxable: 180000,
  cgst: 0,
  sgst: 0,
  igst: 21600,
  roundOff: 0,
  total: 201600,
};

describe('e-invoice JSON', () => {
  it('writes the schema fields in rupees, pieces and percent', () => {
    const { payload, problems } = buildEinvoice(base);
    expect(problems).toEqual([]);
    expect(payload.Version).toBe('1.1');
    expect(payload.DocDtls).toEqual({
      Typ: 'INV',
      No: 'INV/26/0007',
      Dt: '23/12/2026',
    });
    expect(payload.SellerDtls).toMatchObject({
      Gstin: '27AAPFU0939F1ZV',
      Loc: 'Mumbai',
      Pin: 400050,
      Stcd: '27',
    });
    expect(payload.BuyerDtls).toMatchObject({
      Gstin: '29AABCU9603R1ZJ',
      Pos: '29',
      Pin: 560001,
    });
    expect(payload.ItemList[0]).toMatchObject({
      SlNo: '1',
      IsServc: 'N',
      HsnCd: '620520',
      Qty: 2,
      Unit: 'PCS',
      UnitPrice: 1000,
      TotAmt: 2000,
      Discount: 200,
      AssAmt: 1800,
      GstRt: 12,
      IgstAmt: 216,
      TotItemVal: 2016,
    });
    expect(payload.ValDtls).toEqual({
      AssVal: 1800,
      CgstVal: 0,
      SgstVal: 0,
      IgstVal: 216,
      RndOffAmt: 0,
      TotInvVal: 2016,
    });
  });

  it('lists what is missing instead of failing', () => {
    const { problems } = buildEinvoice({
      ...base,
      buyer: { ...buyer, gstin: null, pin: null, city: '' },
    });
    expect(problems).toEqual([
      { code: 'GSTIN_MISSING', party: 'buyer' },
      { code: 'CITY_MISSING', party: 'buyer' },
      { code: 'PIN_MISSING', party: 'buyer' },
    ]);
  });

  it('marks service lines and leaves out quantity', () => {
    const { payload } = buildEinvoice({
      ...base,
      kind: 'service',
      lines: [{ ...base.lines[0], hsn: '998599', qty: 1000 }],
    });
    expect(payload.ItemList[0]).toMatchObject({
      IsServc: 'Y',
      TotAmt: 1800,
      Discount: 0,
    });
    expect(payload.ItemList[0]).not.toHaveProperty('Qty');
  });

  it('splits a long address into two lines of 100', () => {
    const { payload } = buildEinvoice({
      ...base,
      seller: { ...seller, address: 'x'.repeat(150) },
    });
    expect(payload.SellerDtls.Addr1).toHaveLength(100);
    expect(payload.SellerDtls.Addr2).toHaveLength(50);
  });

  it('catches totals that do not add up', () => {
    const { problems } = buildEinvoice({ ...base, igst: 21700 });
    expect(problems).toContainEqual({ code: 'TOTALS_MISMATCH' });
  });

  it('formats dates the way the portal wants', () => {
    expect(einvoiceDate('2027-01-05')).toBe('05/01/2027');
  });
});
