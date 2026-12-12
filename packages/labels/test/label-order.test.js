import { describe, it, expect } from 'vitest';
import { labelOrder, orderedLines, DEFAULT_ORDER } from '../src/label-order';
import { labelLines } from '../src/label-tspl';
import { renderLabelSvg } from '../src/label-artwork';
import { DEFAULT_CFG } from '../src/layout';
import { blankProduct } from '../src/products';
const p = {
  ...blankProduct('s'),
  id: 'p',
  item: 'SET',
  style: 'K5210',
  color: 'WHITE',
  entry_code: 'K221026',
  cost_code: 'PRO',
  rate: 42600,
  pack: 1,
};
const texts = (svg) =>
  [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);
describe('sticker order', () => {
  it('fills in a saved order and ignores rubbish', () => {
    expect(labelOrder(void 0)).toEqual(DEFAULT_ORDER);
    expect(labelOrder(['style', 'x', 'style', 'item']).slice(0, 2)).toEqual([
      'style',
      'item',
    ]);
    expect(labelOrder(['style'])).toHaveLength(DEFAULT_ORDER.length);
  });
  it('keeps Reference and Style on one line, in the chosen order', () => {
    expect(
      orderedLines(
        ['style', 'ref'],
        { style: 'K5210', ref: 'K221026' },
        false,
      )[0].text,
    ).toBe('K5210 K221026');
    expect(
      orderedLines(void 0, { style: 'K5210', ref: 'K221026' }, false)[0].text,
    ).toBe('K221026 K5210');
  });
  it('the usual order prints as before', () => {
    const look = {
      shop: 'S',
      show: {
        item: true,
        style: true,
        color: true,
        rate: true,
        qty: true,
        cost_code: true,
      },
      cur: '9',
    };
    expect(labelLines(look, p, 1).map((l) => l.text)).toEqual([
      'SET',
      'K221026 K5210',
      'WHITE',
      '9426X1PCS',
      'PRO',
    ]);
  });
  it('puts the cost code first and style before reference when he asks', () => {
    const look = {
      shop: 'S',
      show: {
        item: true,
        style: true,
        color: true,
        rate: true,
        qty: true,
        cost_code: true,
      },
      cur: '9',
      order: ['cost', 'style', 'ref', 'item'],
    };
    expect(labelLines(look, p, 1).map((l) => l.text)).toEqual([
      '9426X1PCS',
      'PRO',
      'K5210 K221026',
      'SET',
      'WHITE',
    ]);
    const svg = renderLabelSvg(
      {
        ...DEFAULT_CFG,
        cur: '9',
        order: ['cost', 'style', 'ref', 'item'],
        show: {
          ...DEFAULT_CFG.show,
          item: true,
          style: true,
          color: true,
          rate: true,
          qty: true,
          cost_code: true,
        },
      },
      p,
      1,
    );
    const t = texts(svg);
    expect(t.indexOf('K5210 K221026 WHITE')).toBeLessThan(t.indexOf('SET'));
    expect(t[t.length - 1]).toBe('9426X1PCS');
  });
  it('can hide the reference but keep the style', () => {
    const look = { shop: 'S', show: { style: true, ref: false } };
    expect(labelLines(look, p, 1).map((l) => l.text)).toEqual(['K5210']);
  });
});
import { padLines } from '../src/layout';
describe('each bill line starts a new row on the 3-across roll (owner, 25 Oct)', () => {
  it('fills the rest of the row with blanks when the next line starts', () => {
    const j = (id, line) => ({ p: { id }, line });
    const out = padLines(
      [j('a', 2), j('a', 2), j('a', 2), j('a', 2), j('b', 1), j('b', 1)],
      3,
    );
    expect(out.map((x) => (x.blank ? '_' : x.line)).join('')).toBe('2222__11');
    expect(padLines([j('a', 1), j('b', 2)], 1).length).toBe(2);
  });
});
