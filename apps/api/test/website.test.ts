import { randomUUID } from 'node:crypto';

import { can } from '@mba/authz';
import { hostName, siteSettings, websiteCheckout } from '@mba/contracts';
import { DEFAULT_FORMULA, priceProduct } from '@mba/pricing';
import { afterEach, expect, it, vi } from 'vitest';

import {
  allocateStock,
  offer,
  project,
  seal,
  title,
  tradeRequest,
  unseal,
} from '../src/website-core';

afterEach(() => {
  vi.unstubAllEnvs();
});
it.each(['owner', 'manager', 'admin', 'accountant', 'member', 'viewer', ''])(
  'restricts website management to the owner, role %s',
  (role) => {
    expect(can({ role, platformAdmin: false }, 'website')).toBe(
      role === 'owner',
    );
    expect(can({ role: 'viewer', platformAdmin: true }, 'website')).toBe(false);
  },
);
it.each([
  'foo.invalid:80',
  'foo..in',
  'invalid',
  'localhost',
  '127.0.0.1',
  'trade.foo.in,other.in',
  'bad/name.com',
  '*.foo.in',
  '-a.com',
  'bad@foo.in',
])('rejects %s', (x) => expect(hostName.safeParse(x).success).toBe(false));
it('normalizes DNS case and starts private with editable defaults', () => {
  expect(hostName.parse('SHOP.example.IN')).toBe('shop.example.in');
  expect(siteSettings.parse({ slug: 'pearl', name: 'Pearl' })).toMatchObject({
    retail: false,
    trade: false,
    shipping: 8000,
    minimum: 300000,
  });
});
it('validates the exact variant once and rejects client prices and negative pieces', () => {
  const line = { variant: randomUUID(), pieces: 2 };
  const x = {
    action: 'checkout',
    key: randomUUID(),
    lines: [line],
    buyer: {
      name: 'Demo',
      phone: '9000000000',
      address: 'Example road 123456',
      state: '07',
    },
    amount: 100,
  };
  expect(websiteCheckout.safeParse(x).success).toBe(true);
  for (const lines of [
    [line, line],
    [{ ...line, rate: 1 }],
    [{ ...line, pieces: -1 }],
    [],
  ])
    expect(websiteCheckout.safeParse({ ...x, lines }).success).toBe(false);
});
it('binds encrypted credentials to their shop and detects changes', () => {
  vi.stubEnv('WEBSITE_ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64'));
  const x = seal('merchant', 'shop-a');
  expect(unseal(x, 'shop-a')).toBe('merchant');
  expect(() => unseal(x, 'shop-b')).toThrow();
  x[0] = 0xff ^ (x[0] ?? 0);
  expect(() => unseal(x, 'shop-a')).toThrow();
});
it('preserves true savings and the Yogendra formula', () => {
  expect(offer(41000, 32900)).toEqual({
    savings: 8100,
    offerPct: 20,
    hasOffer: true,
  });
  for (const p of [10000, 12000])
    expect(offer(10000, p)).toEqual({
      savings: 0,
      offerPct: 0,
      hasOffer: false,
    });
  const p = priceProduct(15000, {
    ...DEFAULT_FORMULA,
    retailEnding: false,
    mrpEnding: false,
  }).prices;
  expect(priceProduct(15000, DEFAULT_FORMULA).prices).toMatchObject({
    retailPrice: 33900,
    mrp: 41500,
  });
  expect(p).toMatchObject({ retailPrice: 33000, mrp: 41300 });
  expect(offer(p.mrp, p.retailPrice).offerPct).toBeGreaterThan(0);
});
const item = {
  variant: 'v',
  product: 'p',
  sku: 'X1',
  name: 'Ruby',
  colour: 'Red',
  category: 'Ring',
  available: 2,
  rate: 1200,
  wholesale: 800,
  mrp: 1500,
  retail: true,
  trade: true,
  photo: null,
  description: '',
  cost: 500,
};
it('does not expose costs, private rates, unpublished or sold out designs', () => {
  const card = project(item, 'retail');
  expect(card).toMatchObject({ price: 1200 });
  for (const key of ['cost', 'wholesale', 'rate', 'available'])
    expect(card).not.toHaveProperty(key);
  expect(project(item, 'trade')?.price).toBe(800);
  for (const patch of [{ retail: false }, { available: 0 }, { rate: 0 }])
    expect(project({ ...item, ...patch }, 'retail')).toBeNull();
  expect(project({ ...item, wholesale: null }, 'trade')).toBeNull();
});
it('uses saved content and a non-empty fallback without generation', () => {
  expect(title(' Ruby ', 'X1')).toBe('Ruby');
  expect(title('', 'X1')).toBe('X1');
});
it('checks the minimum and availability on the server for trade', () => {
  const lines = [{ variant: 'v', pieces: 2 }];
  expect(tradeRequest([item], lines, 1600).total).toBe(1600);
  expect(tradeRequest([item], lines, 1599).total).toBe(1600);
  expect(() => tradeRequest([item], lines, 1601)).toThrow();
  expect(() => tradeRequest([{ ...item, available: 1 }], lines, 0)).toThrow();
});
it('allocates a complete line across ordered racks and refuses partial fulfilment', () => {
  const racks = [
    { variant: 'v', rack: 'a', location: 'A', pieces: 2 },
    { variant: 'v', rack: 'b', location: 'B', pieces: 3 },
  ];
  expect(allocateStock(racks, 'v', 4)?.map((x) => x.pieces)).toEqual([2, 2]);
  expect(allocateStock(racks, 'v', 6)).toBeNull();
  expect(allocateStock(racks, 'other', 1)).toBeNull();
});
