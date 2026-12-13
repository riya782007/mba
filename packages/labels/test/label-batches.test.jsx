import React from 'react';
import { describe, expect, it } from 'vitest';
import { labelBatches, runsOf } from '../src/labelBatches';
describe('printing stickers in batches that can be stopped', () => {
  it('prints a short run in one go, with nothing to stop between', () => {
    expect(labelBatches(30, 3)).toEqual([{ from: 0, to: 30 }]);
    expect(labelBatches(60, 3)).toEqual([{ from: 0, to: 60 }]);
  });
  it('starts a long run with one test row, then batches of whole rows', () => {
    const b = labelBatches(344, 3);
    expect(b[0]).toEqual({ from: 0, to: 3 });
    expect(b[1]).toEqual({ from: 3, to: 63 });
    expect(b[b.length - 1].to).toBe(344);
    expect(b.slice(1, -1).every((x) => (x.to - x.from) % 3 === 0)).toBe(true);
    expect(b.every((x, i) => i === 0 || x.from === b[i - 1].to)).toBe(true);
  });
  it('caps what a 1000-for-100 mistake can waste at the test row', () => {
    const b = labelBatches(1e3, 3);
    expect(b[0].to - b[0].from).toBe(3);
    expect(b.length).toBe(1 + Math.ceil(997 / 60));
  });
  it('never ends a batch mid-row, and 0 means all at once', () => {
    expect(labelBatches(100, 3, 50, false)[0]).toEqual({ from: 0, to: 51 });
    expect(labelBatches(500, 3, 0)).toEqual([{ from: 0, to: 500 }]);
    expect(labelBatches(0, 3)).toEqual([]);
  });
  it('groups identical stickers so the TSC gets one print command per product', () => {
    const a = { id: 'a' },
      b = { id: 'b' };
    expect(runsOf([a, a, a, b, b, a])).toEqual([
      { item: a, n: 3 },
      { item: b, n: 2 },
      { item: a, n: 1 },
    ]);
  });
});
import {
  DEFAULT_CFG as NAME_ONLY_CFG,
  upgradeLabelCfg,
  validateLabelPrint,
  PrintSheet,
} from '../src/layout';
const DEFAULT_CFG = {
  ...NAME_ONLY_CFG,
  show: {
    shop: true,
    item: true,
    style: true,
    color: true,
    rate: true,
    tk: false,
    code: false,
    qty: true,
    cost_code: true,
    line: true,
  },
};
import { renderToStaticMarkup } from 'react-dom/server';
describe("the shop's stickers, printed as the old software prints them", () => {
  const PAGE = {
    preset: 'rjpage',
    mode: 'sheet',
    sheetW: 101.6,
    sheetH: 152.4,
    w: 33,
    h: 15,
    cols: 3,
    rows: 9,
    gapX: 1.3,
    gapY: 1.93,
    left: 3.5,
    edgeR: 100,
    qr: 8,
    font: 5,
    offX: 0,
    offY: 0,
  };
  it("defaults to one row of 3 stickers per print, on the printer's own row-sized stock", () => {
    expect(DEFAULT_CFG).toMatchObject({
      preset: 'rjrow',
      mode: 'roll',
      driverPaper: true,
      w: 33,
      h: 15,
      cols: 3,
      edgeR: 104,
    });
    expect(() =>
      validateLabelPrint(DEFAULT_CFG, [
        {
          p: {
            item: 'KADA',
            item_code: '204',
            style: 'K1',
            color: '',
            tk: '',
            rate: 0,
          },
          qtyOnLabel: 1,
          copies: 1,
        },
      ]),
    ).not.toThrow();
  });
  it('a row never wastes stickers: batches are whole rows and the test is one row', () => {
    const b = labelBatches(344, DEFAULT_CFG.cols);
    expect(b[0]).toEqual({ from: 0, to: 3 });
    expect(b.every((x) => x.from % 3 === 0)).toBe(true);
  });
  it("sends no page size, so Chrome can't turn the short, wide row sideways", () => {
    const html = renderToStaticMarkup(
      <PrintSheet
        cfg={DEFAULT_CFG}
        jobs={[
          {
            p: {
              item: 'EARING',
              item_code: '203',
              style: 'K5210/11P',
              rate: 32e3,
              type: 'PCS',
            },
            qtyOnLabel: 1,
            copies: 1,
          },
        ]}
      />,
    );
    expect(html).toContain('@page{margin:0}');
    expect(html).not.toMatch(/@page\{size/);
    expect(html).toContain('9320X1PCS');
  });
  it("keeps the third sticker inside the printer's 104 mm", () => {
    const c = DEFAULT_CFG,
      x3 = c.offX + 2 * (c.w + c.gapX);
    expect(Math.min(c.w, c.edgeR - x3)).toBeGreaterThan(c.qr + 2 * c.pad + 8);
  });
  it('moves a device on any earlier default (50 × 20, 103 × 15 rows, the 4 × 6 page) to it', () => {
    for (const old of [
      { preset: 'rj', mode: 'roll', w: 50, h: 20, cols: 1 },
      { preset: 'rj3', mode: 'roll', w: 33, h: 15, cols: 3, gapX: 2 },
      PAGE,
      { ...PAGE, left: 0, edgeR: void 0, qr: 11 },
    ])
      expect(
        upgradeLabelCfg({ ...DEFAULT_CFG, ...old, shop: 'RJ' }),
      ).toMatchObject({
        preset: 'rjrow',
        mode: 'roll',
        driverPaper: true,
        shop: 'RJ',
      });
  });
  it('leaves anything set by hand alone', () => {
    expect(upgradeLabelCfg({ ...DEFAULT_CFG, ...PAGE, offX: 1 })).toMatchObject(
      { preset: 'rjpage', offX: 1 },
    );
    expect(
      upgradeLabelCfg({
        ...DEFAULT_CFG,
        preset: 'custom',
        mode: 'roll',
        w: 40,
        h: 25,
        cols: 2,
      }),
    ).toMatchObject({ w: 40, h: 25, cols: 2 });
    expect(upgradeLabelCfg(null)).toMatchObject({ preset: 'rjrow' });
  });
});
import { runBatches, printerSig } from '../src/layout';
describe('a computer can never waste more than one row before someone checks it', () => {
  it('unchecked: one row first, even for a short run, then the rest in normal batches', () => {
    expect(runBatches(9, 3, 60, true, false)).toEqual([
      { from: 0, to: 3 },
      { from: 3, to: 9 },
    ]);
    const b = runBatches(344, 3, 60, true, false);
    expect(b[0]).toEqual({ from: 0, to: 3 });
    expect(b[b.length - 1].to).toBe(344);
    expect(b.every((x, i) => i === 0 || x.from === b[i - 1].to)).toBe(true);
    expect(runBatches(2, 3, 60, true, false)).toEqual([{ from: 0, to: 2 }]);
  });
  it('limits a new long run on a calibrated counter to a row, then allows whole batches', () => {
    expect(runBatches(1000, 3, 60, true, true)[0]).toEqual({ from: 0, to: 3 });
    expect(runBatches(997, 3, 60, false, true)[0]).toEqual({ from: 0, to: 60 });
    expect(runBatches(1000, 3, 0, true, true)).toEqual([{ from: 0, to: 1000 }]);
  });
  it('checked: prints as before', () => {
    expect(runBatches(9, 3, 60, true, true)).toEqual([{ from: 0, to: 9 }]);
  });
  it('ink placement and shop name changes both require a test row', () => {
    expect(printerSig({ ...DEFAULT_CFG, offX: 3 })).not.toBe(
      printerSig(DEFAULT_CFG),
    );
    expect(printerSig({ ...DEFAULT_CFG, shop: 'RJ' })).not.toBe(
      printerSig(DEFAULT_CFG),
    );
  });
});
import { purchaseLabelJobs } from '../src/purchase-labels';
describe('each sticker says which line of the bill its goods are on', () => {
  it('purchase labels carry the bill line, printed small on the third line beside the cost code', () => {
    const mk = (id, item) => ({
      id,
      code: id,
      item_code: id === 'a' ? '203' : '204',
      item,
      style: 'S',
      color: '',
      type: 'PCS',
      pack: 1,
      rate: 32e3,
      cost_code: 'KX',
      barcodes: [],
    });
    const purchase = {
      status: 'final',
      items: [
        { product_id: 'a', qty: 2, pack: 1 },
        { product_id: 'b', qty: 3, pack: 1 },
      ],
    };
    const jobs = purchaseLabelJobs(purchase, [
      mk('a', 'EARING'),
      mk('b', 'KADA'),
    ]);
    expect(jobs.map((j) => j.line)).toEqual([1, 2]);
    const html = renderToStaticMarkup(
      <PrintSheet cfg={DEFAULT_CFG} jobs={[jobs[1]]} />,
    );
    expect(html).toMatch(/>KADA<\/text>/);
    expect(html).toMatch(/KXZ<\/text><rect[^>]+\/><text[^>]*>2<\/text>/);
    expect(
      renderToStaticMarkup(
        <PrintSheet
          cfg={{ ...DEFAULT_CFG, show: { ...DEFAULT_CFG.show, line: false } }}
          jobs={[jobs[1]]}
        />,
      ),
    ).not.toMatch(/>2<\/text>/);
  });
});
