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

describe('Newvora label payloads reach the bill unchanged', () => {
  it('reads the compact rj2 QR rate in paise and its packet', () => {
    expect(scan('{"s":"R1023","r":149900,"q":6}')).toEqual({
      code: 'R1023',
      pieces: 6,
      rate: 149900,
      kind: 'item',
    });
    // ₹360 sticker bills ₹360 a piece, not ₹36,000.
    expect(scan('{"s":"chain7","r":36000,"q":1}').rate).toBe(36000);
  });
  it('leaves other JSON stickers to the general reader', () => {
    expect(scan('{"s":"R1","extra":1}').code).not.toBe('R1');
  });
  it('bills a packet SKU sticker as its pieces', () => {
    expect(scan('BOX:R1023:6')).toMatchObject({ code: 'R1023', pieces: 6 });
  });
});

describe('Packet integrity across readers', () => {
  it('accepts reordered compact values without scaling paise twice', () => {
    expect(scan('{"q":"6","s":"ring","r":36050}')).toEqual({
      code: 'RING',
      pieces: 6,
      rate: 36050,
      kind: 'item',
    });
    expect(scan('{"s":"A","r":1,"q":1}').rate).toBe(1);
    expect(legacySticker('{"s":"ring","r":36050,"q":6}')).toBeUndefined();
  });
  it.each([
    '{"s":"A","r":true}',
    '{"s":"A","q":0}',
    '{"s":"A","r":10.5}',
    '{"s":"A","q":null}',
    '{"s":"A","q":1.1}',
  ])('rejects invalid compact fields %s', (raw) =>
    expect(() => scan(raw)).toThrow(),
  );
});
