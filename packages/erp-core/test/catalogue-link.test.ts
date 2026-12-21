import { describe, expect, it } from 'vitest';

import {
  catalogueRows,
  catalogueStyleCode,
  type CatalogueVariant,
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
