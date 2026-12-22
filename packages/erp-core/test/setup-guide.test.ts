import { describe, expect, it } from 'vitest';

import { setupGuide } from '../src';

const none = {
  gstUnits: 0,
  stores: 0,
  billSeries: 0,
  items: 0,
  stockLots: 0,
  labelPrinters: 0,
  bills: 0,
  closedDays: 0,
};

describe('first-day setup guide', () => {
  it('starts with the company and ends with a closed day', () => {
    const g = setupGuide(none);
    expect(g.steps.map((s) => s.key)).toEqual([
      'company',
      'store',
      'numbers',
      'items',
      'stock',
      'labels',
      'bill',
      'day',
    ]);
    expect(g).toMatchObject({ done: 0, total: 8, next: 'company' });
  });

  it('points at the first step still open, even if later ones are done', () => {
    const g = setupGuide({
      ...none,
      gstUnits: 1,
      stores: 2,
      items: 40,
      bills: 3,
    });
    expect(g.done).toBe(4);
    expect(g.next).toBe('numbers');
    expect(g.steps.find((s) => s.key === 'labels')).toMatchObject({
      done: false,
      tab: 'labels',
    });
  });

  it('has nothing next once every step is done', () => {
    const all = Object.fromEntries(
      Object.keys(none).map((k) => [k, 1]),
    ) as typeof none;
    expect(setupGuide(all)).toMatchObject({ done: 8, next: null });
  });
});
