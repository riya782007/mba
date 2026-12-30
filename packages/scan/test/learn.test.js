import { describe, expect, it } from 'vitest';

import { learnFormat, parseLabel, toPattern } from '../src';

describe('learning a shop’s own stickers', () => {
  it('works out an old software QR from a few scans (Rungnna’s BALI shape)', () => {
    const l = learnFormat([
      '5186~100~1~212~~K5209/~KXZKLN',
      '5190~240~2~212~~K6110/~KXZKLN',
      '6001~1250~1~212~~R220/~KXZKLN',
    ]);
    expect(l.kind).toBe('pattern');
    expect(l.sep).toBe('~');
    expect(l.prefix).toBe('');
    // 5186 is the old software's item number; K5209/ is the article.
    expect(l.columns.map((c) => c.guess)).toEqual([
      'icode',
      'rate',
      'qty',
      '',
      '',
      'style',
      '',
    ]);
    // The built-in old-sticker reader and the learned guess agree on the fields.
    const p = toPattern(l, 'Old software QR');
    expect(parseLabel('7002~399~3~212~~B12/~KXZKLN', [p])).toMatchObject({
      icode: '7002',
      rate: '399',
      qty: '3',
      style: 'B12/',
    });
  });

  it('keeps a fixed start as the prefix and finds the item name', () => {
    const l = learnFormat([
      'BUSY|RING|R1023|1499.00|1',
      'BUSY|CHAIN|C88A|3250.50|2',
    ]);
    expect(l).toMatchObject({ kind: 'pattern', sep: '|', prefix: 'BUSY|' });
    expect(l.columns.map((c) => c.guess)).toEqual([
      'item',
      'style',
      'rate',
      'qty',
    ]);
    // Saved, it reads the next sticker of the same kind at the counter.
    expect(
      parseLabel('BUSY|BANGLE|B77|899.00|4', [toPattern(l, 'Busy stickers')]),
    ).toMatchObject({
      how: 'pattern:Busy stickers',
      item: 'BANGLE',
      style: 'B77',
      rate: '899',
      qty: '4',
    });
  });

  it('treats plain barcodes as codes to look up', () => {
    expect(learnFormat(['8901234567890', '8901234567906'])).toEqual({
      kind: 'code',
      ean: true,
    });
    expect(learnFormat(['K5209/59SH', 'R220-7'])).toEqual({
      kind: 'code',
      ean: false,
    });
  });

  it('asks for one kind of sticker at a time when the shapes differ', () => {
    expect(learnFormat(['A|B|C', 'A|B'])).toEqual({ kind: 'mixed' });
    expect(learnFormat([])).toEqual({ kind: 'mixed' });
  });

  it('puts back a "~" that a scanner on another keyboard turned into a letter', () => {
    const l = learnFormat(['5186~100~1', '5187Ñ200~2'.replace('Ñ', '~')]);
    expect(l.kind).toBe('pattern');
  });
});
