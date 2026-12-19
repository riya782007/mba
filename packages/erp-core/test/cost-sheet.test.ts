import { describe, expect, it } from 'vitest';

import { costSheet, ErpError, materialUnitCost, rateFor } from '../src';

const gst = (taxable: number) => rateFor('6109', taxable, '2026-12-10');
const bom = [
  { material: 'fabric', perPiece: 1_200, shrinkBp: 500 }, // 1.2 m + 5%
  { material: 'thread', perPiece: 50, shrinkBp: 0 }, // 0.05 cone
  {
    material: 'trims-kit',
    perPiece: 1_000,
    shrinkBp: 0,
    children: [{ material: 'button', perPiece: 6_000, shrinkBp: 1_000 }],
  },
];
const code = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    if (e instanceof ErpError) return e.code;
    throw e;
  }
  return 'NO_ERROR';
};

describe('cost sheet', () => {
  it('costs a piece from the BOM, job charge and overheads, then prices it', () => {
    const s = costSheet({
      bom,
      unitCost: { fabric: 20_000, thread: 6_000, button: 200 },
      chargePerPiece: 4_000,
      overheadPerPiece: 1_000,
      pricing: { markupBp: 10_000 },
      gstRateFor: gst,
      currentRsp: 99_900,
      currentRate: 500,
    });
    expect(s.lines).toEqual([
      // 6 buttons + 10% wastage = 6.6 a piece.
      { material: 'button', qtyPerPiece: 6_600, unitCost: 200, cost: 1_320 },
      // 1.2 m + 5% = 1.26 m at ₹200 a metre.
      {
        material: 'fabric',
        qtyPerPiece: 1_260,
        unitCost: 20_000,
        cost: 25_200,
      },
      { material: 'thread', qtyPerPiece: 50, unitCost: 6_000, cost: 300 },
    ]);
    expect(s.material).toBe(26_820);
    expect(s.landed).toBe(31_820);
    // 100% markup: ₹636.40 before GST, 5% band.
    expect(s.projected).toEqual({ taxable: 63_640, rate: 500, rsp: 66_822 });
    // Today's ₹999 RSP is ₹951.43 before GST: 66.56% margin over cost.
    expect(s.current).toEqual({
      rsp: 99_900,
      taxable: 95_143,
      marginBp: 6_656,
    });
  });

  it('lists materials without a cost and projects no price', () => {
    const s = costSheet({
      bom,
      unitCost: { fabric: 20_000, thread: null },
      chargePerPiece: 0,
      overheadPerPiece: 0,
      pricing: { marginBp: 5_000 },
      gstRateFor: gst,
      currentRsp: 99_900,
      currentRate: 500,
    });
    expect(s.missing).toEqual(['button', 'thread']);
    expect(s.projected).toBeNull();
    expect(s.current?.marginBp).toBe(0);
    expect(s.lines.find((l) => l.material === 'button')?.cost).toBeNull();
  });

  it('prices on margin and skips the comparison without a current RSP', () => {
    const s = costSheet({
      bom: [{ material: 'fabric', perPiece: 1_000, shrinkBp: 0 }],
      unitCost: { fabric: 50_000 },
      chargePerPiece: 0,
      overheadPerPiece: 0,
      pricing: { marginBp: 5_000 },
      gstRateFor: gst,
    });
    expect(s.projected).toEqual({ taxable: 100_000, rate: 500, rsp: 105_000 });
    expect(s.current).toBeNull();
    expect(
      code(() =>
        costSheet({
          bom: [{ material: 'fabric', perPiece: 1_000, shrinkBp: 0 }],
          unitCost: { fabric: 1 },
          chargePerPiece: -1,
          overheadPerPiece: 0,
          pricing: { markupBp: 0 },
          gstRateFor: gst,
        }),
      ),
    ).not.toBe('NO_ERROR');
  });
});

it('rounds material cost consistently for on-hand stock and the last depleted receipt', () => {
  const last = { qty: '3000', value: '302' };
  expect(materialUnitCost(undefined, last)).toEqual({
    unitCost: 101,
    source: 'lastReceipt',
  });
  expect(materialUnitCost(last, undefined)).toEqual({
    unitCost: 101,
    source: 'stock',
  });
  expect(materialUnitCost({ qty: '1000', value: '0' }, last)).toEqual({
    unitCost: 0,
    source: 'stock',
  });
  expect(materialUnitCost(undefined, undefined)).toEqual({
    unitCost: null,
    source: null,
  });
});
