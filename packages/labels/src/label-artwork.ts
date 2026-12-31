import { ownPayload, parseLabel } from '@mba/scan';
import qrcode from 'qrcode-generator';

import { barcode1dSvgPath, encodeBarcode1d, encodeEan13 } from './barcode1d';
import { printedCostCode } from './label-cost-code';
import { orderedLines } from './label-order';
import { labelRate, rateMark } from './label-tspl';
import type { LabelCfg } from './layout';
import type { Product } from './products';
import { toPaise } from './products';
import { productForLabel } from './purchase-labels';

/** Legacy default constant: a 203 dpi head has eight addressable dots per millimetre. */
export const LABEL_DOTS_PER_MM = 8;

export const dotsPerMm = (cfg?: { dpi?: 203 | 300 }): 8 | 12 =>
  cfg?.dpi === 300 ? 12 : LABEL_DOTS_PER_MM;

export const QR_QUIET_MODULES = 2;
/** mm kept clear above and below the sticker QR, so a sticker sitting a little off never loses the QR's edge. */
export const QR_SAFE_MM = 2;
const dotAt = (mm: number, dpm: 8 | 12 = LABEL_DOTS_PER_MM) =>
  Math.round(mm * dpm);
const escapeXml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&apos;',
      })[c] ?? c,
  );
// eslint-disable-next-line no-control-regex -- reject scanner and printer controls
const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
const qrCache = new Map<
  string,
  { modules: number; moduleDots: number; sizeDots: number; path: string }
>();

/** QR paths use integer printer dots, including the full four-module quiet zone. */
export function labelQr(
  text: string,
  requestedMm: number,
  roomMm = requestedMm,
  dpm: 8 | 12 = LABEL_DOTS_PER_MM,
) {
  const key = `${dpm}\u0000${requestedMm}\u0000${roomMm}\u0000${text}`,
    hit = qrCache.get(key);
  if (hit) return hit;
  // The shop's short sticker QR (capitals, digits, "-") uses the QR's compact alphanumeric mode and its
  // strongest error correction (H: still read with ~30% of squares smudged). That makes it 25 × 25 squares,

  // and sturdier than it. Other QRs keep level M.
  const alnum = /^[0-9A-Z $%*+\-./:]+$/.test(text);

  // every sticker must scan first time); if none fits, the smallest QR.
  const make = (ecc: 'H' | 'Q' | 'M' | 'L') => {
    const q = qrcode(0, ecc);
    q.addData(text, alnum ? 'Alphanumeric' : 'Byte');
    q.make();
    return q;
  };

  const minPreferred = dpm === 12 ? 4 : 3;
  const minDots = dpm === 12 ? 3 : 2;
  let qr = make('L');
  for (const ecc of ['H', 'Q', 'M'] as const) {
    const q = make(ecc);
    if (
      (q.getModuleCount() + QR_QUIET_MODULES * 2) * minPreferred <=
      dotAt(roomMm, dpm)
    ) {
      qr = q;
      break;
    }
  }
  const modules = qr.getModuleCount(),
    cells = modules + QR_QUIET_MODULES * 2;

  let moduleDots = Math.max(
    minDots,
    Math.floor(dotAt(requestedMm, dpm) / cells),
  );
  if (moduleDots < minPreferred && cells * minPreferred <= dotAt(roomMm, dpm)) {
    moduleDots = minPreferred;
  }
  const sizeDots = cells * moduleDots;
  let path = '';
  for (let r = 0; r < modules; r++) {
    let start = -1;
    for (let c = 0; c <= modules; c++) {
      const dark = c < modules && qr.isDark(r, c);
      if (dark && start < 0) start = c;
      if (!dark && start >= 0) {
        const x = (start + QR_QUIET_MODULES) * moduleDots,
          y = (r + QR_QUIET_MODULES) * moduleDots;
        const w = (c - start) * moduleDots;
        path += `M${x} ${y}h${w}v${moduleDots}h-${w}z`;
        start = -1;
      }
    }
  }
  const result = { modules, moduleDots, sizeDots, path };
  if (qrCache.size >= 3000) qrCache.delete(qrCache.keys().next().value ?? '');
  qrCache.set(key, result);
  return result;
}

function textSvg(
  value: string,
  x: number,
  y: number,
  size: number,
  maxWidth: number,
  weight = 600,
) {
  const text = clean(value);
  if (!text || maxWidth <= 0) return '';
  // The explicit length makes long style/color names fit without clipping their ends.
  const width = Math.min(
    maxWidth,
    Math.max(size * 0.45, [...text].length * size * 0.56),
  );
  return `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" textLength="${+width.toFixed(2)}" lengthAdjust="spacingAndGlyphs">${escapeXml(text)}</text>`;
}

export function labelPayloadText(
  cfg: Pick<LabelCfg, 'format' | 'payloadMode' | 'symbology'>,
  pp: Product,
  qrText?: string,
): string {
  if (qrText) return qrText;
  const mode = cfg.payloadMode ?? cfg.format ?? 'shop';
  if (mode === 'sku') {
    const sku = (pp.code || pp.style || pp.id || '').trim().toUpperCase();
    // A packet label must carry its pieces, or the counter bills one piece per scan.
    // QR and Code 128 can; EAN-13 holds digits only, so it stays the plain code.
    if (cfg.symbology !== 'ean13' && (pp.pack ?? 1) > 1) {
      if ((pp.pack ?? 1) > 9999)
        throw new Error(
          'Use packets of at most 9999 pieces for the ERP counter.',
        );
      if (!/^[^:\s]+$/.test(sku))
        throw new Error(
          'Use a short SKU without spaces or colons for packet barcodes.',
        );
      return 'BOX:' + sku + ':' + pp.pack;
    }
    return sku;
  }
  if (mode === 'rj2') {
    return JSON.stringify({
      s: pp.code || pp.id,
      r: Math.round(pp.rate || 0),
      q: pp.pack || 1,
    });
  }
  return ownPayload(pp, mode === 'rungnna' ? 'rungnna' : 'shop');
}

export function formatDisguisedCostCode(
  cfg: Pick<
    LabelCfg,
    | 'compactCostCode'
    | 'fakeLetters'
    | 'disguise'
    | 'disguisePrefix'
    | 'disguiseSuffix'
  >,
  rawCode: string | undefined,
  labelIndex: number,
): string {
  if (!rawCode) return '';
  if (cfg.disguise === 'none') return rawCode;
  if (cfg.disguise === 'wrap') {
    return `${cfg.disguisePrefix ?? ''}${rawCode}${cfg.disguiseSuffix ?? ''}`;
  }
  if (cfg.disguise === 'cipher') {
    return printedCostCode(
      rawCode,
      { ...cfg, compactCostCode: true },
      labelIndex,
    );
  }
  return printedCostCode(rawCode, cfg, labelIndex);
}

export function labelArtworkGeometry(
  cfg: LabelCfg,
  p: Product,
  qtyOnLabel: number,
  qrText?: string,
) {
  const dpm = dotsPerMm(cfg);
  const dot = (mm: number) => dotAt(mm, dpm);
  const width = dot(cfg.w),
    height = dot(cfg.h),
    pad = dot(cfg.pad);
  const pp = productForLabel(p, qtyOnLabel);
  // An exact old-label copy keeps its printed price as well as its QR, including odd rates.
  const copied = qrText ? parseLabel(qrText) : undefined;
  if (copied?.how === 'shop label') pp.rate = toPaise(copied.rate || '0');

  const payload = labelPayloadText(cfg, pp, qrText);
  const symbology = cfg.symbology ?? 'qr';
  const shape = cfg.shape ?? 'rect';
  const printableW =
    shape === 'rat-tail'
      ? Math.min(
          width,
          cfg.printableW ? dot(cfg.printableW) : Math.round(width * 0.56),
        )
      : width;
  const neckW = shape === 'dumbbell' ? dot(cfg.neckW ?? 6) : 0;
  const wingW =
    shape === 'dumbbell'
      ? Math.max(dot(8), Math.floor((width - neckW) / 2))
      : printableW;

  if (shape === 'dumbbell' && (wingW * 2 + neckW > width || neckW <= 0))
    throw new Error('Reduce the neck width or use a wider folded tag.');
  if (shape === 'rat-tail' && cfg.printableW && cfg.printableW > cfg.w)
    throw new Error('The printable head is wider than the tag.');
  const font = ((cfg.font * 25.4) / 72) * dpm;
  const brand =
    shape === 'rect' &&
    cfg.layout !== 'stack' &&
    cfg.show.shop &&
    cfg.shop.trim()
      ? Math.ceil(font * 1.1)
      : 0;

  if (symbology === 'qr') {
    const qr = labelQr(
      payload,
      cfg.qr,
      Math.max(
        cfg.h -
          2 * (QR_SAFE_MM - (QR_QUIET_MODULES * (dpm === 12 ? 4 : 3)) / dpm),
        cfg.qr,
      ),
      dpm,
    );
    const fitsWidth =
      shape === 'dumbbell'
        ? qr.sizeDots + pad * 2 <= wingW
        : qr.sizeDots + brand + pad * 4 + 8 <= printableW;
    if (qr.sizeDots > height - 4 || !fitsWidth) {
      throw new Error(
        'QR details need more room. Increase the sticker size or use the shorter old-software QR content.',
      );
    }
    return {
      dpm,
      width,
      height,
      pad,
      pp,
      payload,
      symbology,
      shape,
      printableW,
      neckW,
      wingW,
      qr,
      barcode1d: null,
      font,
      brand,
    };
  }

  // EAN-13 needs at least 11 modules on the left and 7 on the right.
  const barcode1d =
    symbology === 'ean13'
      ? encodeEan13(payload, 11)
      : encodeBarcode1d(payload, symbology);
  if (
    symbology === 'ean13' &&
    (barcode1d.symbology !== 'ean13' ||
      payload !== barcode1d.text ||
      qtyOnLabel !== 1)
  )
    throw new Error(
      'EAN-13 needs a single item with its exact 13-digit code and valid check digit. Choose Code 128 for shop SKUs and packets.',
    );
  if (!payload || barcode1d.text !== payload)
    throw new Error(
      'Code 128 needs an exact printable ASCII code. Use a short SKU or QR for other text.',
    );
  const activeRegion = shape === 'dumbbell' ? wingW : printableW;
  if (activeRegion < pad * 2 + dot(8) || height < pad * 2 + 12) {
    throw new Error(
      'Barcode details need more room. Increase the sticker width or shorten the SKU.',
    );
  }
  // Coordinates in this SVG are already printer dots. Keep complete quiet
  // zones and integral module widths. Never shrink a bar to part of a dot.
  const barDots = activeRegion - 2 * pad - (shape === 'dumbbell' ? 0 : brand);
  if (barDots < barcode1d.modules.length)
    throw new Error(
      'Barcode does not fit. Use a wider tag, a shorter SKU or a higher-resolution printer.',
    );
  const placeholderQr = { modules: 0, moduleDots: 0, sizeDots: 0, path: '' };
  return {
    dpm,
    width,
    height,
    pad,
    pp,
    payload,
    symbology,
    shape,
    printableW,
    neckW,
    wingW,
    qr: placeholderQr,
    barcode1d,
    font,
    brand,
  };
}

/** One self-contained artwork is used by the screen, browser printing and TSPL/ZPL raster. */
export function renderLabelSvg(
  cfg: LabelCfg,
  p: Product & { entry_code?: string },
  qtyOnLabel = 1,
  line?: number | string,
  labelIndex = 0,
  qrText?: string,
): string {
  const {
    dpm,
    width,
    height,
    pad,
    pp,
    symbology,
    shape,
    printableW,
    neckW,
    wingW,
    qr,
    barcode1d,
    font,
    brand,
  } = labelArtworkGeometry(cfg, p, qtyOnLabel, qrText);
  const dot = (mm: number) => dotAt(mm, dpm);
  const s = cfg.show,
    stack = cfg.layout === 'stack';
  const regionW = shape === 'dumbbell' ? wingW : printableW;
  const is1d = symbology !== 'qr' && !!barcode1d;

  const qx = is1d
    ? pad
    : shape === 'dumbbell'
      ? wingW + neckW + Math.round((wingW - qr.sizeDots) / 2)
      : stack
        ? pad
        : regionW - pad - brand - qr.sizeDots;
  const qy = is1d ? height - pad : Math.round((height - qr.sizeDots) / 2);
  const tx =
    is1d || shape === 'dumbbell' ? pad : stack ? qx + qr.sizeDots + pad : pad;
  const textWidth =
    shape === 'dumbbell'
      ? Math.max(dot(4), wingW - pad * 2)
      : is1d
        ? Math.max(dot(4), regionW - pad * 2 - brand)
        : stack
          ? regionW - tx - pad
          : qx - pad * 2;
  type Detail = {
    text: string;
    scale?: number;
    weight?: number;
    line?: number | string;
    mono?: boolean;
  };
  const details: Detail[] = [];
  // A carton ordinal identifies the package, independently of the optional
  // supplier line field. Use the exact value carried by the printed code.
  const ordinal = qrText?.startsWith('CARTON|')
    ? /\|([1-9]\d{0,2}\/[1-9]\d{0,2})$/.exec(qrText)?.[1]
    : undefined;
  const rack = qrText === 'RJLOC|' + p.item;
  if (ordinal) details.push({ text: ordinal, weight: 800, scale: 1.2 });
  if (rack) details.push({ text: p.item, weight: 800 });
  if ((stack || is1d || shape === 'dumbbell') && s.shop && cfg.shop)
    details.push({ text: cfg.shop, scale: 0.9, weight: 800 });
  const rate =
    !rack && s.rate && pp.rate > 0
      ? `${rateMark(cfg)}${labelRate(pp.rate)}`
      : '';
  const quantity = !rack && s.qty ? `${pp.pack}${p.type || 'PCS'}` : '';
  // the box: the supplier bill's own serial ("1-10", "4+13") when it was read, else the line's position
  const lineOk =
    typeof line === 'string'
      ? /^[0-9A-Za-z+\-/]{1,9}$/.test(line.trim())
      : !!line && Number.isSafeInteger(line) && line > 0;
  const billLine =
    !ordinal && (s.line ?? true) && lineOk
      ? typeof line === 'string'
        ? line.trim()
        : line
      : undefined;
  const costText =
    s.cost_code && pp.cost_code
      ? formatDisguisedCostCode(cfg, pp.cost_code, labelIndex)
      : '';
  const hasCost = !!costText || !!billLine;

  const lines = orderedLines(
    cfg.order,
    {
      item: s.item ? p.item : '',
      ref: (s.ref ?? s.style) ? p.entry_code : '',
      style: s.style ? p.style : '',
      color: s.color ? p.color : '',
      collection: s.collection ? (p.collection || '').toUpperCase() : '',
      material: s.material ? (p.material || '').toUpperCase() : '',
      tk: s.tk && p.tk ? `TK ${p.tk}` : '',
      cost: hasCost ? ' ' : '',
      code: s.code && !ordinal ? p.code : '',
    },
    !stack,
  );
  let extrasDone = !stack && shape !== 'dumbbell';
  const extras = () => {
    // stacked or dumbbell labels keep quantity/price inline with the text block
    if (extrasDone) return;
    extrasDone = true;
    if (quantity) details.push({ text: `${pp.pack} ${p.type || 'PCS'}` });
    if (rate) details.push({ text: rate, scale: 1.25, weight: 800 });
  };
  for (const l of rack ? [] : lines) {
    if (l.parts[0] === 'cost') {
      extras();
      details.push({
        text: costText,
        line: billLine,
        scale: stack ? 0.95 : 1,
        weight: stack ? 700 : 500,
        mono: stack,
      });
      continue;
    }
    if (l.parts[0] === 'code') {
      extras();
      details.push({ text: l.text, scale: 0.85, mono: stack });
      continue;
    }
    details.push({
      text: l.text,
      weight: l.parts[0] === 'item' ? (stack ? 700 : 500) : undefined,
    });
  }
  extras();

  // Jewellery extension fields (purity, HUID, gross/net weight, ring size, polish, MRP)
  const purityLine = [
    s.purity && p.purity ? p.purity : '',
    s.huid && p.huid ? `HUID:${p.huid}` : '',
  ]
    .filter(Boolean)
    .join(' ');
  if (purityLine) details.push({ text: purityLine, scale: 0.88, weight: 700 });

  const weightLine = [
    s.gross_wt && p.gross_wt ? `GW:${p.gross_wt}` : '',
    s.net_wt && p.net_wt ? `NW:${p.net_wt}` : '',
  ]
    .filter(Boolean)
    .join(' ');
  if (weightLine) details.push({ text: weightLine, scale: 0.88, weight: 700 });

  const finishLine = [
    s.size && p.size ? `SZ:${p.size}` : '',
    s.polish && p.polish ? p.polish : '',
  ]
    .filter(Boolean)
    .join(' ');
  if (finishLine) details.push({ text: finishLine, scale: 0.85, weight: 600 });

  if (s.mrp && p.mrp && p.mrp > 0) {
    details.push({
      text: `MRP ${rateMark(cfg)}${labelRate(p.mrp)}`,
      scale: 0.9,
      weight: 700,
    });
  }

  const bottom =
    stack || shape === 'dumbbell'
      ? ''
      : rate
        ? `${rate}${quantity ? `X${quantity}` : ''}`
        : quantity;
  const bottomSize = font * (cfg.rateScale ?? 1.75);
  const barReserve = is1d
    ? Math.max(dot(5), Math.round(height * (cfg.h >= 18 ? 0.44 : 0.42)))
    : 0;
  const bottomWidth =
    stack ||
    is1d ||
    (qr.sizeDots > 0 && qy + qr.sizeDots > height - pad - bottomSize * 1.2)
      ? textWidth
      : regionW - pad * 2 - brand;
  const detailsHeight =
    height -
    pad * 2 -
    (bottom ? bottomSize * 1.05 : 0) -
    (is1d ? barReserve + pad : 0);
  const totalScale = details.reduce((n, d) => n + (d.scale ?? 1), 0);
  const lineSize = Math.min(
    font,
    Math.max(dot(1.4), detailsHeight / Math.max(1, totalScale) / 1.12),
  );
  let y = pad,
    content = '';
  for (const detail of details) {
    const size = lineSize * (detail.scale ?? 1),
      baseline = y + size * 0.86;
    if (y + size > height - pad - (is1d ? barReserve : 0)) break;
    const lineText = detail.line ? String(detail.line) : '';
    const boxW = lineText
      ? Math.ceil(lineText.length * size * 0.9 * 0.56 + dot(0.7))
      : 0;
    const gap = lineText && detail.text ? dot(1.2) : 0;
    const maxText = Math.max(0, textWidth - boxW - gap);
    const textW = detail.text
      ? Math.min(maxText, [...clean(detail.text)].length * size * 0.56)
      : 0;
    content += `<g${detail.mono ? ' font-family="monospace"' : ''}>${textSvg(detail.text, tx, baseline, size, maxText, Math.max(700, detail.weight ?? 700))}`;
    if (lineText) {
      const boxX = tx + textW + gap,
        boxY = y - size * 0.02,
        boxH = size * 1.05;
      content += `<rect x="${boxX}" y="${boxY}" width="${boxW}" height="${boxH}" rx="${dot(0.4)}" fill="none" stroke="#000" stroke-width="${dot(0.15)}"/>${textSvg(lineText, boxX + dot(0.35), baseline, size * 0.9, boxW - dot(0.7), 700)}`;
    }
    content += '</g>';
    y += size * 1.12;
  }
  if (bottom) {
    const bottomY = is1d
      ? height - pad - barReserve - bottomSize * 0.25
      : height - pad - bottomSize * 0.12;
    content += textSvg(bottom, tx, bottomY, bottomSize, bottomWidth, 700);
  }
  if (symbology === 'qr') {
    const qrSvgNode = `<g transform="translate(${qx} ${qy})" shape-rendering="crispEdges"><rect width="${qr.sizeDots}" height="${qr.sizeDots}" fill="#fff"/><path d="${qr.path}" fill="#000"/></g>`;
    if (shape === 'dumbbell' && cfg.foldFlip !== false) {
      const wing2Cx = wingW + neckW + wingW / 2;
      const wing2Cy = height / 2;
      content += `<g transform="rotate(180 ${wing2Cx} ${wing2Cy})">${qrSvgNode}</g>`;
    } else {
      content += qrSvgNode;
    }
  } else if (barcode1d) {
    const barZoneX = shape === 'dumbbell' ? wingW + neckW + pad : pad;
    const barZoneW =
      shape === 'dumbbell'
        ? Math.max(dot(6), wingW - pad * 2)
        : regionW - pad * 2 - brand;
    const barTextSize = Math.min(
      font * 0.72,
      Math.max(dot(1.3), barReserve * 0.28),
    );
    const barH =
      shape === 'dumbbell'
        ? Math.max(dot(3.5), height - pad * 2 - barTextSize * 1.2)
        : Math.max(dot(3.2), barReserve - barTextSize * 1.25);
    const barY =
      shape === 'dumbbell' ? pad : height - pad - barTextSize * 1.15 - barH;
    const dPath = barcode1dSvgPath(
      barcode1d.modules,
      barZoneX,
      barY,
      barZoneW,
      barH,
      1,
    );
    const barGroup = `<g shape-rendering="crispEdges"><rect x="${barZoneX}" y="${barY}" width="${barZoneW}" height="${barH}" fill="#fff"/><path d="${dPath}" fill="#000"/></g>${textSvg(barcode1d.text, barZoneX, barY + barH + barTextSize * 0.98, barTextSize, barZoneW, 700)}`;
    if (shape === 'dumbbell' && cfg.foldFlip !== false) {
      const wing2Cx = wingW + neckW + wingW / 2;
      const wing2Cy = height / 2;
      content += `<g transform="rotate(180 ${wing2Cx} ${wing2Cy})">${barGroup}</g>`;
    } else {
      content += barGroup;
    }
  }
  if (brand) {
    const brandSize = Math.min(
      font * 0.95,
      (height - pad * 2) / Math.max(1, cfg.shop.length) / 0.68,
    );
    content += `<g transform="translate(${regionW - pad - brandSize * 0.9} ${pad}) rotate(90)">${textSvg(cfg.shop, 0, 0, brandSize, height - pad * 2, 700)}</g>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${cfg.w}mm" height="${cfg.h}mm" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(clean(`${p.item} ${p.style} ${p.color} ${bottom}`))}" style="display:block;width:100%;height:100%"><rect width="${width}" height="${height}" fill="#fff"/><g fill="#000" font-family="Arial,Helvetica,sans-serif">${content}</g></svg>`;
}
