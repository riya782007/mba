import { describe, expect, it } from 'vitest';

import {
  alignmentCorrection,
  blankProduct,
  buildAlignmentRulerSvg,
  cellBox,
  defaultProfile,
  layout,
  mediaSize,
  stickerProof,
  tscCommands,
  validateLabelBitmapJob,
  validateLabelPrint,
} from '../src';
import { labelPayloadText } from '../src/label-artwork';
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

it('prints the measured A4 grid, including both margins and every die-cut', () => {
  const sheet = layout('Demo', {
    ...defaultProfile,
    preset: 'die-65',
    offX: 0,
  });
  const grid = buildAlignmentRulerSvg(sheet);
  expect(grid).toContain('width="210mm" height="297mm"');
  expect(grid.match(/stroke-dasharray/g)).toHaveLength(65);
  expect(grid).toContain('x="4.50" y="11.20"');
  expect(grid).toContain('x="165.70" y="265.60"');
  const result = alignmentCorrection(sheet, 1, -0.5, 2, -1.2);
  expect(result).toEqual({
    offX: -1,
    offY: 0.5,
    customGapX: 2,
    customGapY: 0.1,
  });
  expect(alignmentCorrection(sheet, 0, 0, 25, 0)).toBeUndefined();
  expect(alignmentCorrection(sheet, Infinity, 0, 0, 0)).toBeUndefined();
  expect(alignmentCorrection(cfg, 0, 0, 0, 1)).toBeUndefined();
});
it('guards the physical edges before a browser or direct roll run', () => {
  expect(mediaSize(layout('Demo', defaultProfile))).toEqual({
    width: 104,
    height: 15,
  });
  for (const shift of [{ offX: -4 }, { offX: 4 }, { offY: -4 }, { offY: 4 }]) {
    expect(() => validateLabelPrint({ ...cfg, ...shift }, [sample])).toThrow(
      /roll edge/,
    );
    expect(() =>
      validateLabelBitmapJob({ ...cfg, ...shift }, [sample]),
    ).toThrow(/roll edge/);
  }
  expect(() =>
    validateLabelPrint({ ...cfg, offX: 0.5, offY: -0.5 }, [sample]),
  ).not.toThrow();
});

describe('SKU labels keep the packet size', () => {
  const pp = { id: 'x', code: 'R1023', pack: 6, rate: 36000 } as never;
  it('puts BOX:sku:pack in a QR and Code 128 packet label', () => {
    expect(
      labelPayloadText(
        { format: 'shop', payloadMode: 'sku', symbology: 'qr' },
        pp,
      ),
    ).toBe('BOX:R1023:6');
    expect(
      labelPayloadText(
        { format: 'shop', payloadMode: 'sku', symbology: 'code128' },
        pp,
      ),
    ).toBe('BOX:R1023:6');
  });
  it('keeps EAN-13 as the plain code and loose pieces as the SKU', () => {
    expect(
      labelPayloadText(
        { format: 'shop', payloadMode: 'sku', symbology: 'ean13' },
        pp,
      ),
    ).toBe('R1023');
    expect(
      labelPayloadText(
        { format: 'shop', payloadMode: 'sku', symbology: 'qr' },
        {
          ...(pp as object),
          pack: 1,
        } as never,
      ),
    ).toBe('R1023');
  });
});

it('uses one packet payload on paper and TSPL and prevents an oversized row', () => {
  const job = { ...sample, qtyOnLabel: 6 };
  const roll = { ...cfg, symbology: 'qr' as const, rollLimitMm: 50 };
  expect(tscCommands(roll, [job])).toContain(stickerProof(roll, job).payload);
  const narrow = { ...roll, rollLimitMm: 49.5 };
  expect(() => stickerProof(narrow, job)).toThrow(/Row needs 50/);
  expect(() => validateLabelBitmapJob(narrow, [job])).toThrow(/Row needs 50/);
  expect(() => tscCommands(narrow, [job])).toThrow(/Row needs 50/);
  expect(() =>
    stickerProof({ ...roll, cols: 2, gapX: 2, rollLimitMm: 100 }, job),
  ).toThrow(/Row needs 102/);
});
