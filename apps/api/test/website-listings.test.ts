import type { SiteCard } from '@mba/contracts';
import { describe, expect, it } from 'vitest';

import { buildLineSheet } from '../src/website-catalogue';
import { isGenericName, offer, productSeo, title } from '../src/website-core';

describe('offers, deterministic SEO content, and grouped trade line sheet', () => {
  it('computes true MRP savings and zero savings without inflating offers', () => {
    expect(offer(50000, 40000)).toEqual({
      savings: 10000,
      offerPct: 20,
      hasOffer: true,
    });
    expect(offer(40000, 40000)).toEqual({
      savings: 0,
      offerPct: 0,
      hasOffer: false,
    });
    expect(offer(35000, 40000)).toEqual({
      savings: 0,
      offerPct: 0,
      hasOffer: false,
    });
  });

  it('detects generic PIM/SKU names and builds deterministic SEO without shop geography', () => {
    expect(isGenericName('', 'BD001')).toBe(true);
    expect(isGenericName('bd001', 'BD001')).toBe(true);
    expect(isGenericName('ITEM 1204', 'X1')).toBe(true);
    expect(isGenericName('Kundan Pearl Drop', 'BD001')).toBe(false);

    expect(title('  ', 'NEJ-42')).toBe('NEJ-42');
    expect(title('  Lotus Choker ', 'NEJ-42')).toBe('Lotus Choker');

    const seoFallback = productSeo({
      shopName: 'Pearl House',
      name: '',
      sku: 'NEJ-42',
      category: 'Uncategorized',
      colour: 'Gold',
      description: '',
    });
    expect(seoFallback.title).toBe('NEJ-42 · Pearl House');
    expect(seoFallback.description).toBe(
      'NEJ-42 · Gold finish · Jewellery · Code NEJ-42',
    );
    expect(seoFallback.isGeneric).toBe(true);

    const seoSaved = productSeo({
      shopName: 'Pearl House',
      name: 'Kundan Choker',
      sku: 'NEJ-43',
      category: 'Necklaces',
      colour: 'Ruby',
      description: 'Hand-set brass choker with freshwater drops.',
    });
    expect(seoSaved).toEqual({
      title: 'Kundan Choker · Pearl House',
      description: 'Hand-set brass choker with freshwater drops.',
      isGeneric: false,
    });
  });

  it('groups all in-stock colours by photographed design for the trade line sheet', () => {
    const base: Omit<SiteCard, 'variant' | 'sku' | 'colour' | 'price'> = {
      product: 'prod-1',
      name: 'Meera Bangles',
      description: 'Gold finish',
      category: 'Bangles',
      mrp: 150000,
      image: null,
      savings: 30000,
      offerPct: 20,
      hasOffer: true,
    };

    const grouped = buildLineSheet([
      {
        ...base,
        variant: 'v-1',
        sku: 'MB-GLD',
        colour: 'Gold',
        price: 90000,
        photo: null,
      },
      {
        ...base,
        variant: 'v-2',
        sku: 'MB-SLV',
        colour: 'Silver',
        price: 92000,
        photo: 'org/1/catalogue/photo-1',
      },
      {
        ...base,
        product: 'prod-2',
        variant: 'v-3',
        sku: 'UNPHOTO-1',
        name: 'No Photo Ring',
        colour: 'Rose',
        price: 50000,
        photo: null,
      },
    ]);

    expect(grouped).toHaveLength(1);
    expect(grouped[0]?.product).toBe('prod-1');
    expect(grouped[0]?.photo).toBe('org/1/catalogue/photo-1');
    expect(grouped[0]?.colours).toEqual([
      { variant: 'v-1', sku: 'MB-GLD', colour: 'Gold', price: 90000 },
      { variant: 'v-2', sku: 'MB-SLV', colour: 'Silver', price: 92000 },
    ]);
  });
});
