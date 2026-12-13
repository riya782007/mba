import { expect, it } from 'vitest';

import { escpos } from '../src/escpos';
it.each([
  ['manual', 0],
  ['partial', 1],
  ['full', 1],
] as const)('cuts once for %s', (cut, count) => {
  const data = escpos([{ t: 'BAG 1 OF 2' }], { cut });
  expect(
    [...data].filter((b, i) => b === 29 && data[i + 1] === 86),
  ).toHaveLength(count);
});
it.each(['नमूना', '\x1b@', '\nPRINT 300'])('refuses unsafe plain text %s', (t) =>
  expect(() => escpos([{ t }])).toThrow(),
);
