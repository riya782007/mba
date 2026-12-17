import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  applySlab,
  apportion,
  apportionBillDiscount,
  cashPosition,
  cogsVariance,
  digitalVariance,
  ErpError,
  ewbCanExtend,
  ewbCanGenerate,
  ewbRequired,
  ewbValidityDays,
  ewbValidUntil,
  FifoStock,
  findConflicts,
  fromInclusive,
  gstinCheckDigit,
  journal,
  landingCost,
  layer,
  mulDiv,
  normaliseInvoiceNo,
  parseGstin,
  postCogsVariance,
  postPurchaseInvoice,
  postReceipt,
  postSale,
  priceFor,
  type PriceRule,
  projectedPrice,
  rateFor,
  reconcile2B,
  referenceExchange,
  requirement,
  restate,
  splitTax,
  validateSlabs,
} from '../src';

const code = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return (e as ErpError).code;
  }
  return 'NO_ERROR';
};

describe('units', () => {
  it('rounds half away from zero exactly', () => {
    expect(mulDiv(5, 1, 2)).toBe(3);
    expect(mulDiv(-5, 1, 2)).toBe(-3);
    expect(mulDiv(4, 1, 3)).toBe(1);
    expect(code(() => mulDiv(1, 1, 0))).toBe('DIVIDE_BY_ZERO');
  });
  it('apportions to the paisa for any weights', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 10_000_000 }),
        fc.array(fc.integer({ min: 1, max: 5_000_000 }), {
          minLength: 1,
          maxLength: 30,
        }),
        (total, weights) => {
          const parts = apportion(total, weights);
          expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
          parts.forEach((p) => expect(p).toBeGreaterThanOrEqual(0));
        },
      ),
    );
    expect(apportion(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(code(() => apportion(5, [0, 0]))).toBe('NOTHING_TO_APPORTION');
  });
});

describe('FIFO valuation', () => {
  it('issues oldest stock first and conserves value to the paisa', () => {
    const s = new FifoStock([
      layer('g2', '2026-04-05', 1, 10_000, 12_000), // 10 pcs @ ₹120
      layer('g1', '2026-04-01', 1, 3_000, 10_000), // 3 pcs @ ₹100 (older)
    ]);
    const out = s.issue(5_000);
    expect(out.slices).toEqual([
      { layer: 'g1', qty: 3_000, cost: 30_000 },
      { layer: 'g2', qty: 2_000, cost: 24_000 },
    ]);
    expect(out.cost).toBe(54_000);
    expect(s.onHand).toBe(8_000);
    expect(code(() => s.issue(9_000))).toBe('INSUFFICIENT_STOCK');
    expect(s.issue(9_000, true).short).toBe(1_000);
  });
  it('never creates or loses value whatever the issue pattern', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.tuple(
            fc.integer({ min: 1, max: 50_000 }),
            fc.integer({ min: 1, max: 99_999 }),
          ),
          {
            minLength: 1,
            maxLength: 12,
          },
        ),
        fc.array(fc.integer({ min: 1, max: 20_000 }), { maxLength: 20 }),
        (receipts, issues) => {
          const s = new FifoStock(
            receipts.map(([q, c], i) => layer('l' + i, '2026-04-01', i, q, c)),
          );
          const start = s.value;
          let issued = 0;
          for (const q of issues) if (q <= s.onHand) issued += s.issue(q).cost;
          expect(issued + s.value).toBe(start);
        },
      ),
    );
  });
  it('final COGS folds late freight into the receipt and posts only the variance', () => {
    const events = [
      {
        kind: 'receipt',
        id: 'grc1',
        at: '2026-04-01',
        seq: 1,
        qty: 10_000,
        value: 100_000,
      },
      { kind: 'issue', id: 'bill1', at: '2026-04-03', seq: 1, qty: 4_000 },
      { kind: 'issue', id: 'bill2', at: '2026-04-09', seq: 1, qty: 6_000 },
    ] as const;
    const provisional = restate(events).cogs;
    expect(provisional).toEqual({ bill1: 40_000, bill2: 60_000 });
    const final = restate([
      ...events,
      { kind: 'adjust', receipt: 'grc1', value: 5_000 },
    ]).cogs;
    expect(final).toEqual({ bill1: 42_000, bill2: 63_000 });
    const v = cogsVariance(provisional, final);
    expect(v.total).toBe(5_000);
    expect(postCogsVariance(v.total)).toHaveLength(2);
    expect(postCogsVariance(0)).toEqual([]);
    expect(
      code(() => restate([{ kind: 'adjust', receipt: 'x', value: 1 }])),
    ).toBe('ADJUSTMENT_WITHOUT_RECEIPT');
  });
  it('a backdated receipt changes which layer later sales consumed', () => {
    const base = [
      {
        kind: 'receipt',
        id: 'a',
        at: '2026-04-02',
        seq: 1,
        qty: 1_000,
        value: 20_000,
      },
      { kind: 'issue', id: 's', at: '2026-04-05', seq: 1, qty: 1_000 },
    ] as const;
    expect(restate(base).cogs.s).toBe(20_000);
    const late = restate([
      ...base,
      {
        kind: 'receipt',
        id: 'b',
        at: '2026-04-01',
        seq: 1,
        qty: 1_000,
        value: 15_000,
      },
    ]);
    expect(late.cogs.s).toBe(15_000);
    expect(late.closing.map((l) => l.id)).toEqual(['a']);
  });
});

describe('GST', () => {
  it('uses the per-piece apparel bands in force on the bill date', () => {
    expect(rateFor('6109', 250_000, '2026-12-17')).toBe(500); // ₹2,500 → 5%
    expect(rateFor('6109', 250_001, '2026-12-17')).toBe(1800); // above → 18%
    expect(rateFor('6203', 150_000, '2025-09-01')).toBe(1200); // old era: >₹1,000 → 12%
    expect(rateFor('6203', 150_000, '2025-09-22')).toBe(500);
    expect(code(() => rateFor('7113', 1, '2026-12-17'))).toBe('NO_GST_RATE');
    expect(code(() => rateFor('61', 1, '2026-12-17'))).toBe('INVALID_HSN');
  });
  it('back-calculates MRP-inclusive prices, sending gap MRPs to the higher band', () => {
    expect(fromInclusive('6109', 105_000, '2026-12-17')).toEqual({
      taxable: 100_000,
      rate: 500,
      tax: 5_000,
    });
    // ₹2,800 MRP: ₹2,666.67 at 5% would exceed ₹2,500, so 18% applies.
    expect(fromInclusive('6109', 280_000, '2026-12-17').rate).toBe(1800);
  });
  it('splits intra-state into CGST+SGST and inter-state into IGST', () => {
    expect(splitTax(1_000_000, 500, '07', '07')).toEqual({
      cgst: 25_000,
      sgst: 25_000,
      igst: 0,
      total: 50_000,
    });
    expect(splitTax(1_000_000, 1800, '27', '07')).toEqual({
      cgst: 0,
      sgst: 0,
      igst: 180_000,
      total: 180_000,
    });
    expect(code(() => splitTax(1, 500, '07', '55'))).toBe('INVALID_STATE_CODE');
  });
  it('validates GSTIN check digits', () => {
    expect(gstinCheckDigit('27AAPFU0939F1Z')).toBe('V');
    expect(parseGstin(' 27aapfu0939f1zv ')).toEqual({
      gstin: '27AAPFU0939F1ZV',
      state: '27',
      pan: 'AAPFU0939F',
    });
    expect(code(() => parseGstin('27AAPFU0939F1ZW'))).toBe('INVALID_GSTIN');
  });
  it('applies current e-way bill rules (200 km/day, 20 km/day ODC, 180/360 days)', () => {
    expect(ewbRequired(5_000_000)).toBe(false);
    expect(ewbRequired(5_000_001)).toBe(true);
    expect(ewbValidityDays(340)).toBe(2);
    expect(ewbValidityDays(200)).toBe(1);
    expect(ewbValidityDays(45, true)).toBe(3);
    expect(ewbValidUntil('2026-12-17', 450)).toBe('2026-12-20');
    expect(ewbCanGenerate('2026-06-01', '2026-12-17')).toEqual({
      ok: false,
      reason: 'DOCUMENT_OLDER_THAN_180_DAYS',
    });
    expect(ewbCanGenerate('2026-12-01', '2026-12-17').ok).toBe(true);
    expect(ewbCanExtend('2026-01-01', '2026-12-28')).toBe(false);
  });
});

describe('B2B price lists', () => {
  const item = {
    rsp: 200_000,
    wsp: 120_000,
    attrs: { category: 'Shirt', brand: 'Brand A' },
  };
  const rules: PriceRule[] = [
    {
      id: 'cat',
      priority: 2,
      match: { category: 'Shirt' },
      mode: 'markdown',
      basis: 'rsp',
      bp: 1000,
    },
    {
      id: 'brand',
      priority: 1,
      match: { category: 'Shirt', brand: 'Brand A' },
      mode: 'markdown',
      basis: 'rsp',
      bp: 2000,
    },
  ];
  it('lets the higher-priority exception win the overlap', () => {
    expect(priceFor(item, '2026-12-17', rules)).toEqual({
      rule: 'brand',
      rate: 160_000,
    });
    expect(
      priceFor({ ...item, attrs: { category: 'Shirt' } }, '2026-12-17', rules),
    ).toEqual({
      rule: 'cat',
      rate: 180_000,
    });
    expect(priceFor({ ...item, attrs: {} }, '2026-12-17', rules)).toEqual({
      rule: null,
      rate: 120_000,
    });
  });
  it('supports fixed and markup modes, date windows, and flags conflicts at setup', () => {
    const fixed: PriceRule = {
      id: 'f',
      priority: 0,
      match: {},
      mode: 'fixed',
      price: 99_900,
      to: '2026-12-31',
    };
    expect(priceFor(item, '2026-12-17', [fixed, ...rules]).rate).toBe(99_900);
    expect(priceFor(item, '2027-01-01', [fixed, ...rules]).rule).toBe('brand');
    const up: PriceRule = {
      id: 'u',
      priority: 0,
      match: {},
      mode: 'markup',
      basis: 'wsp',
      bp: 1500,
    };
    expect(priceFor(item, '2026-12-17', [up]).rate).toBe(138_000);
    expect(
      findConflicts([
        rules[0] as PriceRule,
        { ...(rules[0] as PriceRule), id: 'cat2' },
      ]),
    ).toEqual([['cat', 'cat2']]);
    expect(findConflicts(rules)).toEqual([]);
  });
});

describe('promotions', () => {
  const cart = [
    { id: '1', sku: 'TEE', mrp: 99_900, qty: 2, net: 199_800 },
    { id: '2', sku: 'JEANS', mrp: 249_900, qty: 1, net: 249_900 },
    { id: '3', sku: 'SOCKS', mrp: 19_900, qty: 1, net: 19_900 },
  ];
  const promo = {
    id: 'slab',
    buyPool: new Set(['TEE', 'JEANS']),
    basis: 'mrp' as const,
    slabs: [
      {
        min: 200_000,
        max: 399_999,
        benefit: { kind: 'amount' as const, paise: 30_000 },
      },
      { min: 400_000, benefit: { kind: 'percent' as const, bp: 1000 } },
    ],
  };
  it('picks the slab for the buy-pool value and spreads the benefit exactly', () => {
    const r = applySlab(cart, promo);
    expect(r.buyValue).toBe(449_700);
    expect(r.discount).toBe(44_970);
    expect(Object.values(r.perLine).reduce((a, b) => a + b, 0)).toBe(44_970);
    expect(r.perLine['3']).toBeUndefined();
    expect(applySlab(cart.slice(2), promo).promotion).toBeNull();
  });
  it('rejects overlapping slabs and over-large bill discounts', () => {
    expect(
      code(() =>
        validateSlabs([
          { min: 0, max: 1000, benefit: { kind: 'amount', paise: 1 } },
          { min: 1000, benefit: { kind: 'amount', paise: 1 } },
        ]),
      ),
    ).toBe('SLABS_OVERLAP');
    expect(code(() => apportionBillDiscount(500_000, cart))).toBe(
      'DISCOUNT_EXCEEDS_BILL',
    );
    const d = apportionBillDiscount(10_001, cart);
    expect(Object.values(d).reduce((a, b) => a + b, 0)).toBe(10_001);
  });
  it('keeps reference-bill exchanges at zero difference for the same article', () => {
    expect(
      referenceExchange(
        { article: 'SHOE-9', netPerPiece: 140_000 },
        { article: 'SHOE-9', price: 160_000 },
      ),
    ).toEqual({
      netPerPiece: 140_000,
      difference: 0,
      parity: true,
    });
    expect(
      referenceExchange(
        { article: 'A', netPerPiece: 140_000 },
        { article: 'B', price: 160_000 },
      ).difference,
    ).toBe(20_000);
  });
});

describe('production', () => {
  const bom = [
    { material: 'FABRIC', perPiece: 1_250, shrinkBp: 500 }, // 1.25 m + 5%
    {
      material: 'TRIM-KIT',
      perPiece: 1_000,
      shrinkBp: 0,
      children: [{ material: 'BUTTON', perPiece: 6_000, shrinkBp: 200 }],
    },
  ];
  it('explodes multi-level BOMs with shrinkage, rounding up', () => {
    expect(requirement(500, bom)).toEqual({
      FABRIC: 656_250,
      BUTTON: 3_060_000,
    });
    expect(
      requirement(1, [{ material: 'X', perPiece: 1, shrinkBp: 500 }]),
    ).toEqual({ X: 2 });
  });
  it('computes landing cost and projected RSP by markup or margin', () => {
    const c = landingCost({
      materials: [{ qty: 656_250, unitCost: 32_000 }],
      jobberCharges: [3_500_000, 2_000_000],
      overheads: 1_500_000,
      finished: 500,
    });
    expect(c).toEqual({ total: 28_000_000, perPiece: 56_000 });
    const gst = (v: number) => rateFor('6205', v, '2026-12-17');
    expect(projectedPrice(c.perPiece, { markupBp: 10_000 }, gst)).toEqual({
      taxable: 112_000,
      rate: 500,
      rsp: 117_600,
    });
    expect(projectedPrice(c.perPiece, { marginBp: 6_000 }, gst).taxable).toBe(
      140_000,
    );
  });
});

describe('journals', () => {
  it('posts a POS sale that balances and matches tenders', () => {
    const j = postSale({
      taxable: 100_000,
      cgst: 2_500,
      sgst: 2_500,
      igst: 0,
      roundOff: 0,
      tenders: [
        { account: 'CASH', amount: 50_000 },
        { account: 'UPI_CLEARING', amount: 55_000 },
      ],
      cogs: 60_000,
    });
    expect(j.reduce((a, l) => a + l.debit, 0)).toBe(
      j.reduce((a, l) => a + l.credit, 0),
    );
    expect(
      code(() =>
        postSale({
          taxable: 1,
          cgst: 0,
          sgst: 0,
          igst: 0,
          roundOff: 0,
          tenders: [{ account: 'CASH', amount: 2 }],
          cogs: 0,
        }),
      ),
    ).toBe('TENDERS_DO_NOT_MATCH_BILL');
  });
  it('posts receipt and purchase invoice with rate difference and TDS', () => {
    expect(postReceipt(100_000)).toHaveLength(2);
    const pi = postPurchaseInvoice({
      grni: 100_000,
      taxable: 102_000,
      cgst: 0,
      sgst: 0,
      igst: 18_360,
      tds: 1_020,
    });
    expect(pi.reduce((a, l) => a + l.debit - l.credit, 0)).toBe(0);
    expect(
      code(() =>
        journal([
          { account: 'A', debit: 1, credit: 0 },
          { account: 'B', debit: 0, credit: 2 },
        ]),
      ),
    ).toBe('JOURNAL_NOT_BALANCED');
    expect(
      code(() =>
        journal([
          { account: 'A', debit: 1, credit: 1 },
          { account: 'B', debit: 0, credit: 0 },
        ]),
      ),
    ).toBe('JOURNAL_TOO_SHORT');
  });
});

describe('reconciliation', () => {
  it('till-to-bank cash and digital variance', () => {
    expect(
      cashPosition({
        openingFloat: 500_000,
        cashSales: 4_000_000,
        cashRefunds: 200_000,
        pettyCash: 100_000,
        floatRetained: 500_000,
        bankCredited: 3_600_000,
        inTransit: 0,
      }),
    ).toEqual({ expected: 3_700_000, variance: -100_000 });
    expect(digitalVariance(980_000, 17_000, 3_060, 1_000_060)).toBe(0);
  });
  it('classifies GSTR-2B rows with fuzzy invoice numbers', () => {
    expect(normaliseInvoiceNo('2026-27/INV-0042')).toEqual({
      full: 'INV-42',
      digits: '42',
    });
    expect(normaliseInvoiceNo('TK/2026/0042').full).toBe(
      normaliseInvoiceNo('tk-2026-42').full,
    );
    expect(normaliseInvoiceNo('INV0042').full).toBe(
      normaliseInvoiceNo('inv/42').full,
    );
    expect(normaliseInvoiceNo('1-23').full).not.toBe(
      normaliseInvoiceNo('12-3').full,
    );
    const g = '27AAPFU0939F1ZV';
    const r = reconcile2B(
      [
        { gstin: g, number: 'INV/0042', taxable: 100_000, tax: 18_000 },
        { gstin: g, number: 'A-7', taxable: 50_000, tax: 9_000 },
        { gstin: g, number: 'B-9', taxable: 10_000, tax: 1_800 },
        { gstin: g, number: 'X-1', taxable: 1_000, tax: 50 },
      ],
      [
        { gstin: g, number: 'inv-42', taxable: 100_050, tax: 18_000 },
        { gstin: g, number: 'A7', taxable: 50_000, tax: 9_900 },
        { gstin: g, number: 'BL-0009', taxable: 10_000, tax: 1_800 },
        { gstin: g, number: 'Z-5', taxable: 5, tax: 1 },
      ],
    );
    expect(r.map((x) => x.status)).toEqual([
      'match',
      'value_mismatch',
      'invoice_mismatch',
      'only_in_books',
      'only_in_portal',
    ]);
  });
});
