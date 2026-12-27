import { type ExistingMaster, type ImportRow, planItemImport } from './import';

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

// A product can acquire more sizes in a later invoice or on the next page
// of a large import. Preserve the style it already owns, including suffixes.
export type CatalogueBinding = { product: string; styleCode: string };
export function catalogueBindings(links: readonly CatalogueBinding[]) {
  const codes = new Map<string, string>(),
    owners = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (const { product, styleCode } of links) {
    const prior = codes.get(product),
      owner = owners.get(styleCode);
    if (prior && prior !== styleCode) ambiguous.add(product);
    if (owner && owner !== product) {
      ambiguous.add(owner);
      ambiguous.add(product);
    }
    codes.set(product, styleCode);
    owners.set(styleCode, product);
  }
  return { codes, owners, ambiguous };
}

/**
 * Import rows for catalogue variants, in the same order. The label code
 * becomes the ERP barcode, so a label already on the shelf scans at the ERP
 * counter. MRP, selling and wholesale price all start at the catalogue rate.
 * A variant with no size is FREE size; one with no colour is NA.
 */
export function catalogueRows(
  variants: readonly CatalogueVariant[],
  defaultHsn: string,
  bindings = catalogueBindings([]),
): ImportRow[] {
  // Two products can share an article number (two suppliers both call it
  // 101). Each gets its own style: the second is 101-2, the third 101-3.
  const codeOf = new Map(bindings.codes);
  const owner = new Map(bindings.owners);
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

// Catalogue import is stricter than spreadsheet import. It assigns a physical
// shelf label to an ERP stock identity, so a conflicting identifier is unsafe.
type ExistingItem = ExistingMaster['items'][number] & {
  variant?: string | null;
  active?: boolean;
};
export function planCatalogue(
  variants: readonly CatalogueVariant[],
  rows: readonly ImportRow[],
  master: { styles: ExistingMaster['styles']; items: readonly ExistingItem[] },
  bindings: ReturnType<typeof catalogueBindings>,
) {
  const plan = planItemImport(rows, master);
  const sku = new Map(master.items.map((i) => [i.sku, i]));
  const barcode = new Map(
    master.items.filter((i) => i.barcode).map((i) => [i.barcode, i]),
  );
  const candidates = new Map<string, Set<number>>();
  for (const r of plan.results) {
    if (r.status === 'error' || !r.sku) continue;
    const v = variants[r.line - 2];
    if (!v) continue;
    const shelf = v.sku.trim().toUpperCase();
    const old = sku.get(r.sku);
    if (
      bindings.ambiguous.has(v.product) ||
      (!bindings.codes.has(v.product) &&
        r.warnings.includes('STYLE_EXISTS_DETAILS_KEPT')) ||
      (r.status === 'exists' &&
        (!old ||
          old.variant ||
          old.active === false ||
          (old.barcode && old.barcode !== shelf && old.sku !== shelf))) ||
      [sku.get(shelf), barcode.get(shelf), barcode.get(r.sku)].some(
        (hit) => hit && hit !== old,
      )
    ) {
      r.errors.push('CATALOGUE_IDENTITY_CONFLICT');
    }
    for (const code of [shelf, r.sku]) {
      const lines = candidates.get(code) ?? new Set<number>();
      lines.add(r.line);
      candidates.set(code, lines);
    }
  }
  for (const lines of candidates.values())
    if (lines.size > 1)
      for (const n of lines) {
        const r = plan.results[n - 2];
        if (r && !r.errors.length) r.errors.push('CATALOGUE_IDENTITY_CONFLICT');
      }
  const held = new Set(
    plan.results.filter((r) => r.errors.length).map((r) => r.styleCode),
  );
  for (const r of plan.results) {
    if (held.has(r.styleCode)) {
      if (!r.errors.length) r.errors.push('CATALOGUE_STYLE_HELD');
      r.status = 'error';
    } else if (
      r.status === 'exists' &&
      r.sku &&
      !sku.get(r.sku)?.barcode &&
      rows[r.line - 2]?.barcode
    ) {
      r.warnings = r.warnings.filter((w) => w !== 'BARCODE_NOT_UPDATED');
      r.warnings.push('CATALOGUE_ADD_BARCODE');
    }
  }
  plan.newItems = plan.newItems.filter((i) => !held.has(i.styleCode));
  plan.newStyles = plan.newStyles.filter((s) => !held.has(s.code));
  plan.summary = {
    ...plan.summary,
    newItems: plan.newItems.length,
    newStyles: plan.newStyles.length,
    existing: plan.results.filter((r) => r.status === 'exists').length,
    errors: plan.results.filter((r) => r.status === 'error').length,
    warnings: plan.results.filter((r) => r.warnings.length).length,
  };
  return plan;
}
