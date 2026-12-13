import { expect, it } from 'vitest';

import { trace } from '../src/catalogue-purchases';

it('tracks the original lot through reservations, releases, SKU changes and unlinked returns', () => {
  const row = {
    variant: 'A',
    rack: 'front',
    bill: 'sale',
    operation: 'move',
    receipt: null,
    line: null,
  };
  const stock = trace([
    { ...row, seq: 1, kind: 'purchase', delta: 10, line: 'first' },
    { ...row, seq: 2, kind: 'reserve', delta: -4 },
    { ...row, seq: 3, kind: 'sale', delta: -2 },
    { ...row, seq: 4, kind: 'purchase', delta: 6, line: 'later' },
    { ...row, seq: 5, kind: 'release', delta: 1 },
    { ...row, seq: 6, kind: 'move', delta: -6 },
    { ...row, seq: 7, kind: 'move', delta: 6, variant: 'B', rack: 'store' },
    { ...row, seq: 8, kind: 'return', delta: 2 },
    {
      ...row,
      seq: 9,
      kind: 'supplier_return',
      delta: -1,
      receipt: 'first',
      variant: 'B',
      rack: 'store',
    },
  ]);
  const total = (variant: string, line: string | null) =>
    stock
      .filter((b) => b.variant === variant)
      .flatMap((b) => b.lots)
      .filter((l) => l.line === line)
      .reduce((n, l) => n + l.quantity, 0);
  expect(total('B', 'first')).toBe(4);
  expect(total('A', 'first')).toBe(0);
  expect(total('A', 'later')).toBe(5);
  expect(total('B', 'later')).toBe(1);
  expect(total('A', null)).toBe(2);
  expect(() =>
    trace([{ ...row, seq: 1, kind: 'release', delta: 3 }]),
  ).toThrow();
});
