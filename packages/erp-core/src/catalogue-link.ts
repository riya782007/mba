import type { ImportRow } from './import';

// One item list: the shop's catalogue (made from supplier bills, used by
// billing and labels) brought into the ERP item master. Each catalogue
// variant becomes one style x size x colour item, linked back to the variant,
// so an item is typed once. Pure: the API loads the variants and the existing
// master, turns them into import rows here, and plans them with the same
// rules as an Excel import.

export type CatalogueVariant = {
  /** The catalogue variant's id; kept on the ERP item as the link. */
  variant: string;
  /** The catalogue product the variant belongs to. */
  product: string;
  article: string;
  name: string;
  unit: string;
  size: string;
  colour: string;
  /** The code printed on the shop's labels. */
  sku: string;
  /** Selling rate in paise. */
  rate: number;
  hsn?: string | null;
};

const BARCODE = /^[0-9A-Z.$/+%-]{4,32}$/;
const UNIT: Record<string, string> = {
  PIECE: 'PCS',
  PIECES: 'PCS',
  PCS: 'PCS',
  PC: 'PCS',
  PAIR: 'PAIR',
  PAIRS: 'PAIR',
  SET: 'SET',
  SETS: 'SET',
  METER: 'MTR',
  METRE: 'MTR',
  MTR: 'MTR',
  KG: 'KG',
};

/** A style code from a supplier's article number: A-Z, 0-9 and . _ / - only. */
export function catalogueStyleCode(article: string) {
  return article
    .normalize('NFKD')
    .toUpperCase()
    .replace(/\s+/g, '-')
    .replace(/[^A-Z0-9._/-]/g, '')
    .replace(/^[^A-Z0-9]+/, '')
    .slice(0, 24);
}

const rupees = (paise: number) =>
  `${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, '0')}`;

/**
 * Import rows for catalogue variants, in the same order. The label code
 * becomes the ERP barcode, so a label already on the shelf scans at the ERP
 * counter. MRP, selling and wholesale price all start at the catalogue rate.
 * A variant with no size is FREE size; one with no colour is NA.
 */
export function catalogueRows(
  variants: readonly CatalogueVariant[],
  defaultHsn: string,
): ImportRow[] {
  // Two products can share an article number (two suppliers both call it
  // 101). Each gets its own style: the second is 101-2, the third 101-3.
  const codeOf = new Map<string, string>();
  const owner = new Map<string, string>();
  const styleCode = (v: CatalogueVariant) => {
    const known = codeOf.get(v.product);
    if (known !== undefined) return known;
    const base = catalogueStyleCode(v.article);
    let code = base;
    for (let n = 2; code && owner.has(code); n++)
      code = `${base.slice(0, 24 - String(n).length - 1)}-${n}`;
    codeOf.set(v.product, code);
    if (code) owner.set(code, v.product);
    return code;
  };
  return variants.map((v) => {
    const code = v.sku.trim().toUpperCase();
    const unit = v.unit.trim().toUpperCase();
    return {
      styleCode: styleCode(v),
      styleName: v.name.trim(),
      hsn: (v.hsn ?? '').trim() || defaultHsn,
      // Packets and boxes are sold by the piece at the counter.
      uom: UNIT[unit] ?? 'PCS',
      size: v.size.trim() || 'FREE',
      colour: v.colour.trim() || 'NA',
      mrp: rupees(v.rate),
      rsp: rupees(v.rate),
      wsp: rupees(v.rate),
      barcode: BARCODE.test(code) ? code : '',
    };
  });
}
