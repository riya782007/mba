import { expect, it } from 'vitest';

import { rackCode } from '../src/rackLabel';
it.each([
  ['2', '7', '', 'F2-R07'],
  ['1', '3', '2', 'F1-R03-B02'],
  ['G', '1', '', 'G-R01'],
  ['GD', '003', '04', 'GD-R03-B04'],
])('normalizes floor %s and rack %s', (f, r, b, code) =>
  expect(rackCode(f, r, b)).toBe(code),
);
it('rejects missing floor or number', () => {
  expect(() => rackCode('', '1', '')).toThrow();
  expect(() => rackCode('1', ' ', '')).toThrow();
});
