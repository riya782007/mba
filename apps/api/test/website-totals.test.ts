import { randomUUID } from 'node:crypto';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { seal, tradeRequest, unseal } from '../src/website-core';
import { retailQuote } from '../src/website-orders';

afterEach(() => {
  vi.unstubAllEnvs();
});

const baseSettings = {
  slug: 'pearl-house',
  name: 'Pearl House',
  retail: true,
  trade: true,
  shipping: 8000,
  minimum: 300000,
  accent: '#155749',
  account: 'Razorpay',
};

const variantA = randomUUID();
const productA = randomUUID();

function makeQuoteTx(opts: {
  gstin?: string;
  sellerState?: string;
  sellerAddress?: string;
  rate?: number;
  retail?: boolean;
  racks?: Array<{
    variant: string;
    rack: string;
    location: string;
    pieces: number;
  }>;
  tax?: { hsn: string; bps: number };
}) {
  const item = {
    variant: variantA,
    product: productA,
    sku: 'NEJ-01',
    name: 'Pearl Drops',
    colour: 'Gold',
    category: 'Earrings',
    description: 'Gold finish',
    photo: null,
    trade: true,
    retail: opts.retail ?? true,
    rate: opts.rate ?? 100000,
    wholesale: 70000,
    mrp: 120000,
    available: (opts.racks ?? []).reduce((s, r) => s + r.pieces, 0),
  };
  const billingConfig = {
    seller: {
      name: 'Pearl House',
      address: opts.sellerAddress ?? '12 Janpath, New Delhi',
      state: opts.sellerState ?? '07',
      phone: '9876543210',
      gstin: opts.gstin ?? '',
    },
    methods: [{ name: 'Cash', kind: 'cash', upi: '' }],
    grants: {},
    holdDays: 15,
    limit: 0,
    prices: {},
    taxes: {},
    aliases: {},
    ...(opts.tax ? { tax: opts.tax } : {}),
  };

  return {
    execute: vi
      .fn()
      .mockResolvedValueOnce({ rows: [item] })
      .mockResolvedValueOnce({
        rows: opts.racks ?? [
          { variant: variantA, rack: randomUUID(), location: 'A1', pieces: 2 },
          { variant: variantA, rack: randomUUID(), location: 'B1', pieces: 3 },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ config: billingConfig }] }),
  };
}

describe('retailQuote pricing, GST and stock allocation', () => {
  const buyerDelhi = {
    name: 'Asha',
    phone: '9876543210',
    address: '14 Connaught Place 110001',
    state: '07',
  };

  it('computes cash memo (no GST) with flat shipping for unregistered shop', async () => {
    const tx = makeQuoteTx({ gstin: '' });
    const q = await retailQuote(tx as never, baseSettings, {
      lines: [{ variant: variantA, pieces: 1 }],
      buyer: buyerDelhi,
    });
    expect(q.tax).toBe('none');
    expect(q.totals.cgst).toBe(0);
    expect(q.totals.sgst).toBe(0);
    expect(q.totals.igst).toBe(0);
    expect(q.totals.goods).toBe(100000);
    expect(q.totals.grand).toBe(108000);
  });

  it('splits inclusive CGST+SGST for intrastate and IGST for interstate GST shop', async () => {
    const txIntra = makeQuoteTx({
      gstin: '07AABCP1234A1Z5',
      sellerState: '07',
      tax: { hsn: '7117', bps: 300 },
    });
    const intra = await retailQuote(txIntra as never, baseSettings, {
      lines: [{ variant: variantA, pieces: 1 }],
      buyer: buyerDelhi,
    });
    expect(intra.tax).toBe('inclusive');
    expect(intra.totals.cgst).toBeGreaterThan(0);
    expect(intra.totals.sgst).toBe(intra.totals.cgst);
    expect(intra.totals.igst).toBe(0);
    expect(intra.totals.grand).toBe(108000);

    const txInter = makeQuoteTx({
      gstin: '07AABCP1234A1Z5',
      sellerState: '07',
      tax: { hsn: '7117', bps: 300 },
    });
    const inter = await retailQuote(txInter as never, baseSettings, {
      lines: [{ variant: variantA, pieces: 1 }],
      buyer: { ...buyerDelhi, state: '27' },
    });
    expect(inter.tax).toBe('inclusive');
    expect(inter.totals.igst).toBeGreaterThan(0);
    expect(inter.totals.cgst).toBe(0);
    expect(inter.totals.sgst).toBe(0);
    expect(inter.totals.grand).toBe(108000);
  });

  it('rejects registered shop with invalid GST state or missing HSN/tax', async () => {
    const txBadState = makeQuoteTx({
      gstin: '27AABCP1234A1Z5',
      sellerState: '07',
      tax: { hsn: '7117', bps: 300 },
    });
    await expect(
      retailQuote(txBadState as never, baseSettings, {
        lines: [{ variant: variantA, pieces: 1 }],
        buyer: buyerDelhi,
      }),
    ).rejects.toMatchObject({ status: 422 });

    const txNoHsn = makeQuoteTx({
      gstin: '07AABCP1234A1Z5',
      sellerState: '07',
    });
    await expect(
      retailQuote(txNoHsn as never, baseSettings, {
        lines: [{ variant: variantA, pieces: 1 }],
        buyer: buyerDelhi,
      }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it('allocates across ordered racks and rejects short stock or unpublished items', async () => {
    const txMulti = makeQuoteTx({});
    const q = await retailQuote(txMulti as never, baseSettings, {
      lines: [{ variant: variantA, pieces: 4 }],
      buyer: buyerDelhi,
    });
    expect(q.lines.map((l) => l.pieces)).toEqual([2, 2]);

    const txShort = makeQuoteTx({ racks: [] });
    await expect(
      retailQuote(txShort as never, baseSettings, {
        lines: [{ variant: variantA, pieces: 1 }],
        buyer: buyerDelhi,
      }),
    ).rejects.toMatchObject({ status: 409 });

    const txUnpublished = makeQuoteTx({ retail: false });
    await expect(
      retailQuote(txUnpublished as never, baseSettings, {
        lines: [{ variant: variantA, pieces: 1 }],
        buyer: buyerDelhi,
      }),
    ).rejects.toMatchObject({ status: 409 });
  });
});

describe('trade access binding and minimum order boundaries', () => {
  it('binds dealer passes to exact org and host and rejects cross-host or tampered tokens', () => {
    vi.stubEnv(
      'WEBSITE_ENCRYPTION_KEY',
      Buffer.alloc(32, 5).toString('base64'),
    );
    const pass = seal(
      JSON.stringify({
        id: randomUUID(),
        version: 1,
        expiry: Date.now() + 60000,
      }),
      'org-a' + 'trade.a.in',
    );
    expect(() => unseal(pass, 'org-a' + 'trade.a.in')).not.toThrow();
    expect(() => unseal(pass, 'org-b' + 'trade.a.in')).toThrow();
    expect(() => unseal(pass, 'org-a' + 'trade.b.in')).toThrow();
  });

  it('enforces exact ±1 paise trade minimum boundary', () => {
    const item = {
      variant: variantA,
      product: productA,
      sku: 'W1',
      name: 'Bangle',
      colour: 'Gold',
      category: 'Bangles',
      description: '',
      photo: null,
      trade: true,
      retail: false,
      rate: 200000,
      wholesale: 150000,
      mrp: 250000,
      available: 5,
    };
    expect(
      tradeRequest([item], [{ variant: variantA, pieces: 2 }], 300000).total,
    ).toBe(300000);
    expect(
      tradeRequest([item], [{ variant: variantA, pieces: 2 }], 299999).total,
    ).toBe(300000);
    expect(() =>
      tradeRequest([item], [{ variant: variantA, pieces: 2 }], 300001),
    ).toThrow();
  });
});
