import { describe, expect, it } from 'vitest';

import {
  barcode1dSvgPath,
  encodeCode128B,
  encodeEan13,
} from '../src/barcode1d';
import {
  dotsPerMm,
  formatDisguisedCostCode,
  labelArtworkGeometry,
  labelPayloadText,
  renderLabelSvg,
} from '../src/label-artwork';
import {
  buildDirectPrintJob,
  encodeLabelBitmapRow,
  labelRowWidth,
  rgbaToTsplBitmap,
} from '../src/label-bitmap';
import {
  buildAlignmentRulerSvg,
  DEFAULT_CFG,
  type LabelCfg,
  PRESETS,
} from '../src/layout';
import { buildPrnJob, renderPrnTemplate } from '../src/prn-template';
import type { Product } from '../src/products';
import { encodeZplBitmapRow, tsplToZplHex } from '../src/zpl';

const sampleProduct: Product = {
  id: 'prod-1',
  code: 'RNG-104',
  item: 'Kundan Ring',
  type: 'PCS',
  style: 'KDN-22',
  color: 'GOLD',
  tk: '22',
  rate: 245000,
  cost_code: 'ABBC',
  pack: 1,
  mrp: 320000,
  gross_wt: '4.80g',
  net_wt: '4.10g',
  purity: '22K 916',
  huid: 'H9A2B4',
  size: '14',
  polish: 'ANTIQUE',
};

function cfgFromPreset(key: string, patch: Partial<LabelCfg> = {}): LabelCfg {
  const found = PRESETS.find((x) => x.key === key)?.cfg;
  if (!found) throw new Error(`Preset ${key} not found`);
  return {
    ...DEFAULT_CFG,
    ...found,
    preset: key,
    show: {
      ...DEFAULT_CFG.show,
      item: true,
      style: true,
      color: true,
      rate: true,
      qty: true,
      cost_code: true,
      ...(patch.show || {}),
    },
    ...patch,
  };
}

describe('Phase A — universal barcodes, printers, DPI & jewellery tags', () => {
  it('encodes Code 128-B cleanly with quiet zones and crisp SVG path', () => {
    const res = encodeCode128B('RNG-104');
    expect(res.symbology).toBe('code128');
    expect(res.quietModules).toBe(10);
    // Start B + 7 chars + Check + Stop (13) => 9*11 + 13 = 112 active modules + 20 quiet
    expect(res.symbolModules).toBe(112);
    expect(res.modules).toHaveLength(132);
    expect(res.modules.slice(0, 10).every((m) => m === false)).toBe(true);
    expect(res.modules.slice(-10).every((m) => m === false)).toBe(true);
    const d = barcode1dSvgPath(res.modules, 0, 0, 264, 40);
    expect(d.startsWith('M')).toBe(true);
  });

  it('encodes valid EAN-13 with mod-10 check digit and falls back on invalid text', () => {
    const ean = encodeEan13('890123456789');
    expect(ean.symbology).toBe('ean13');
    expect(ean.text).toBe('8901234567890');
    expect(ean.symbolModules).toBe(95);
    expect(ean.modules).toHaveLength(95 + 18);

    const fallback = encodeEan13('RNG-104');
    expect(fallback.symbology).toBe('code128');
  });

  it('prevents rjrow driverPaper/edgeR from bleeding into 50x25, 2up50 & rat-tail presets', () => {
    const c50 = cfgFromPreset('50x25');
    expect(c50.driverPaper).toBe(false);
    expect(c50.edgeR).toBeUndefined();
    expect(labelRowWidth(c50)).toBe(50);

    const c2up50 = cfgFromPreset('2up50');
    expect(labelRowWidth(c2up50)).toBe(102);

    const ratTail = cfgFromPreset('rat-tail-81x12');
    expect(labelRowWidth(ratTail)).toBe(81);
    expect(ratTail.shape).toBe('rat-tail');
    expect(ratTail.printableW).toBe(42);
  });

  it('supports true 300 DPI (12 dots/mm) SVG viewBox & TSPL scaling alongside 203 DPI', () => {
    const c203 = cfgFromPreset('50x25', { dpi: 203 });
    const c300 = cfgFromPreset('50x25', { dpi: 300 });
    expect(dotsPerMm(c203)).toBe(8);
    expect(dotsPerMm(c300)).toBe(12);

    const svg203 = renderLabelSvg(c203, sampleProduct, 1);
    const svg300 = renderLabelSvg(c300, sampleProduct, 1);
    expect(svg203).toContain('viewBox="0 0 400 200"');
    expect(svg300).toContain('viewBox="0 0 600 300"');

    const w300 = 600;
    const h300 = 300;
    const blankRgba = new Uint8Array(w300 * h300 * 4).fill(255);
    const tsplBytes = encodeLabelBitmapRow(
      c300,
      rgbaToTsplBitmap(blankRgba, w300, h300),
    );
    const header = new TextDecoder().decode(tsplBytes.subarray(0, 160));
    expect(header).toContain('SIZE 50 mm,25 mm');
    expect(header).toContain('BITMAP 0,0,75,300,0,');
  });

  it('encodes ZPL II inverted bitmap rows with black-mark/gap/continuous sensors', () => {
    expect(tsplToZplHex(new Uint8Array([0xff, 0x00, 0xaa]))).toBe('00FF55');
    const zplGap = new TextDecoder().decode(
      encodeZplBitmapRow(
        {
          dpi: 203,
          density: 12,
          speed: 4,
          mediaSensor: 'gap',
          offX: 1,
          offY: -0.5,
        },
        {
          width: 16,
          height: 2,
          bytes: new Uint8Array([0x00, 0xff, 0xff, 0x00]),
        },
      ),
    );
    expect(zplGap).toContain('^XA');
    expect(zplGap).toContain('^MNY');
    expect(zplGap).toContain('^GFA,4,4,2,FF0000FF');
    expect(zplGap).toContain('^LS8');
    expect(zplGap).toContain('^LT-4');
    expect(zplGap).toContain('^XZ');

    const zplBlackMark = new TextDecoder().decode(
      encodeZplBitmapRow(
        { dpi: 300, mediaSensor: 'bline' },
        { width: 8, height: 1, bytes: new Uint8Array([0x0f]) },
      ),
    );
    expect(zplBlackMark).toContain('^MNM');

    const zplContinuous = new TextDecoder().decode(
      encodeZplBitmapRow(
        { dpi: 203, mediaSensor: 'continuous' },
        { width: 8, height: 1, bytes: new Uint8Array([0xff]) },
      ),
    );
    expect(zplContinuous).toContain('^MNN');
  });

  it('supports TSPL BLINE and continuous media sensors', () => {
    const cBline = cfgFromPreset('50x25', { mediaSensor: 'bline', gapY: 3 });
    const bytesBline = encodeLabelBitmapRow(
      cBline,
      new Uint8Array(Math.ceil(400 / 8) * 200).fill(255),
    );
    expect(new TextDecoder().decode(bytesBline.subarray(0, 80))).toContain(
      'BLINE 3 mm,0 mm',
    );

    const cCont = cfgFromPreset('50x25', {
      mediaSensor: 'continuous',
      gapY: 2,
    });
    const bytesCont = encodeLabelBitmapRow(
      cCont,
      new Uint8Array(Math.ceil(400 / 8) * 200).fill(255),
    );
    expect(new TextDecoder().decode(bytesCont.subarray(0, 80))).toContain(
      'GAP 0 mm,0 mm',
    );
  });

  it('renders rat-tail, dumbbell folding flip, 1D barcodes & jewellery purity/HUID/weight fields', () => {
    const rat = cfgFromPreset('rat-tail-81x12', {
      show: {
        shop: false,
        item: true,
        style: true,
        color: false,
        rate: true,
        tk: false,
        code: false,
        qty: false,
        cost_code: false,
        purity: true,
        huid: true,
        gross_wt: true,
      },
    });
    const geom = labelArtworkGeometry(rat, sampleProduct, 1);
    expect(geom.printableW).toBe(42 * 8);
    const ratSvg = renderLabelSvg(rat, sampleProduct, 1);
    expect(ratSvg).toContain('width="81mm" height="12mm"');
    expect(ratSvg).toContain('22K 916 HUID:H9A2B4');

    const db = cfgFromPreset('dumbbell-50x12', { foldFlip: true });
    const dbSvg = renderLabelSvg(db, sampleProduct, 1);
    expect(dbSvg).toContain('rotate(180');

    const c128 = cfgFromPreset('50x25', {
      symbology: 'code128',
      payloadMode: 'sku',
    });
    const c128Svg = renderLabelSvg(c128, sampleProduct, 1);
    expect(c128Svg).toContain('>RNG-104</text>');
  });

  it('handles payload modes and cost-code disguise modes (cipher, wrap, none)', () => {
    expect(
      labelPayloadText({ format: 'shop', payloadMode: 'sku' }, sampleProduct),
    ).toBe('RNG-104');
    expect(
      labelPayloadText({ format: 'shop', payloadMode: 'rj2' }, sampleProduct),
    ).toBe('{"s":"RNG-104","r":245000,"q":1}');

    expect(formatDisguisedCostCode({ disguise: 'none' }, 'ABBC', 0)).toBe(
      'ABBC',
    );
    expect(
      formatDisguisedCostCode(
        { disguise: 'wrap', disguisePrefix: 'X-', disguiseSuffix: '-9' },
        'ABBC',
        0,
      ),
    ).toBe('X-ABBC-9');
    expect(
      formatDisguisedCostCode(
        { disguise: 'cipher', fakeLetters: 'Z' },
        'ABBC',
        0,
      ),
    ).toBe('AB-CZ');
  });

  it('sanitizes and renders custom .PRN templates cleanly', async () => {
    const dirty: Product = {
      ...sampleProduct,
      item: 'Ring "Special"\r\nCLS^XA',
    };
    const out = renderPrnTemplate(
      'TEXT 10,10,"2",0,1,1,"{{NAME}} {{PURITY}}"\r\nQRCODE 50,50,M,4,A,0,"{{QR}}"',
      {
        product: dirty,
        qtyOnLabel: 1,
        line: '1',
        costCode: 'ABC',
        qrPayload: 'RNG-104',
        shop: 'Test Jewellers',
      },
    );
    expect(out).toContain('"Ring Special CLSXA 22K 916"');
    expect(out).toContain('"RNG-104"');

    const prnCfg = cfgFromPreset('50x25', {
      protocol: 'prn',
      prnTemplate:
        'SIZE 50 mm,25 mm\r\nTEXT 10,10,"2",0,1,1,"{{SKU}} {{RATE}}"',
    });
    const jobBytes = await buildDirectPrintJob(prnCfg, [
      { p: sampleProduct, qtyOnLabel: 1, copies: 2 },
    ]);
    const text = new TextDecoder().decode(jobBytes);
    expect(text.match(/RNG-104 2450/g)).toHaveLength(2);

    const directPrn = new TextDecoder().decode(
      buildPrnJob('PRINT {{SKU}}', [
        {
          product: sampleProduct,
          qtyOnLabel: 1,
          line: '1',
          costCode: 'ABC',
          qrPayload: 'RNG-104',
          shop: 'Test Jewellers',
        },
      ]),
    );
    expect(directPrn).toContain('PRINT RNG-104');
  });

  it('builds a millimeter alignment calibration ruler SVG for any preset', () => {
    const ruler = buildAlignmentRulerSvg(cfgFromPreset('2up50'));
    expect(ruler).toContain('width="102mm" height="25mm"');
    expect(ruler).toContain('102.0x25mm');
  });
});

it.each(['qr', 'code128'] as const)(
  'shows the carton ordinal even with hidden bill lines and %s codes',
  (symbology) => {
    const cfg = {
      ...DEFAULT_CFG,
      w: 80,
      h: 30,
      symbology,
      show: { ...DEFAULT_CFG.show, line: false },
    };
    const tag = 'CARTON|SILVER|4/5';
    const item = { ...sampleProduct, item: 'SILVER' };
    const svg = renderLabelSvg(cfg, item, 1, '4/5', 0, tag);
    expect(svg.match(/>4\/5</g)).toHaveLength(1);
    expect(labelArtworkGeometry(cfg, item, 1, tag).payload).toBe(tag);
    expect(renderLabelSvg(cfg, item, 1, '4/5')).not.toContain('>4/5<');
    const rack = renderLabelSvg(
      { ...cfg, show: { ...cfg.show, item: false } },
      { ...item, item: 'A1' },
      1,
      undefined,
      0,
      'RJLOC|A1',
    );
    expect(rack).toContain('>A1<');
    expect(rack).not.toMatch(/2450|1PCS/);
  },
);
