// E10: style x size x colour item master import from Excel (CSV or pasted
// cells), with a dry run. Pure: the API loads what already exists for the
// style codes in the file, calls planItemImport, and writes only when the
// plan has no errors. Existing styles and items are never changed by an
// import; only new styles and new size x colour cells are added.

import { ErpError } from './units';

export const IMPORT_MAX_ROWS = 1000;

export const IMPORT_FIELDS = [
  'styleCode',
  'styleName',
  'hsn',
  'uom',
  'department',
  'category',
  'brand',
  'size',
  'colour',
  'mrp',
  'rsp',
  'wsp',
  'barcode',
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];
export type ImportRow = Partial<Record<ImportField, string>>;

type Uom = 'PCS' | 'PAIR' | 'SET' | 'MTR' | 'KG';
const UOM_ALIAS: Record<string, Uom> = {
  PCS: 'PCS',
  PC: 'PCS',
  PIECE: 'PCS',
  PIECES: 'PCS',
  NOS: 'PCS',
  NO: 'PCS',
  PAIR: 'PAIR',
  PAIRS: 'PAIR',
  PR: 'PAIR',
  SET: 'SET',
  SETS: 'SET',
  MTR: 'MTR',
  MTRS: 'MTR',
  METER: 'MTR',
  METRE: 'MTR',
  M: 'MTR',
  KG: 'KG',
  KGS: 'KG',
};

// Header names people use in shop software exports, normalised to letters
// and digits only.
const HEADER_ALIAS: Record<string, ImportField> = {
  stylecode: 'styleCode',
  style: 'styleCode',
  styleno: 'styleCode',
  article: 'styleCode',
  articlecode: 'styleCode',
  articleno: 'styleCode',
  designno: 'styleCode',
  design: 'styleCode',
  stylename: 'styleName',
  name: 'styleName',
  itemname: 'styleName',
  productname: 'styleName',
  description: 'styleName',
  articlename: 'styleName',
  hsn: 'hsn',
  hsncode: 'hsn',
  hsnsac: 'hsn',
  uom: 'uom',
  unit: 'uom',
  department: 'department',
  dept: 'department',
  division: 'department',
  category: 'category',
  section: 'category',
  brand: 'brand',
  size: 'size',
  colour: 'colour',
  color: 'colour',
  shade: 'colour',
  mrp: 'mrp',
  rsp: 'rsp',
  retailprice: 'rsp',
  sellingprice: 'rsp',
  saleprice: 'rsp',
  wsp: 'wsp',
  wholesaleprice: 'wsp',
  barcode: 'barcode',
  ean: 'barcode',
  upc: 'barcode',
};

/**
 * Reads CSV (Excel "Save as CSV") or tab-separated text (cells copied from
 * Excel). Handles quoted fields, doubled quotes, CRLF and a UTF-8 BOM.
 */
export function parseDelimited(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = firstLine.includes('\t') ? '\t' : ',';
  const out: string[][] = [];
  let row: string[] = [],
    cell = '',
    quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      out.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (quoted) throw new ErpError('UNCLOSED_QUOTE');
  if (cell !== '' || row.length) {
    row.push(cell);
    out.push(row);
  }
  return out.filter((r) => r.some((c) => c.trim() !== ''));
}

export function headerField(header: string): ImportField | undefined {
  return HEADER_ALIAS[header.toLowerCase().replace(/[^a-z0-9]/g, '')];
}

/** Turns parsed text into rows keyed by field; the first line is the header. */
export function tableToRows(table: string[][]): {
  rows: ImportRow[];
  columns: (ImportField | null)[];
} {
  const [head, ...body] = table;
  if (!head) throw new ErpError('EMPTY_FILE');
  const columns = head.map((h) => headerField(h) ?? null);
  const seen = new Set<ImportField>();
  for (const c of columns) {
    if (!c) continue;
    if (seen.has(c)) throw new ErpError('DUPLICATE_COLUMN', { column: c });
    seen.add(c);
  }
  for (const need of ['styleCode', 'size', 'colour', 'mrp'] as const)
    if (!seen.has(need)) throw new ErpError('MISSING_COLUMN', { column: need });
  if (body.length > IMPORT_MAX_ROWS)
    throw new ErpError('TOO_MANY_ROWS', { max: IMPORT_MAX_ROWS });
  const rows = body.map((cells) => {
    const r: ImportRow = {};
    columns.forEach((c, i) => {
      const v = (cells[i] ?? '').trim();
      if (c && v) r[c] = v;
    });
    return r;
  });
  return { rows, columns };
}

/** Rupees as typed in Excel ("1,299", "₹1299.50", "Rs. 99") to paise. */
export function rupeesToPaise(value: string): number {
  const v = value.replace(/^(₹|rs\.?|inr)\s*/i, '').replace(/,/g, '');
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(v)) throw new ErpError('INVALID_PRICE');
  const [whole, frac = ''] = v.split('.') as [string, string?];
  return Number(whole) * 100 + Number((frac + '00').slice(0, 2));
}

/** SKU part from a size or colour: uppercase letters and digits only. */
export function skuPart(value: string, max: number): string {
  const out = value
    .normalize('NFKD')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, max);
  if (!out) throw new ErpError('INVALID_SIZE_OR_COLOUR');
  return out;
}

export function skuFor(styleCode: string, size: string, colour: string) {
  const sku = `${styleCode}-${skuPart(size, 6)}-${skuPart(colour, 8)}`;
  if (sku.length > 40) throw new ErpError('SKU_TOO_LONG');
  return sku;
}

export type ExistingStyle = {
  code: string;
  name: string;
  hsn: string;
  uom: string;
  department: string | null;
  category: string | null;
  brand: string | null;
};
export type ExistingMaster = {
  /** Styles whose codes appear in the file. */
  styles: readonly ExistingStyle[];
  /** Items of those styles, plus any item holding a SKU or barcode in the file. */
  items: readonly {
    styleCode: string;
    size: string;
    colour: string;
    sku: string;
    barcode: string | null;
  }[];
};

export type PlannedStyle = {
  code: string;
  name: string;
  hsn: string;
  uom: Uom;
  department: string | null;
  category: string | null;
  brand: string | null;
};
export type PlannedItem = {
  row: number;
  styleCode: string;
  size: string;
  colour: string;
  sku: string;
  barcode: string | null;
  mrp: number;
  rsp: number;
  wsp: number;
};
export type RowResult = {
  /** 1-based line in the file, counting the header as line 1. */
  line: number;
  status: 'new' | 'exists' | 'error';
  styleCode: string;
  sku: string | null;
  errors: string[];
  warnings: string[];
};
export type ImportPlan = {
  newStyles: PlannedStyle[];
  newItems: PlannedItem[];
  results: RowResult[];
  summary: {
    rows: number;
    newStyles: number;
    newItems: number;
    existing: number;
    errors: number;
    warnings: number;
  };
};

const STYLE_CODE = /^[A-Z0-9][A-Z0-9._/-]{0,23}$/;
const HSN = /^[0-9]{4}([0-9]{2}){0,2}$/;
const BARCODE = /^[0-9A-Z.$/+%-]{4,32}$/;
const key = (code: string, size: string, colour: string) =>
  `${code}\u0000${size.toUpperCase()}\u0000${colour.toUpperCase()}`;

/**
 * Plans an import. Every row is checked on its own and against the file and
 * the existing master, so one dry run lists every problem at once.
 * Rules:
 * - Style details (name, HSN, unit, groups) come from the style's first row
 *   with them; later rows that disagree are errors.
 * - A style already in the master keeps its details; a file that disagrees
 *   gets a warning and the master wins.
 * - A size x colour cell already in the master is left unchanged ("exists").
 * - RSP defaults to MRP and WSP to RSP; WSP <= RSP <= MRP.
 * - SKUs and barcodes must be unique across the file and the master.
 */
export function planItemImport(
  rows: readonly ImportRow[],
  existing: ExistingMaster,
): ImportPlan {
  if (rows.length > IMPORT_MAX_ROWS)
    throw new ErpError('TOO_MANY_ROWS', { max: IMPORT_MAX_ROWS });
  const oldStyles = new Map(existing.styles.map((s) => [s.code, s]));
  const oldCells = new Set(
    existing.items.map((i) => key(i.styleCode, i.size, i.colour)),
  );
  const oldSku = new Map(
    existing.items.map((i) => [i.sku, key(i.styleCode, i.size, i.colour)]),
  );
  const oldBarcode = new Map(
    existing.items
      .filter((i) => i.barcode)
      .map((i) => [i.barcode as string, key(i.styleCode, i.size, i.colour)]),
  );
  const fileStyles = new Map<string, { style: PlannedStyle; line: number }>();
  const fileCells = new Map<string, number>();
  const fileSku = new Map<string, number>();
  const fileBarcode = new Map<string, number>();
  const newItems: PlannedItem[] = [];
  const results: RowResult[] = [];
  const touched = new Set<string>();

  // First pass: a new style takes its details from its first row that has a
  // valid name and HSN.
  rows.forEach((raw, index) => {
    const code = (raw.styleCode ?? '').trim().toUpperCase();
    if (!STYLE_CODE.test(code) || oldStyles.has(code) || fileStyles.has(code))
      return;
    const name = (raw.styleName ?? '').trim();
    const hsn = (raw.hsn ?? '').replace(/\s/g, '');
    const uomRaw = (raw.uom ?? '').trim().toUpperCase().replace(/\.$/, '');
    const uom = uomRaw ? UOM_ALIAS[uomRaw] : 'PCS';
    const group = (v: string | undefined) => (v ?? '').trim() || null;
    const groups = [raw.department, raw.category, raw.brand].map(group);
    if (
      name.length < 2 ||
      name.length > 120 ||
      !HSN.test(hsn) ||
      !uom ||
      groups.some((g) => g !== null && g.length > 40)
    )
      return;
    fileStyles.set(code, {
      line: index + 2,
      style: {
        code,
        name,
        hsn,
        uom,
        department: groups[0] ?? null,
        category: groups[1] ?? null,
        brand: groups[2] ?? null,
      },
    });
  });

  rows.forEach((raw, index) => {
    const line = index + 2;
    const errors: string[] = [],
      warnings: string[] = [];
    const code = (raw.styleCode ?? '').trim().toUpperCase();
    const size = (raw.size ?? '').trim();
    const colour = (raw.colour ?? '').trim();
    const result: RowResult = {
      line,
      status: 'error',
      styleCode: code,
      sku: null,
      errors,
      warnings,
    };
    results.push(result);

    if (!STYLE_CODE.test(code)) errors.push('INVALID_STYLE_CODE');
    if (size.length < 1 || size.length > 12) errors.push('INVALID_SIZE');
    if (colour.length < 1 || colour.length > 30) errors.push('INVALID_COLOUR');

    // Style details on this row, if any.
    const uomRaw = (raw.uom ?? '').trim().toUpperCase().replace(/\.$/, '');
    const uom = uomRaw ? UOM_ALIAS[uomRaw] : undefined;
    if (uomRaw && !uom) errors.push('INVALID_UOM');
    const hsn = (raw.hsn ?? '').replace(/\s/g, '');
    if (hsn && !HSN.test(hsn)) errors.push('INVALID_HSN');
    const name = (raw.styleName ?? '').trim();
    if (name && (name.length < 2 || name.length > 120))
      errors.push('INVALID_NAME');
    const group = (v: string | undefined, field: string) => {
      const t = (v ?? '').trim();
      if (t.length > 40) errors.push('INVALID_' + field);
      return t || null;
    };
    const department = group(raw.department, 'DEPARTMENT');
    const category = group(raw.category, 'CATEGORY');
    const brand = group(raw.brand, 'BRAND');

    if (STYLE_CODE.test(code)) {
      const old = oldStyles.get(code);
      const first = fileStyles.get(code);
      const against = old ?? first?.style;
      const differs =
        against &&
        ((name && name !== against.name) ||
          (hsn && hsn !== against.hsn) ||
          (uom && uom !== against.uom) ||
          (department && department !== against.department) ||
          (category && category !== against.category) ||
          (brand && brand !== against.brand));
      if (old && differs) warnings.push('STYLE_EXISTS_DETAILS_KEPT');
      else if (!old && first && differs && first.line !== line)
        errors.push('STYLE_DETAILS_DIFFER');
      else if (!old && !first) {
        // No row of this new style has a usable name and HSN.
        if (!name) errors.push('NAME_REQUIRED');
        if (!hsn) errors.push('HSN_REQUIRED');
      }
    }

    // Prices.
    let mrp = -1,
      rsp = -1,
      wsp = -1;
    const price = (v: string | undefined, what: string) => {
      if (!v) return undefined;
      try {
        return rupeesToPaise(v);
      } catch {
        errors.push('INVALID_' + what);
        return -1;
      }
    };
    const m = price(raw.mrp, 'MRP');
    if (m === undefined) errors.push('MRP_REQUIRED');
    else mrp = m;
    rsp = price(raw.rsp, 'RSP') ?? mrp;
    wsp = price(raw.wsp, 'WSP') ?? rsp;
    if (mrp >= 0 && rsp >= 0 && wsp >= 0 && !(wsp <= rsp && rsp <= mrp))
      errors.push('PRICE_ORDER');

    // Barcode: Excel shows long numbers as 8.90123E+12 unless the column is text.
    let barcode: string | null =
      (raw.barcode ?? '').trim().toUpperCase() || null;
    if (barcode && /^\d+(\.\d+)?E\+\d+$/.test(barcode)) {
      errors.push('BARCODE_SCIENTIFIC');
      barcode = null;
    } else if (barcode && !BARCODE.test(barcode)) {
      errors.push('INVALID_BARCODE');
      barcode = null;
    }

    let sku: string | null = null;
    if (STYLE_CODE.test(code) && size && colour) {
      try {
        sku = skuFor(code, size, colour);
      } catch (e) {
        if (e instanceof ErpError) errors.push(e.code);
        else throw e;
      }
    }
    result.sku = sku;
    if (!sku) return;

    const k = key(code, size, colour);
    const dupLine = fileCells.get(k);
    if (dupLine) errors.push('DUPLICATE_ROW');
    else fileCells.set(k, line);
    if (oldCells.has(k)) {
      if (!errors.length) {
        result.status = 'exists';
        if (barcode && oldBarcode.get(barcode) !== k)
          warnings.push('BARCODE_NOT_UPDATED');
      }
      return;
    }
    const skuOwner = oldSku.get(sku);
    if ((skuOwner && skuOwner !== k) || (!dupLine && fileSku.has(sku)))
      errors.push('SKU_CLASH');
    else fileSku.set(sku, line);
    if (barcode) {
      if (oldBarcode.has(barcode) || fileBarcode.has(barcode))
        errors.push('DUPLICATE_BARCODE');
      else fileBarcode.set(barcode, line);
    }
    if (errors.length) return;
    result.status = 'new';
    touched.add(code);
    newItems.push({
      row: line,
      styleCode: code,
      size,
      colour,
      sku,
      barcode,
      mrp,
      rsp,
      wsp,
    });
  });

  // A new style is created only if at least one of its rows is valid and new,
  // and no row of it has an error (a style is imported whole or not at all).
  const failed = new Set(
    results.filter((r) => r.status === 'error').map((r) => r.styleCode),
  );
  const newStyles = [...fileStyles.values()]
    .filter((s) => touched.has(s.style.code) && !failed.has(s.style.code))
    .map((s) => s.style);
  const summary = {
    rows: rows.length,
    newStyles: newStyles.length,
    newItems: newItems.length,
    existing: results.filter((r) => r.status === 'exists').length,
    errors: results.filter((r) => r.status === 'error').length,
    warnings: results.filter((r) => r.warnings.length).length,
  };
  return { newStyles, newItems, results, summary };
}
