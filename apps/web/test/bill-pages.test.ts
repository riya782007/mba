import { describe, expect, it } from 'vitest';

import { joinPages } from '../components/labels/bill-pages';
import { empty, fresh } from '../components/labels/model';

const row = (sr: string, article: string, quantity = '2', cost = '50') => ({
  ...empty,
  sr,
  article,
  quantity,
  cost,
  amount: String(Number(quantity) * Number(cost)),
  unit: 'piece',
});

describe('multi-page bills', () => {
  it('joins pages in order with header first and totals last', () => {
    const one = {
      ...fresh(),
      supplier: 'Sharma Arts',
      bill: 'T-9',
      date: '2026-12-31',
      lines: [row('1', 'K1'), row('2', 'K2')],
    };
    const two = {
      ...fresh(),
      total: '400',
      tax: '12',
      // The second photo repeats the last line of the first.
      lines: [row('2', 'K2'), row('3', 'K3'), row('4', 'K4')],
    };
    const bill = joinPages([one, two]);
    expect(bill?.supplier).toBe('Sharma Arts');
    expect(bill?.bill).toBe('T-9');
    expect(bill?.total).toBe('400');
    expect(bill?.tax).toBe('12');
    expect(bill?.lines.map((l) => l.sr)).toEqual(['1', '2', '3', '4']);
    expect(joinPages([])).toBeUndefined();
  });

  it('keeps identical lines that are really separate entries on one page', () => {
    const page = { ...fresh(), lines: [row('', 'K1'), row('', 'K1')] };
    expect(joinPages([page])?.lines).toHaveLength(2);
    expect(
      joinPages([page, { ...fresh(), lines: [row('', 'K9')] }])?.lines,
    ).toHaveLength(3);
  });
});

it('removes only one matching boundary, not later entries, other colours or packs', () => {
  const a = row('1', 'K1'),
    b = { ...row('2', 'K2'), colour: 'Gold', pack: '2' };
  const other = { ...b, colour: 'Black' },
    box = { ...b, pack: '4' };
  const bill = joinPages([
    { ...fresh(), lines: [a, b] },
    { ...fresh(), lines: [b, b, other, box, a] },
  ]);
  expect(bill?.lines).toEqual([a, b, b, other, box, a]);
  expect(
    joinPages([
      { ...fresh(), lines: [b] },
      { ...fresh(), lines: [other] },
    ])?.lines,
  ).toHaveLength(2);
  expect(
    joinPages([
      { ...fresh(), lines: [b] },
      { ...fresh(), lines: [box] },
    ])?.lines,
  ).toHaveLength(2);
});
it('keeps ambiguous unnumbered repeats and uses the final printed quantity check', () => {
  const a = row('', 'A');
  const bill = joinPages([
    { ...fresh(), lines: [a], printedQuantities: { piece: 2 } },
    { ...fresh(), lines: [a], printedQuantities: { piece: 4 } },
  ]);
  expect(bill?.lines).toHaveLength(2);
  expect(bill?.printedQuantities?.piece).toBe(4);
});

it('does not merge conflicting bill numbers, suppliers or dates, or truncate long bills', () => {
  const d = {
    ...fresh(),
    bill: 'A/01',
    date: '2027-01-01',
    supplier: 'Test supplier',
    lines: [row('1', 'A')],
  };
  for (const change of [
    { bill: 'A/02' },
    { supplier: 'Other supplier' },
    { date: '2027-01-02' },
  ]) {
    expect(() => joinPages([d, { ...d, ...change }])).toThrow(
      'DIFFERENT_BILLS',
    );
  }
  expect(() =>
    joinPages([
      d,
      { ...d, lines: Array.from({ length: 250 }, () => row('', 'B')) },
    ]),
  ).toThrow('TOO_MANY_ROWS');
});
it('keeps real rows around an exact multi-line overlap even with Hindi serials', () => {
  const a = row('1', 'A'),
    b = row('2', 'B'),
    c = row('3', 'C'),
    d = row('4', 'D');
  expect(
    joinPages([
      { ...fresh(), lines: [a, b, c] },
      { ...fresh(), lines: [{ ...b, sr: '२' }, c, d] },
    ])?.lines,
  ).toEqual([a, b, c, d]);
});
