import { randomUUID } from 'node:crypto';

import { shareConfig, storefrontCommand, websiteCommand } from '@mba/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildStorefrontJsonLd } from '../../storefront/app/seo';
import { browse } from '../src/website-catalogue';
import {
  createShare,
  loadSharedCatalog,
  parseShareConfig,
} from '../src/website-share';

afterEach(() => {
  vi.unstubAllEnvs();
});

const org = randomUUID();
const user = randomUUID();
const prodEar = randomUUID();
const prodNeck = randomUUID();

const sampleInventory = [
  {
    variant: randomUUID(),
    product: prodEar,
    sku: 'ER-GLD-1',
    name: 'Chandbali Pearl Drop',
    colour: 'Gold',
    category: 'Earrings',
    subcategory: 'Chandbali',
    style: 'Kundan',
    polish: '22k Gold Plated',
    size: 'Medium',
    tags: 'bridal, lightweight',
    description: 'Kundan',
    photo: null,
    retail: true,
    trade: true,
    rate: 120000,
    wholesale: 75000,
    mrp: 150000,
    available: 2,
  },
  {
    variant: randomUUID(),
    product: prodEar,
    sku: 'ER-RBY-1',
    name: 'Chandbali Pearl Drop',
    colour: 'Ruby',
    category: 'Earrings',
    subcategory: 'Chandbali',
    style: 'Kundan',
    polish: 'Antique Gold',
    size: 'Medium',
    tags: 'bridal',
    description: 'Kundan',
    photo: null,
    retail: true,
    trade: true,
    rate: 125000,
    wholesale: 78000,
    mrp: 150000,
    available: 8,
  },
  {
    variant: randomUUID(),
    product: prodNeck,
    sku: 'NK-EMR-2',
    name: 'Royal Emerald Choker',
    colour: 'Emerald',
    category: 'Necklaces',
    subcategory: 'Choker',
    style: 'Temple',
    polish: 'Matte Gold',
    size: 'Adjustable',
    tags: 'wedding',
    description: 'Temple',
    photo: null,
    retail: true,
    trade: true,
    rate: 280000,
    wholesale: 170000,
    mrp: 280000,
    available: 5,
  },
];

function mockBrowseTx() {
  return {
    execute: vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ revision: '1' }] })
      .mockResolvedValueOnce({
        rows: [{ items: sampleInventory, expires: Date.now() + 60000 }],
      }),
  };
}

describe('faceted jewellery catalogue browse and Yogendra parity fixes', () => {
  it('filters strictly by category, subcategory, style, colour, price band, offersOnly, and skus without cost leakage', async () => {
    const earringsOnly = await browse(mockBrowseTx() as never, org, {
      action: 'catalogue',
      channel: 'retail',
      category: 'Earrings',
      query: '',
      page: 0,
    });
    expect(earringsOnly.total).toBe(2);
    expect(earringsOnly.items.every((i) => i.category === 'Earrings')).toBe(
      true,
    );
    expect(earringsOnly.facets).toEqual({
      subcategories: ['Chandbali'],
      styles: ['Kundan'],
      colours: ['Gold', 'Ruby'],
      priceRange: { min: 120000, max: 125000 },
    });
    expect(earringsOnly.items[0]?.colours?.map((c) => c.colour)).toEqual([
      'Gold',
      'Ruby',
    ]);
    expect(earringsOnly.items[0]?.lowStock).toBe(true);
    for (const key of ['cost', 'wholesale', 'rate', 'available']) {
      expect(earringsOnly.items[0]).not.toHaveProperty(key);
    }

    // Strict subcategory: missing tag yields 0 items, never falls back to full parent category.
    const missingSub = await browse(mockBrowseTx() as never, org, {
      action: 'catalogue',
      channel: 'retail',
      category: 'Earrings',
      subcategory: 'Nath',
      query: '',
      page: 0,
    });
    expect(missingSub.total).toBe(0);
    expect(missingSub.items).toEqual([]);

    const bySkuAndPrice = await browse(mockBrowseTx() as never, org, {
      action: 'catalogue',
      channel: 'retail',
      skus: ['ER-GLD-1', 'NK-EMR-2'],
      offersOnly: true,
      maxPrice: 200000,
      query: '',
      page: 0,
    });
    expect(bySkuAndPrice.total).toBe(1);
    expect(bySkuAndPrice.items[0]?.sku).toBe('ER-GLD-1');
  });

  it('keeps storefrontCommand.options[2] as apply and validates share contracts', () => {
    expect(
      websiteCommand.safeParse({
        action: 'share',
        products: [prodEar],
        hours: 720,
        title: 'Festive VIP Lookbook',
        channel: 'retail',
        layout: 'lookbook',
        showPrices: false,
      }).success,
    ).toBe(true);
    expect(shareConfig.parse({})).toEqual({
      title: 'Curated Catalogue',
      channel: 'trade',
      layout: 'lookbook',
      showPrices: true,
    });
    expect(
      storefrontCommand.options[2].safeParse({
        action: 'apply',
        application: {
          name: 'Meera Jewels',
          phone: '9876543210',
          address: '14 Connaught Place',
          state: '07',
        },
      }).success,
    ).toBe(true);
  });
});

describe('shareable catalogues, price hiding, and offline QR codes', () => {
  const siteSettings = {
    slug: 'pearl-house',
    name: 'Pearl House',
    retail: true,
    trade: true,
    shipping: 8000,
    minimum: 300000,
    accent: '#155749',
    account: 'Razorpay',
  };

  it('rejects cross-org products and stores validated share config', async () => {
    vi.stubEnv(
      'WEBSITE_ENCRYPTION_KEY',
      Buffer.alloc(32, 7).toString('base64'),
    );
    const txCrossOrg = {
      execute: vi.fn().mockResolvedValueOnce({ rows: [] }),
    };
    await expect(
      createShare(txCrossOrg as never, org, user, randomUUID(), {
        action: 'share',
        products: [prodEar],
        hours: 48,
        title: 'Bridal Lookbook',
        channel: 'retail',
        layout: 'lookbook',
        showPrices: false,
      }),
    ).rejects.toMatchObject({ status: 404 });

    const txOk = {
      execute: vi
        .fn()
        .mockResolvedValueOnce({ rows: [{ id: prodEar }] })
        .mockResolvedValueOnce({ rows: [] }),
    };
    const shareId = randomUUID();
    const res = await createShare(txOk as never, org, user, shareId, {
      action: 'share',
      products: [prodEar],
      hours: 168,
      title: 'Bridal Lookbook',
      channel: 'retail',
      layout: 'lookbook',
      showPrices: false,
    });
    expect(res).toEqual({ id: shareId, channel: 'retail' });
  });

  it('strips prices server-side when showPrices is false, generates QR SVG, and blocks wrong-channel hosts', async () => {
    const shareId = randomUUID();
    const token = 'A'.repeat(43);

    const txVip = {
      execute: vi
        .fn()
        .mockResolvedValueOnce({
          rows: [
            {
              id: shareId,
              selection: [prodEar],
              config: {
                title: 'VIP Festive Lookbook',
                note: 'Showroom preview',
                channel: 'retail',
                layout: 'lookbook',
                showPrices: false,
              },
              expiry: '2026-12-30T00:00:00Z',
            },
          ],
        })
        // assertFeature: shop not suspended, then entitlement present
        .mockResolvedValueOnce({ rows: [{ suspended: false }] })
        .mockResolvedValueOnce({ rowCount: 1, rows: [{ ok: 1 }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ revision: '1' }] })
        .mockResolvedValueOnce({
          rows: [{ items: sampleInventory, expires: Date.now() + 60000 }],
        }),
    };

    const loaded = await loadSharedCatalog(
      txVip as never,
      org,
      'pearl.example.in',
      'both',
      siteSettings,
      token,
    );
    expect(loaded.share).toMatchObject({
      title: 'VIP Festive Lookbook',
      channel: 'retail',
      layout: 'lookbook',
      showPrices: false,
      count: 2,
    });
    expect(
      loaded.items.every((i) => i.hidePrice && i.price === 0 && i.mrp === null),
    ).toBe(true);
    expect(
      loaded.items.every((i) => (i.colours ?? []).every((c) => c.price === 0)),
    ).toBe(true);
    expect(loaded.qr.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(
      true,
    );

    // Trade-only host rejects retail share link
    const txWrongHost = {
      execute: vi.fn().mockResolvedValueOnce({
        rows: [
          {
            id: shareId,
            selection: [prodEar],
            config: parseShareConfig({ channel: 'retail' }),
            expiry: '2026-12-30T00:00:00Z',
          },
        ],
      }),
    };
    await expect(
      loadSharedCatalog(
        txWrongHost as never,
        org,
        'trade.example.in',
        'trade',
        siteSettings,
        token,
      ),
    ).rejects.toMatchObject({ status: 404 });

    // Collection JSON-LD for shareable catalogues uses clean ItemList schema
    const ld = buildStorefrontJsonLd({
      brand: siteSettings,
      host: 'pearl.example.in',
      path: ['catalog', token],
      catalog: {
        title: loaded.share.title,
        description: loaded.share.note,
        items: loaded.items,
      },
    });
    expect(ld).toMatchObject({
      '@type': 'CollectionPage',
      name: 'VIP Festive Lookbook',
    });
    expect(JSON.stringify(ld).toLowerCase()).not.toContain('whatsapp');
  });
});
