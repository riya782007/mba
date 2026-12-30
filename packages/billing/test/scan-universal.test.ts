import type { Pattern } from '@mba/scan';
import { describe, expect, it } from 'vitest';

import { legacySticker, matchesSticker, scan } from '../src/index';

describe('Phase C — universal POS scan() parser', () => {
  it('parses BOX:<sku>:<N> multi-piece carton scans', () => {
    expect(scan('BOX:rng-104:12')).toEqual({
      code: 'RNG-104',
      pieces: 12,
      rate: undefined,
      kind: 'box',
    });
  });

  it('strips Code 39 start/stop asterisks cleanly', () => {
    expect(scan('*KDN-22*')).toMatchObject({
      code: 'KDN-22',
      pieces: 1,
      rate: undefined,
      kind: 'item',
    });
  });

  it('parses location & carton QR prefixes without failing', () => {
    expect(scan('RJLOC|G-R1-B2')).toEqual({
      code: 'RJLOC|G-R1-B2',
      pieces: 1,
      rate: undefined,
      kind: 'location',
    });
    expect(scan('CARTON|CTN-09')).toEqual({
      code: 'CARTON|CTN-09',
      pieces: 1,
      rate: undefined,
      kind: 'carton',
    });
  });

  it('extracts SKU from /p/<sku> and ?sku= storefront URLs', () => {
    expect(scan('https://cpjewels.newvora.in/p/rng-104')).toMatchObject({
      code: 'RNG-104',
      pieces: 1,
      rate: undefined,
    });
    expect(scan('https://cpjewels.in/item?sku=kdn99&qty=6&rate=125')).toEqual({
      code: 'KDN99',
      pieces: 6,
      rate: 12500,
      kind: 'item',
    });
  });

  it('forwards per-shop scanPatterns into parseLabel', () => {
    const customPattern: Pattern = {
      id: 'busy-1',
      name: 'Busy Pipe',
      sep: '|',
      count: 2,
      prefix: 'BUSY|',
      map: ['style', 'rate'],
      rateDiv: 1,
    };
    const res = scan('BUSY|RING22|450', [customPattern]);
    expect(res.code).toBe('RING22');
    expect(res.rate).toBe(45000);
  });

  it('keeps standard RJ2 short QR parsing intact', () => {
    expect(scan('RJ2-ABCD1234-6-32000')).toMatchObject({
      code: 'ABCD1234',
      pieces: 6,
      rate: 32000,
    });
  });
});

describe('Shop-specific sticker learning', () => {
  it('preserves the pack and cost on old stock, and accepts a plain supplier barcode', () => {
    const tag = legacySticker('202~24~12~183~~K5208/K-LT~W/LP/B');
    const simple = legacySticker('000408');
    if (!tag || !simple) throw new Error('Expected valid labels');
    expect(matchesSticker(tag, 12, 2400)).toBe(true);
    expect(matchesSticker(tag, 1, 2400)).toBe(false);
    expect(matchesSticker(tag, 12, 2401)).toBe(false);
    expect(matchesSticker(simple, 6, 12500)).toBe(true);
    expect(matchesSticker(tag, 12.5, 2400)).toBe(false);
  });
  it.each([
    'CARTON|10',
    '*RJ2-TEST-2-400*',
    'RJLOC|23',
    'BOX:X:5',
    'https://example.org/p/X',
    '__proto__',
    'constructor',
  ])('rejects %s', (raw) => expect(legacySticker(raw)).toBeUndefined());
});
