import { describe, expect, it } from 'vitest';

import {
  catalogueBindings,
  catalogueRows,
  catalogueStyleCode,
  type CatalogueVariant,
  planCatalogue,
  planItemImport,
} from '../src';

const v = (over: Partial<CatalogueVariant> = {}): CatalogueVariant => ({
  variant: 'v1',
  product: 'p1',
  article: 'KND-101',
  name: 'Kundan Bridal Choker',
  unit: 'piece',
  size: '',
  colour: 'Gold',
  sku: 'KND101G',
  rate: 29900,
  ...over,
});

describe('catalogue items into the ERP item master', () => {
  it('makes a valid style code from a supplier article', () => {
    expect(catalogueStyleCode('knd 101')).toBe('KND-101');
    expect(catalogueStyleCode('  #Ear/Ring 2*')).toBe('EAR/RING-2');
    expect(catalogueStyleCode('Café')).toBe('CAFE');
    expect(catalogueStyleCode('x'.repeat(40))).toHaveLength(24);
    expect(catalogueStyleCode('***')).toBe('');
  });

  it('turns each variant into one import row, in order', () => {
    const rows = catalogueRows(
      [
        v(),
        v({
          variant: 'v2',
          unit: 'Pair',
          size: 'M',
          colour: '',
          sku: 'er 204',
          rate: 19905,
          hsn: '711719',
        }),
        v({ variant: 'v3', unit: 'packet', sku: 'AB' }),
      ],
      '7117',
    );
    expect(rows[0]).toEqual({
      styleCode: 'KND-101',
      styleName: 'Kundan Bridal Choker',
      hsn: '7117',
      uom: 'PCS',
      size: 'FREE',
      colour: 'Gold',
      mrp: '299.00',
      rsp: '299.00',
      wsp: '299.00',
      barcode: 'KND101G',
    });
    expect(rows[1]).toMatchObject({
      hsn: '711719',
      uom: 'PAIR',
      size: 'M',
      colour: 'NA',
      mrp: '199.05',
      // A label code with a space can't be a barcode; the ERP SKU still scans.
      barcode: '',
    });
    // Packets sell by the piece; a two-letter code is too short to be a barcode.
    expect(rows[2]).toMatchObject({ uom: 'PCS', barcode: '' });
  });

  it('gives a second product with the same article its own style', () => {
    const rows = catalogueRows(
      [
        v(),
        v({ variant: 'v2', product: 'p2', name: 'Other Choker' }),
        v({ variant: 'v3', colour: 'Ruby' }),
        v({ variant: 'v4', product: 'p3', article: 'x'.repeat(30) }),
        v({ variant: 'v5', product: 'p4', article: 'x'.repeat(30) }),
      ],
      '7117',
    );
    expect(rows.map((r) => r.styleCode)).toEqual([
      'KND-101',
      'KND-101-2',
      'KND-101',
      'X'.repeat(24),
      'X'.repeat(22) + '-2',
    ]);
  });

  it('plans cleanly with the Excel import rules', () => {
    const plan = planItemImport(
      catalogueRows(
        [v(), v({ variant: 'v2', colour: 'Ruby', sku: 'KND101R' })],
        '7117',
      ),
      { styles: [], items: [] },
    );
    expect(plan.summary).toMatchObject({
      newStyles: 1,
      newItems: 2,
      errors: 0,
    });
    expect(plan.newItems.map((i) => [i.row, i.sku, i.barcode])).toEqual([
      [2, 'KND-101-FREE-GOLD', 'KND101G'],
      [3, 'KND-101-FREE-RUBY', 'KND101R'],
    ]);
  });
});

describe('links across supplier deliveries', () => {
  const item = {
    styleCode: 'KND-101',
    sku: 'KND-101-FREE-GOLD',
    size: 'FREE',
    colour: 'Gold',
    barcode: null,
  };
  const style = {
    code: 'KND-101',
    name: 'Kundan Bridal Choker',
    uom: 'PCS',
    hsn: '7117',
    brand: null,
    category: null,
    department: null,
  };
  it('reserves earlier mappings before considering a later delivery and suffix', () => {
    const bindings = catalogueBindings([
      { product: 'p1', styleCode: 'KND-101' },
      { product: 'p2', styleCode: 'KND-101-2' },
    ]);
    const variants = [
      v({ product: 'p3' }),
      v({ product: 'p2', article: 'renamed' }),
    ];
    expect(
      catalogueRows(variants, '7117', bindings).map((r) => r.styleCode),
    ).toEqual(['KND-101-3', 'KND-101-2']);
  });
  it('holds an ambiguous product or style without reassigning any links', () => {
    const bindings = catalogueBindings([
      { product: 'p1', styleCode: 'A' },
      { product: 'p1', styleCode: 'B' },
      { product: 'p2', styleCode: 'A' },
    ]);
    expect(bindings.ambiguous).toEqual(new Set(['p1', 'p2']));
    const rows = catalogueRows([v()], '7117', bindings);
    const plan = planCatalogue(
      [v()],
      rows,
      { styles: [], items: [] },
      bindings,
    );
    expect(plan.summary).toMatchObject({
      errors: 1,
      newItems: 0,
      newStyles: 0,
    });
  });
  it('previews the missing shelf barcode and holds inactive, claimed or mismatched cells', () => {
    const bindings = catalogueBindings([]);
    const variants = [v(), v({ variant: 'v2', colour: 'Red', sku: 'KND101R' })];
    const rows = catalogueRows(variants, '7117');
    const withItem = (over: {
      barcode?: string;
      variant?: string;
      active?: boolean;
    }) =>
      planCatalogue(
        variants,
        rows,
        { styles: [style], items: [{ ...item, ...over }] },
        bindings,
      );
    expect(withItem({}).results[0]?.warnings).toEqual([
      'CATALOGUE_ADD_BARCODE',
    ]);
    expect(withItem({}).summary).toMatchObject({ existing: 1, newItems: 1 });
    for (const over of [
      { active: false },
      { variant: 'v9' },
      { barcode: 'OTHER' },
    ]) {
      const plan = withItem(over);
      expect(plan.summary).toMatchObject({
        errors: 2,
        newItems: 0,
        existing: 0,
      });
      expect(plan.results.map((r) => r.errors[0])).toEqual([
        'CATALOGUE_IDENTITY_CONFLICT',
        'CATALOGUE_STYLE_HELD',
      ]);
    }
    expect(
      planCatalogue(
        variants,
        rows,
        { styles: [{ ...style, name: 'Other' }], items: [] },
        bindings,
      ).summary.errors,
    ).toBe(2);
  });
  it('blocks collisions between scanned codes and generated SKUs, including across a file', () => {
    const one = [v()];
    const plan = planCatalogue(
      one,
      catalogueRows(one, '7117'),
      { styles: [], items: [{ ...item, sku: 'KND101G', styleCode: 'A' }] },
      catalogueBindings([]),
    );
    expect(plan.summary.errors).toBe(1);
    const both = [v(), v({ product: 'p2', article: 'Other', sku: item.sku })];
    expect(
      planCatalogue(
        both,
        catalogueRows(both, '7117'),
        { styles: [], items: [] },
        catalogueBindings([]),
      ).summary.errors,
    ).toBe(2);
    const bad = [v({ article: '*' })];
    expect(
      planCatalogue(
        bad,
        catalogueRows(bad, '7117'),
        { styles: [], items: [] },
        catalogueBindings([]),
      ).summary.errors,
    ).toBe(1);
  });
});
