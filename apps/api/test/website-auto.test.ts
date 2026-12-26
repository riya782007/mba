import { expect, it } from 'vitest';

import { siteSlugs } from '../src/website-auto';

const id = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
it('names a new shop website after the shop, with a short code as fallback', () => {
  expect(siteSlugs('Pearl House', id)).toEqual([
    'pearl-house',
    'pearl-house-4a5b',
    'pearl-house-3f4a5b',
  ]);
  expect(siteSlugs('Café Rāga & Sons!', id)[0]).toBe('cafe-raga-sons');
});
it('never takes a reserved or too-short name', () => {
  expect(siteSlugs('Admin', id)).toEqual(['shop-4a5b', 'shop-3f4a5b']);
  expect(siteSlugs('आभूषण', id)).toEqual(['shop-4a5b', 'shop-3f4a5b']);
  expect(siteSlugs('AB', id)[0]).toBe('shop-4a5b');
});
it('keeps every address within the 40-character limit', () => {
  for (const slug of siteSlugs('x'.repeat(80), id)) {
    expect(slug.length).toBeLessThanOrEqual(40);
    expect(slug).toMatch(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/);
  }
});
