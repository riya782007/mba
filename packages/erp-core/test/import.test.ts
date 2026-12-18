import { describe, expect, it } from 'vitest';

import {
  ErpError,
  type ExistingMaster,
  headerField,
  IMPORT_MAX_ROWS,
  type ImportRow,
  parseDelimited,
  planItemImport,
  rupeesToPaise,
  skuFor,
  tableToRows,
} from '../src';

const none: ExistingMaster = { styles: [], items: [] };
const tee = (
  size: string,
  colour: string,
  extra: ImportRow = {},
): ImportRow => ({
  styleCode: 'tee-101',
  styleName: 'Crew neck tee',
  hsn: '6109',
  size,
  colour,
  mrp: '999',
  ...extra,
});
const code = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    if (e instanceof ErpError) return e.code;
    throw e;
  }
  return 'NO_ERROR';
};

describe('reading the file', () => {
  it('reads CSV with quotes, doubled quotes, CRLF, a BOM and blank lines', () => {
    const text =
      '\uFEFFStyle Code,Name,Size\r\nA1,"Tee, ""classic""",M\r\n\r\nA2,Polo,L';
    expect(parseDelimited(text)).toEqual([
      ['Style Code', 'Name', 'Size'],
      ['A1', 'Tee, "classic"', 'M'],
      ['A2', 'Polo', 'L'],
    ]);
  });

  it('reads cells pasted from Excel as tab-separated text', () => {
    expect(parseDelimited('Article\tColor\nA1\tNavy, dark\n')).toEqual([
      ['Article', 'Color'],
      ['A1', 'Navy, dark'],
    ]);
  });

  it('refuses an unclosed quote', () => {
    expect(code(() => parseDelimited('a,"b\n'))).toBe('UNCLOSED_QUOTE');
  });

  it('maps common header names', () => {
    expect(headerField('Article No.')).toBe('styleCode');
    expect(headerField('Color')).toBe('colour');
    expect(headerField('HSN/SAC')).toBe('hsn');
    expect(headerField('Selling Price')).toBe('rsp');
    expect(headerField('EAN')).toBe('barcode');
    expect(headerField('Supplier')).toBeUndefined();
  });

  it('turns a table into rows and ignores unknown columns', () => {
    const { rows, columns } = tableToRows([
      ['Style', 'Size', 'Colour', 'MRP', 'Notes'],
      ['A1', ' M ', 'Navy', '499', 'x'],
      ['A1', 'L', 'Navy'],
    ]);
    expect(columns).toEqual(['styleCode', 'size', 'colour', 'mrp', null]);
    expect(rows).toEqual([
      { styleCode: 'A1', size: 'M', colour: 'Navy', mrp: '499' },
      { styleCode: 'A1', size: 'L', colour: 'Navy' },
    ]);
  });

  it('needs style, size, colour and MRP columns, once each', () => {
    expect(code(() => tableToRows([]))).toBe('EMPTY_FILE');
    expect(code(() => tableToRows([['Style', 'Size', 'Colour']]))).toBe(
      'MISSING_COLUMN',
    );
    expect(
      code(() => tableToRows([['Style', 'Article', 'Size', 'Colour', 'MRP']])),
    ).toBe('DUPLICATE_COLUMN');
    const big = [
      ['Style', 'Size', 'Colour', 'MRP'],
      ...Array.from({ length: IMPORT_MAX_ROWS + 1 }, () => [
        'A',
        'M',
        'R',
        '1',
      ]),
    ];
    expect(code(() => tableToRows(big))).toBe('TOO_MANY_ROWS');
  });

  it('reads rupees the way Excel shows them', () => {
    expect(rupeesToPaise('1,299')).toBe(129_900);
    expect(rupeesToPaise('₹1299.5')).toBe(129_950);
    expect(rupeesToPaise('Rs. 99.05')).toBe(9_905);
    expect(rupeesToPaise('0')).toBe(0);
    for (const bad of ['-5', '1.234', 'abc', '12345678', ''])
      expect(code(() => rupeesToPaise(bad))).toBe('INVALID_PRICE');
  });

  it('builds the same SKUs as the style screen', () => {
    expect(skuFor('TEE-101', 'XL', 'Off White')).toBe('TEE-101-XL-OFFWHITE');
    expect(skuFor('TEE-101', '32/34', 'Navy-Blue Melange')).toBe(
      'TEE-101-3234-NAVYBLUE',
    );
    expect(code(() => skuFor('TEE', '--', 'Navy'))).toBe(
      'INVALID_SIZE_OR_COLOUR',
    );
    expect(code(() => skuFor('A'.repeat(25), 'XXXXXX', 'YYYYYYYY'))).toBe(
      'SKU_TOO_LONG',
    );
  });
});

describe('planning an import', () => {
  it('creates a new style with its size x colour cells and default prices', () => {
    const plan = planItemImport(
      [
        tee('M', 'Navy', { rsp: '899', wsp: '600', brand: 'Kora' }),
        tee('L', 'Navy', { styleName: '', hsn: '' }),
        tee('M', 'Off White', { mrp: '1,099' }),
      ],
      none,
    );
    expect(plan.summary).toEqual({
      rows: 3,
      newStyles: 1,
      newItems: 3,
      existing: 0,
      errors: 0,
      warnings: 0,
    });
    expect(plan.newStyles).toEqual([
      {
        code: 'TEE-101',
        name: 'Crew neck tee',
        hsn: '6109',
        uom: 'PCS',
        department: null,
        category: null,
        brand: 'Kora',
      },
    ]);
    expect(plan.newItems.map((i) => [i.sku, i.mrp, i.rsp, i.wsp])).toEqual([
      ['TEE-101-M-NAVY', 99_900, 89_900, 60_000],
      ['TEE-101-L-NAVY', 99_900, 99_900, 99_900],
      ['TEE-101-M-OFFWHITE', 109_900, 109_900, 109_900],
    ]);
    expect(plan.results.map((r) => r.line)).toEqual([2, 3, 4]);
  });

  it('takes style details from a later row when the first has none', () => {
    const plan = planItemImport(
      [
        { styleCode: 'S1', size: 'M', colour: 'Red', mrp: '100' },
        {
          styleCode: 'S1',
          styleName: 'Saree',
          hsn: '5208',
          uom: 'Nos.',
          size: 'Free',
          colour: 'Blue',
          mrp: '100',
        },
      ],
      none,
    );
    expect(plan.summary.errors).toBe(0);
    expect(plan.newStyles[0]).toMatchObject({ name: 'Saree', uom: 'PCS' });
  });

  it('lists every problem of a row at once', () => {
    const plan = planItemImport(
      [
        {
          styleCode: 'bad code!',
          size: '',
          colour: 'x'.repeat(31),
          mrp: 'abc',
          uom: 'BOX',
          hsn: '61',
          styleName: 'A',
          brand: 'b'.repeat(41),
          department: 'd'.repeat(41),
          category: 'c'.repeat(41),
        },
      ],
      none,
    );
    expect(plan.results[0]?.errors).toEqual([
      'INVALID_STYLE_CODE',
      'INVALID_SIZE',
      'INVALID_COLOUR',
      'INVALID_UOM',
      'INVALID_HSN',
      'INVALID_NAME',
      'INVALID_DEPARTMENT',
      'INVALID_CATEGORY',
      'INVALID_BRAND',
      'INVALID_MRP',
    ]);
    expect(plan.summary).toMatchObject({
      errors: 1,
      newStyles: 0,
      newItems: 0,
    });
  });

  it('needs a name, HSN and MRP for a new style', () => {
    const plan = planItemImport(
      [{ styleCode: 'N1', size: 'M', colour: 'Red' }],
      none,
    );
    expect(plan.results[0]?.errors).toEqual([
      'NAME_REQUIRED',
      'HSN_REQUIRED',
      'MRP_REQUIRED',
    ]);
  });

  it('refuses prices out of order and bad RSP/WSP', () => {
    const plan = planItemImport(
      [
        tee('M', 'Red', { rsp: '1200' }),
        tee('L', 'Red', { rsp: '800', wsp: '900' }),
        tee('XL', 'Red', { rsp: 'x', wsp: 'y' }),
      ],
      none,
    );
    expect(plan.results.map((r) => r.errors)).toEqual([
      ['PRICE_ORDER'],
      ['PRICE_ORDER'],
      ['INVALID_RSP', 'INVALID_WSP'],
    ]);
    expect(plan.newStyles).toEqual([]);
  });

  it('refuses rows of one new style with different details', () => {
    const plan = planItemImport(
      [tee('M', 'Red'), tee('L', 'Red', { hsn: '6110' })],
      none,
    );
    expect(plan.results[1]?.errors).toEqual(['STYLE_DETAILS_DIFFER']);
    // A style is imported whole or not at all.
    expect(plan.newStyles).toEqual([]);
  });

  it('catches duplicate rows, SKU clashes and barcodes', () => {
    const plan = planItemImport(
      [
        tee('M', 'Red', { barcode: '8901234567890' }),
        tee('m', 'RED'),
        tee('M', 'R-E-D'),
        tee('L', 'Red', { barcode: '8901234567890' }),
        tee('XL', 'Red', { barcode: '8.90123E+12' }),
        tee('S', 'Red', { barcode: 'ab' }),
      ],
      none,
    );
    expect(plan.results.map((r) => r.errors)).toEqual([
      [],
      ['DUPLICATE_ROW'],
      ['SKU_CLASH'],
      ['DUPLICATE_BARCODE'],
      ['BARCODE_SCIENTIFIC'],
      ['INVALID_BARCODE'],
    ]);
  });

  it('adds new cells to an existing style and leaves existing ones alone', () => {
    const existing: ExistingMaster = {
      styles: [
        {
          code: 'TEE-101',
          name: 'Crew neck tee',
          hsn: '6109',
          uom: 'PCS',
          department: null,
          category: 'Tops',
          brand: null,
        },
      ],
      items: [
        {
          styleCode: 'TEE-101',
          size: 'M',
          colour: 'Navy',
          sku: 'TEE-101-M-NAVY',
          barcode: '111111',
        },
        {
          styleCode: 'OLD',
          size: 'L',
          colour: 'Navy',
          sku: 'TEE-101-L-NAVY',
          barcode: '222222',
        },
      ],
    };
    const plan = planItemImport(
      [
        tee('M', 'Navy', { barcode: '999999' }),
        tee('M', 'Navy ', { styleName: 'Renamed tee' }),
        tee('L', 'Navy'),
        tee('XL', 'Navy', { barcode: '222222', hsn: '6110' }),
        tee('S', 'Navy', { styleName: '', hsn: '' }),
      ],
      existing,
    );
    expect(plan.results.map((r) => [r.status, r.errors, r.warnings])).toEqual([
      ['exists', [], ['BARCODE_NOT_UPDATED']],
      ['error', ['DUPLICATE_ROW'], ['STYLE_EXISTS_DETAILS_KEPT']],
      ['error', ['SKU_CLASH'], []],
      ['error', ['DUPLICATE_BARCODE'], ['STYLE_EXISTS_DETAILS_KEPT']],
      ['new', [], []],
    ]);
    expect(plan.newStyles).toEqual([]);
    expect(plan.newItems.map((i) => i.sku)).toEqual(['TEE-101-S-NAVY']);
    expect(plan.summary).toMatchObject({ existing: 1, warnings: 3 });
  });

  it('refuses more rows than one import takes', () => {
    const rows = Array.from({ length: IMPORT_MAX_ROWS + 1 }, () =>
      tee('M', 'R'),
    );
    expect(code(() => planItemImport(rows, none))).toBe('TOO_MANY_ROWS');
  });
});
