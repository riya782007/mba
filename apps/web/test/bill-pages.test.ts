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
