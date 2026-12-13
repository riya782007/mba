import { expect, it } from 'vitest';

import { balanced, fifo } from '../src';
it('allocates one receipt in order and requires confirmation of excess', () => {
  const due = [
    { id: 'a', due: 10000 },
    { id: 'b', due: 8000 },
  ];
  expect(fifo(due, 15000, false)).toEqual([
    { id: 'a', amount: 10000 },
    { id: 'b', amount: 5000 },
  ]);
  expect(() => fifo(due, 20000, false)).toThrow();
  expect(fifo(due, 20000, true).at(-1)).toEqual({ id: null, amount: 2000 });
  expect(() => fifo(due, 0, true)).toThrow();
});
it('rejects empty or unbalanced postings', () => {
  expect(balanced([101, -51, -50])).toBe(true);
  expect(balanced([])).toBe(false);
  expect(balanced([1, -2])).toBe(false);
});
it('cannot allocate against a negative or fractional balance', () => {
  for (const due of [-1, 1.25]) {
    expect(() => fifo([{ id: 'invoice', due }], 1, false)).toThrow();
  }
});
