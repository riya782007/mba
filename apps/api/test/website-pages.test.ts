import { randomUUID } from 'node:crypto';

import { campaignPage, socialProfile, storefrontCommand } from '@mba/contracts';
import { describe, expect, it, vi } from 'vitest';

import {
  buildStorefrontJsonLd,
  infoPageContent,
  safeJsonLd,
} from '../../storefront/app/seo';
import {
  buildCampaignUrl,
  DEFAULT_MEDIA,
  extractYoutubeId,
  loadLinksHub,
  loadPublicPage,
  recordAttribution,
  sanitizeAttribution,
  savePage,
} from '../src/website-pages';

describe('social landing page helpers and contracts', () => {
  it('extracts valid YouTube video IDs and rejects untrusted URLs', () => {
    expect(extractYoutubeId('dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(
      extractYoutubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5s'),
    ).toBe('dQw4w9WgXcQ');
    expect(
      extractYoutubeId('https://youtube.com/shorts/dQw4w9WgXcQ?feature=share'),
    ).toBe('dQw4w9WgXcQ');
    expect(extractYoutubeId('https://youtu.be/dQw4w9WgXcQ')).toBe(
      'dQw4w9WgXcQ',
    );
    expect(
      extractYoutubeId('https://evil.example/watch?v=dQw4w9WgXcQ'),
    ).toBeNull();
    expect(extractYoutubeId('javascript:alert(1)')).toBeNull();
    expect(extractYoutubeId('too-short')).toBeNull();
  });

  it('builds canonical UTM campaign URLs for every social platform', () => {
    expect(
      buildCampaignUrl({
        host: 'pearl.example.in',
        slug: 'bridal-reels',
        platform: 'instagram',
        content: 'Reel Hook 1',
      }),
    ).toBe(
      'https://pearl.example.in/p/bridal-reels?utm_source=instagram&utm_medium=paid-social&utm_campaign=bridal-reels&utm_content=reel-hook-1',
    );
    expect(
      buildCampaignUrl({
        host: 'pearl.example.in',
        slug: 'bio',
        platform: 'bio',
      }),
    ).toBe(
      'https://pearl.example.in/links?utm_source=bio&utm_medium=bio&utm_campaign=bio',
    );
    expect(DEFAULT_MEDIA.youtube).toBe('video');
    expect(DEFAULT_MEDIA.pinterest).toBe('discovery');
    expect(DEFAULT_MEDIA.google).toBe('cpc');
  });

  it('sanitizes UTM params and click IDs without storing PII', () => {
    const fb = sanitizeAttribution(
      new URLSearchParams('fbclid=IwAR12345&email=secret@example.com'),
      'Bridal-Reels',
    );
    expect(fb).toEqual({
      page: 'bridal-reels',
      source: 'facebook',
      medium: 'paid-social',
      campaign: 'bridal-reels',
    });

    const yt = sanitizeAttribution(
      new URLSearchParams(
        'utm_source=YouTube&utm_medium=Video&utm_campaign=Festive_26&utm_content=Short%20A',
      ),
      'festive-26',
    );
    expect(yt).toEqual({
      page: 'festive-26',
      source: 'youtube',
      medium: 'video',
      campaign: 'festive_26',
      content: 'short-a',
    });
  });

  it('validates strict Zod contracts and keeps apply at storefrontCommand.options[2]', () => {
    expect(
      campaignPage.safeParse({
        slug: 'bridal-edit',
        platform: 'pinterest',
        headline: 'Bridal Kundan Edit',
      }).success,
    ).toBe(true);
    expect(
      campaignPage.safeParse({
        slug: 'Bad Slug!',
        platform: 'pinterest',
        headline: 'Bridal',
      }).success,
    ).toBe(false);
    expect(
      socialProfile.safeParse({
        instagram: 'pearlhouse',
        whatsapp: '9876543210',
      }).success,
    ).toBe(false);
    expect(
      storefrontCommand.options[2].safeParse({
        action: 'apply',
        application: {
          name: 'Asha',
          phone: '9876543210',
          address: '12 Janpath New Delhi',
          state: '07',
        },
      }).success,
    ).toBe(true);
  });
});

describe('social landing page DB handlers and attribution', () => {
  const org = randomUUID();
  const user = randomUUID();
  const productA = randomUUID();
  const productB = randomUUID();

  it('rejects cross-org products on savePage and saves valid pages', async () => {
    const txBad = {
      execute: vi.fn().mockResolvedValueOnce({ rows: [] }),
    };
    await expect(
      savePage(txBad as never, org, user, {
        slug: 'bridal-drop',
        platform: 'instagram',
        active: true,
        headline: 'Bridal Drop',
        ctaLabel: 'Shop now',
        heroProduct: productA,
        products: [productA],
        sort: 'featured',
        bundleCta: false,
        showTrust: true,
        links: [],
      }),
    ).rejects.toMatchObject({ status: 404 });

    const txOk = {
      execute: vi
        .fn()
        .mockResolvedValueOnce({ rows: [{ id: productA }] })
        .mockResolvedValueOnce({ rows: [] }),
    };
    await expect(
      savePage(txOk as never, org, user, {
        slug: 'bridal-drop',
        platform: 'instagram',
        active: true,
        headline: 'Bridal Drop',
        ctaLabel: 'Shop now',
        heroProduct: productA,
        products: [productA],
        sort: 'featured',
        bundleCta: true,
        showTrust: true,
        links: [],
      }),
    ).resolves.toEqual({ slug: 'bridal-drop' });
  });

  it('returns 404 for draft or missing campaign pages and projects curated in-stock items for active pages', async () => {
    const txMissing = {
      execute: vi.fn().mockResolvedValueOnce({ rows: [] }),
    };
    await expect(
      loadPublicPage(txMissing as never, org, 'draft-drop'),
    ).rejects.toMatchObject({ status: 404 });

    const pageConfig = campaignPage.parse({
      slug: 'festive-drop',
      platform: 'youtube',
      active: true,
      headline: 'Festive Drop',
      products: [productA],
      sort: 'offers',
    });
    const txActive = {
      execute: vi
        .fn()
        .mockResolvedValueOnce({ rows: [{ config: pageConfig }] })
        .mockResolvedValueOnce({ rows: [{ revision: '1' }] })
        .mockResolvedValueOnce({
          rows: [
            {
              items: [
                {
                  variant: randomUUID(),
                  product: productA,
                  sku: 'SKU-A',
                  name: 'Kundan Choker',
                  colour: 'Gold',
                  category: 'Necklaces',
                  description: 'Kundan',
                  photo: null,
                  retail: true,
                  trade: false,
                  rate: 120000,
                  wholesale: null,
                  mrp: 150000,
                  available: 4,
                },
                {
                  variant: randomUUID(),
                  product: productB,
                  sku: 'SKU-B',
                  name: 'Other Item',
                  colour: 'Silver',
                  category: 'Earrings',
                  description: 'Silver',
                  photo: null,
                  retail: true,
                  trade: false,
                  rate: 50000,
                  wholesale: null,
                  mrp: null,
                  available: 2,
                },
              ],
              expires: Date.now() + 60000,
            },
          ],
        }),
    };
    const loaded = await loadPublicPage(txActive as never, org, 'festive-drop');
    expect(loaded.items).toHaveLength(1);
    expect(loaded.items[0]?.sku).toBe('SKU-A');
    expect(loaded.categories).toEqual(['Earrings', 'Necklaces']);
  });

  it('records daily attribution hits and builds links hub', async () => {
    const txAttr = { execute: vi.fn().mockResolvedValue({ rows: [] }) };
    await expect(
      recordAttribution(txAttr as never, org, 'view', {
        page: 'bridal-drop',
        source: 'instagram',
        medium: 'paid-social',
        campaign: 'bridal-drop',
      }),
    ).resolves.toEqual({ ok: true });

    const txHub = {
      execute: vi
        .fn()
        .mockResolvedValueOnce({
          rows: [
            {
              id: randomUUID(),
              version: 1,
              updated: '2026-12-14',
              config: campaignPage.parse({
                slug: 'reels-edit',
                platform: 'instagram',
                active: true,
                headline: 'Reels Edit',
              }),
            },
          ],
        })
        .mockResolvedValueOnce({ rows: [{ revision: '1' }] })
        .mockResolvedValueOnce({
          rows: [{ items: [], expires: Date.now() + 60000 }],
        }),
    };
    const hub = await loadLinksHub(txHub as never, org, {
      slug: 'pearl-house',
      name: 'Pearl House',
      retail: true,
      trade: false,
      shipping: 8000,
      minimum: 300000,
      accent: '#155749',
      account: 'Razorpay',
      social: { instagram: 'pearlhouse' },
    });
    expect(hub.pages).toHaveLength(1);
    expect(hub.pages[0]?.slug).toBe('reels-edit');
    expect(hub.social.instagram).toBe('pearlhouse');
  });
});

describe('storefront JSON-LD and linked trust info pages', () => {
  it('escapes HTML tags in JSON-LD and builds valid Product & CollectionPage schemas', () => {
    expect(
      safeJsonLd({ name: '</script><script>alert(1)</script>' }),
    ).not.toContain('<');
    const brand = {
      name: 'Pearl House',
      accent: '#155749',
      retail: true,
      trade: true,
      minimum: 300000,
      shipping: 8000,
      social: { instagram: 'pearlhouse', city: 'New Delhi' },
    };
    const prodLd = buildStorefrontJsonLd({
      brand,
      host: 'pearl.example.in',
      path: ['shop', 'Earrings', 'NEJ-1'],
      item: {
        variant: 'v1',
        product: 'p1',
        sku: 'NEJ-1',
        name: 'Pearl Drops',
        description: 'Handcrafted',
        colour: 'Gold',
        category: 'Earrings',
        price: 125000,
        mrp: 150000,
        image: null,
        savings: 25000,
        offerPct: 17,
        hasOffer: true,
      },
    });
    expect(prodLd).toMatchObject({
      '@type': 'Product',
      sku: 'NEJ-1',
      offers: { priceCurrency: 'INR', price: '1250.00' },
    });

    for (const slug of [
      'about',
      'shipping',
      'returns',
      'size-guide',
      'faq',
      'contact',
      'privacy',
      'terms',
    ] as const) {
      const content = JSON.stringify(
        infoPageContent(slug, brand),
      ).toLowerCase();
      expect(content).not.toContain('whatsapp');
      expect(content).not.toContain('blythe');
      expect(content).not.toContain('yogendra');
    }
  });
});
