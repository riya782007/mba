import type { Product } from './products';

/**
 * Custom `.PRN` template engine (BarTender / NiceLabel / TSC DiagTool / Zebra Designer exports).
 * Replaces `{{FIELD}}` placeholders safely while stripping raw command-injection characters.
 */

export interface PrnSubstitutionInput {
  readonly product: Product;
  readonly qtyOnLabel: number;
  readonly line: string;
  readonly costCode: string;
  readonly qrPayload: string;
  readonly shop: string;
  readonly currency?: string;
}

export const DEFAULT_PRN_TEMPLATE = [
  'SIZE 50 mm, 25 mm',
  'GAP 2.5 mm, 0 mm',
  'DIRECTION 1',
  'CLS',
  'TEXT 24,20,"3",0,1,1,"{{SHOP}}"',
  'TEXT 24,54,"2",0,1,1,"{{SKU}} {{COLOUR}}"',
  'TEXT 24,86,"3",0,1,1,"Rs.{{RATE}}  {{COST_CODE}}"',
  'BARCODE 24,122,"128",48,1,0,2,2,"{{SKU}}"',
  'QRCODE 280,24,M,4,A,0,"{{QR}}"',
  'PRINT 1,1',
].join('\r\n');

/**
 * Sanitize user data before substituting into TSPL/ZPL/EPL `.PRN` command streams.
 * Prevents embedded quotes, newlines, CRs, or ZPL caret/tilde sequences from breaking commands.
 */
export function sanitizePrnValue(raw: string | number | undefined): string {
  if (raw === undefined || raw === null) return '';
  return String(raw)
    .replace(/[\r\n\0]+/g, ' ')
    .replace(/["^~\\]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function formatRate(paise: number): string {
  const r = Number(paise || 0) / 100;
  return Number.isInteger(r) ? String(r) : r.toFixed(2);
}

/**
 * Build placeholder dictionary for a single sticker/label.
 */
export function prnTokenMap(
  input: PrnSubstitutionInput,
): Record<string, string> {
  const { product: p } = input;
  const sku = p.code || p.id;
  return {
    SKU: sanitizePrnValue(sku),
    CODE: sanitizePrnValue(p.code),
    NAME: sanitizePrnValue(p.item),
    ITEM: sanitizePrnValue(p.item),
    STYLE: sanitizePrnValue(p.style),
    ARTICLE: sanitizePrnValue(p.style || p.item),
    COLOUR: sanitizePrnValue(p.color),
    COLOR: sanitizePrnValue(p.color),
    TK: sanitizePrnValue(p.tk),
    RATE: sanitizePrnValue(formatRate(p.rate)),
    RATE_PAISE: sanitizePrnValue(Math.round(p.rate || 0)),
    MRP: sanitizePrnValue(p.mrp ? formatRate(p.mrp) : formatRate(p.rate)),
    COST_CODE: sanitizePrnValue(input.costCode),
    QTY: sanitizePrnValue(input.qtyOnLabel),
    PACK: sanitizePrnValue(input.qtyOnLabel),
    LINE: sanitizePrnValue(input.line),
    QR: sanitizePrnValue(input.qrPayload),
    PAYLOAD: sanitizePrnValue(input.qrPayload),
    SHOP: sanitizePrnValue(input.shop),
    CUR: sanitizePrnValue(input.currency || 'Rs.'),
    GROSS_WT: sanitizePrnValue(p.gross_wt),
    NET_WT: sanitizePrnValue(p.net_wt),
    PURITY: sanitizePrnValue(p.purity),
    HUID: sanitizePrnValue(p.huid),
    SIZE: sanitizePrnValue(p.size),
    POLISH: sanitizePrnValue(p.polish),
    MATERIAL: sanitizePrnValue(p.material),
    COLLECTION: sanitizePrnValue(p.collection),
  };
}

/**
 * Substitute `{{TOKEN}}` placeholders in a user-provided `.PRN` script for one label.
 */
export function renderPrnTemplate(
  template: string,
  input: PrnSubstitutionInput,
): string {
  const source = template.trim() ? template : DEFAULT_PRN_TEMPLATE;
  const map = prnTokenMap(input);
  return source.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (_, key: string) => {
    const upper = key.toUpperCase();
    return (
      (Object.prototype.hasOwnProperty.call(map, upper) ? map[upper] : '') ?? ''
    );
  });
}

/**
 * Compile an array of label inputs into a single UTF-8 `.PRN` byte stream.
 */
export function buildPrnJob(
  template: string,
  items: readonly PrnSubstitutionInput[],
): Uint8Array {
  if (!items.length) return new Uint8Array(0);
  const rendered = items.map((item) =>
    renderPrnTemplate(template, item).replace(/\r?\n/g, '\r\n'),
  );
  const payload = rendered.join('\r\n') + '\r\n';
  return new TextEncoder().encode(payload);
}
