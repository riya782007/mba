/**
 * Zero-dependency 1D barcode encoders (ISO/IEC 15417 Code 128 Set B & EAN-13)
 * for thermal 203/300 DPI bitmap rasterization and SVG label rendering.
 */

export type Barcode1dSymbology = 'code128' | 'ean13';

export interface Barcode1dResult {
  readonly symbology: Barcode1dSymbology;
  /** Encoded text after normalization/check-digit calculation. */
  readonly text: string;
  /** Quiet-zoned module sequence (`true` = dark bar, `false` = light space). */
  readonly modules: readonly boolean[];
  /** Number of leading and trailing quiet-zone modules included in `modules`. */
  readonly quietModules: number;
  /** Active symbol modules (excluding quiet zones). */
  readonly symbolModules: number;
}

// ISO/IEC 15417 Code 128 bar/space widths (values 0..105 = 6 widths = 11 modules; 106 = Stop = 7 widths = 13 modules).
const CODE128_PATTERNS: readonly string[] = [
  '212222',
  '222122',
  '222221',
  '121223',
  '121322',
  '131222',
  '122213',
  '122312',
  '132212',
  '221213',
  '221312',
  '231212',
  '112232',
  '122132',
  '122231',
  '113222',
  '123122',
  '123221',
  '223211',
  '221132',
  '221231',
  '213212',
  '223112',
  '312131',
  '311222',
  '321122',
  '321221',
  '312212',
  '322112',
  '322211',
  '212123',
  '212321',
  '232121',
  '111323',
  '131123',
  '131321',
  '112313',
  '132113',
  '132311',
  '211313',
  '231113',
  '231311',
  '112133',
  '112331',
  '132131',
  '113123',
  '113321',
  '133121',
  '313121',
  '211331',
  '231131',
  '213113',
  '213311',
  '213131',
  '311123',
  '311321',
  '331121',
  '312113',
  '312311',
  '332111',
  '314111',
  '221411',
  '431111',
  '111224',
  '111422',
  '121124',
  '121421',
  '141122',
  '141221',
  '112214',
  '112412',
  '122114',
  '122411',
  '142112',
  '142211',
  '241211',
  '221114',
  '413111',
  '241112',
  '134111',
  '111242',
  '121142',
  '121241',
  '114212',
  '124112',
  '124211',
  '411212',
  '421112',
  '421211',
  '212141',
  '214121',
  '412121',
  '111143',
  '111341',
  '131141',
  '114113',
  '114311',
  '411113',
  '411311',
  '113141',
  '114131',
  '311141',
  '411131',
  '211412', // 103 Start A
  '211214', // 104 Start B
  '211232', // 105 Start C
  '2331112', // 106 Stop
];

const START_B = 104;
const STOP = 106;

function appendWidths(out: boolean[], pattern: string, startDark = true): void {
  let dark = startDark;
  for (let i = 0; i < pattern.length; i++) {
    const count = pattern.charCodeAt(i) - 48;
    for (let k = 0; k < count; k++) out.push(dark);
    dark = !dark;
  }
}

function sanitizeCode128BText(raw: string): string {
  const clean: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code >= 32 && code <= 126) clean.push(raw[i] ?? ' ');
    else if (code === 10 || code === 13 || code === 9) clean.push(' ');
  }
  return clean.length ? clean.join('') : 'SKU';
}

/**
 * Encode an ASCII string in Code 128 Set B with 10-module leading and trailing quiet zones.
 */
export function encodeCode128B(
  raw: string,
  quietModules = 10,
): Barcode1dResult {
  const text = sanitizeCode128BText(raw);
  const values: number[] = [START_B];
  let checksum = START_B;
  for (let i = 0; i < text.length; i++) {
    const v = text.charCodeAt(i) - 32;
    values.push(v);
    checksum += v * (i + 1);
  }
  values.push(checksum % 103);
  values.push(STOP);

  const symbol: boolean[] = [];
  for (const v of values) {
    appendWidths(symbol, CODE128_PATTERNS[v] ?? '', true);
  }

  const q = Math.max(0, Math.round(quietModules));
  const modules: boolean[] = [
    ...Array<boolean>(q).fill(false),
    ...symbol,
    ...Array<boolean>(q).fill(false),
  ];

  return {
    symbology: 'code128',
    text,
    modules,
    quietModules: q,
    symbolModules: symbol.length,
  };
}

// EAN-13 digit encodings (0..9)
const EAN_L = [
  '0001101',
  '0011001',
  '0010011',
  '0111101',
  '0100011',
  '0110001',
  '0101111',
  '0111011',
  '0110111',
  '0001011',
] as const;

const EAN_G = [
  '0100111',
  '0110011',
  '0011011',
  '0100001',
  '0011101',
  '0111001',
  '0000101',
  '0010001',
  '0001001',
  '0010111',
] as const;

const EAN_R = [
  '1110010',
  '1100110',
  '1101100',
  '1000010',
  '1011100',
  '1001110',
  '1010000',
  '1000100',
  '1001000',
  '1110100',
] as const;

const EAN_PARITY = [
  'LLLLLL',
  'LLGLGG',
  'LLGGLG',
  'LLGGGL',
  'LGLLGG',
  'LGGLLG',
  'LGGGLL',
  'LGLGLG',
  'LGLGGL',
  'LGGLGL',
] as const;

export function ean13CheckDigit(twelveDigits: string): number {
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const d = twelveDigits.charCodeAt(i) - 48;
    sum += i % 2 === 0 ? d : d * 3;
  }
  return (10 - (sum % 10)) % 10;
}

function appendBits(out: boolean[], bits: string): void {
  for (let i = 0; i < bits.length; i++) out.push(bits[i] === '1');
}

/**
 * Encode a 12- or 13-digit numeric code as EAN-13 (auto-computing/validating the mod-10 check digit).
 * Falls back cleanly to Code 128-B when `raw` is not a valid 12/13-digit numeric value.
 */
export function encodeEan13(raw: string, quietModules = 9): Barcode1dResult {
  const digits = raw.trim();
  if (!/^\d{12,13}$/.test(digits)) {
    return encodeCode128B(raw, Math.max(quietModules, 10));
  }
  const base12 = digits.slice(0, 12);
  const check = ean13CheckDigit(base12);
  if (digits.length === 13 && digits.charCodeAt(12) - 48 !== check) {
    return encodeCode128B(raw, Math.max(quietModules, 10));
  }
  const full = `${base12}${check}`;
  const first = full.charCodeAt(0) - 48;
  const parity = EAN_PARITY[first] ?? EAN_PARITY[0];

  const symbol: boolean[] = [];
  appendBits(symbol, '101'); // Left guard
  for (let i = 0; i < 6; i++) {
    const d = full.charCodeAt(i + 1) - 48;
    appendBits(symbol, (parity[i] === 'L' ? EAN_L[d] : EAN_G[d]) ?? '');
  }
  appendBits(symbol, '01010'); // Center guard
  for (let i = 0; i < 6; i++) {
    const d = full.charCodeAt(i + 7) - 48;
    appendBits(symbol, EAN_R[d] ?? '');
  }
  appendBits(symbol, '101'); // Right guard

  const q = Math.max(0, Math.round(quietModules));
  const modules: boolean[] = [
    ...Array<boolean>(q).fill(false),
    ...symbol,
    ...Array<boolean>(q).fill(false),
  ];

  return {
    symbology: 'ean13',
    text: full,
    modules,
    quietModules: q,
    symbolModules: symbol.length,
  };
}

/**
 * Encode any supported 1D symbology.
 */
export function encodeBarcode1d(
  raw: string,
  symbology: Barcode1dSymbology = 'code128',
): Barcode1dResult {
  return symbology === 'ean13' ? encodeEan13(raw) : encodeCode128B(raw);
}

/**
 * Build a crisp SVG path `<path d="...">` fusing contiguous dark bars within `[x0, y0, w, h]`
 * with `pxPerMm` optional grid snapping for sharper 203/300 DPI thermal threshold conversion.
 */
export function barcode1dSvgPath(
  modules: readonly boolean[],
  x0: number,
  y0: number,
  w: number,
  h: number,
  pxPerMm = 0,
): string {
  const n = modules.length;
  if (!n || w <= 0 || h <= 0) return '';
  let mw = w / n;
  let startX = x0;
  if (pxPerMm > 0) {
    const moduleDots = Math.max(1, Math.floor((w * pxPerMm) / n));
    mw = moduleDots / pxPerMm;
    const totalW = mw * n;
    startX =
      x0 + Math.max(0, Math.floor(((w - totalW) * pxPerMm) / 2) / pxPerMm);
  }
  const f = (v: number) => v.toFixed(3);
  const parts: string[] = [];
  let i = 0;
  while (i < n) {
    if (!modules[i]) {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < n && modules[j]) j++;
    const bx = startX + i * mw;
    const bw = (j - i) * mw;
    parts.push(`M${f(bx)} ${f(y0)}h${f(bw)}v${f(h)}h-${f(bw)}z`);
    i = j;
  }
  return parts.join('');
}
