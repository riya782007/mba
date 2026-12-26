import { expect, it } from 'vitest';

import {
  blankProduct,
  cellBox,
  defaultProfile,
  layout,
  stickerProof,
  validateLabelPrint,
} from '../src';
import { renderLabelSvg } from '../src/label-artwork';
const sample = {
  p: { ...blankProduct(), item: 'Ring', code: 'ABC123DEF456', rate: 14900 },
  qtyOnLabel: 1,
  copies: 1,
};
const cfg = layout('Test', {
  ...defaultProfile,
  preset: '50x25',
  offX: 0,
  symbology: 'code128',
  payloadMode: 'sku',
});
it('preserves quiet zones and whole printer dots at both resolutions', () => {
  for (const dpi of [203, 300] as const) {
    const proof = stickerProof({ ...cfg, dpi }, sample);
    expect(proof.payload).toBe(sample.p.code);
    expect(proof.moduleDots).toBe(dpi === 203 ? 2 : 3);
    const svg = renderLabelSvg({ ...cfg, dpi }, sample.p, 1);
    const bars = [...svg.matchAll(/M([0-9.]+) [0-9.]+h([0-9.]+)v/g)];
    expect(bars.length).toBeGreaterThan(20);
    for (const [, x, w] of bars) {
      expect(Number.isInteger(Number(x))).toBe(true);
      expect(Number(w) % proof.moduleDots).toBe(0);
    }
  }
  expect(stickerProof(cfg, { ...sample, qtyOnLabel: 12 }).payload).toBe(
    'BOX:ABC123DEF456:12',
  );
  expect(() => stickerProof(cfg, { ...sample, qtyOnLabel: 10000 })).toThrow(
    /9999/,
  );
  expect(() => stickerProof({ ...cfg, w: 20 }, sample)).toThrow(/does not fit/);
  expect(() =>
    stickerProof(cfg, { ...sample, p: { ...sample.p, code: 'ABC₹' } }),
  ).toThrow(/ASCII/);
});
it('prevents switched symbologies, EAN changes and packet undercounts', () => {
  const ean = { ...cfg, symbology: 'ean13' as const };
  const product = { ...sample, p: { ...sample.p, code: '8901234567890' } };
  expect(stickerProof(ean, product).payload).toBe('8901234567890');
  for (const code of ['ABC', '8901234567891', '890123456789'])
    expect(() =>
      stickerProof(ean, { ...sample, p: { ...sample.p, code } }),
    ).toThrow(/EAN-13/);
  expect(() => stickerProof(ean, { ...product, qtyOnLabel: 2 })).toThrow(
    /EAN-13/,
  );
});
it('checks the far edge of each measured A4 sheet, offsets and skipped cells', () => {
  for (const preset of [
    'die-65',
    'die-48',
    'die-40',
    'die-24',
    'die-64',
  ] as const) {
    const sheet = layout('Test', {
      ...defaultProfile,
      offX: 0,
      preset,
      dpi: 300,
      symbology: 'code128',
      payloadMode: 'sku',
    });
    const cell = cellBox(sheet, sheet.cols - 1, sheet.rows - 1);
    expect(cell.x + sheet.w).toBeLessThanOrEqual(210);
    expect(cell.y + sheet.h).toBeLessThanOrEqual(297);
    expect(() => validateLabelPrint(sheet, [sample])).not.toThrow();
    expect(() => validateLabelPrint({ ...sheet, offX: 15 }, [sample])).toThrow(
      /fit/,
    );
    expect(() =>
      validateLabelPrint({ ...sheet, startCell: sheet.rows * sheet.cols }, [
        sample,
      ]),
    ).toThrow(/fit/);
  }
});
