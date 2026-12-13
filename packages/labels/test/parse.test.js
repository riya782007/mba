import { it, describe, expect } from 'vitest';
import { labelArtworkGeometry } from '../src/label-artwork';
import { DEFAULT_CFG } from '../src/layout';
describe('sticker QR is printable (owner, 22 Oct: some scanned only after many tries, some never)', () => {
  it("the shop sticker's QR prints with 3-dot squares that fit the 15 mm sticker (24 Oct: one scan, every time)", () => {
    const p = {
      id: 'x',
      code: 'RLYI848MOV2',
      item: 'BANGLES',
      type: 'PCS',
      style: '25061',
      color: 'MIX',
      tk: '',
      rate: 39600,
      pack: 1,
      barcodes: [],
    };
    const g = labelArtworkGeometry(DEFAULT_CFG, p, 1);
    expect(g.qr.moduleDots).toBe(3);
    expect(g.qr.sizeDots).toBeLessThanOrEqual(g.height - 4);
  });
});
