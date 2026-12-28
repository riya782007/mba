import { describe, expect, it } from 'vitest';

import { selectedShops, shopModules } from '../lib/shop-navigation';

const a = {
  id: 'shop A',
  name: 'Jewels',
  owner: true,
  features: [
    'billing',
    'catalogue_stock',
    'erp',
    'ai_labels',
    'website_trade',
  ] as const,
};
const b = { ...a, id: 'shop B', owner: false };
describe('shared shop navigation', () => {
  it('shows exactly one storefront on the trade or retail plan and routes ERP with the same shop and language', () => {
    const links = shopModules(a, 'hi');
    expect(links.map((m) => m.href)).toEqual(
      ['labels', 'billing', 'catalogue', 'website', 'erp'].map(
        (path) => '/hi/' + path + '?shop=shop%20A',
      ),
    );
    expect(links.every((m) => m.active)).toBe(true);
    expect(
      shopModules(
        { ...a, features: [...a.features, 'website_retail'] },
        'en',
      ).filter((m) => m.key === 'website_retail'),
    ).toHaveLength(1);
    expect(shopModules(b, 'en').some((m) => m.key === 'website_retail')).toBe(
      false,
    );
  });
  it('retains billing history and owner setup while sending locked modules to plans', () => {
    const links = shopModules({ ...a, features: [] }, 'en');
    expect(links.every((m) => !m.active)).toBe(true);
    expect(links.filter((m) => m.available).map((m) => m.key)).toEqual([
      'billing',
      'website_retail',
    ]);
    expect(links.find((m) => m.key === 'erp')?.href).toBe('/en/plans');
  });
  it('never falls back to all shops on an individual shop screen', () => {
    expect(selectedShops([a, b])).toEqual([a, b]);
    expect(selectedShops([a, b], a.id, a.name)).toEqual([a]);
    expect(selectedShops([a, b], 'retired', b.name)).toEqual([]);
    expect(selectedShops([a, b], undefined, a.name)).toEqual([]);
    expect(selectedShops([b], undefined, b.name)).toEqual([b]);
  });
});
