import { expect, it } from 'vitest';

import { rackCode, savedRackCode } from '../src/rackLabel';
it.each([
  ['2', '7', '', 'F2-R07'],
  ['1', '3', '2', 'F1-R03-B02'],
  ['G', '1', '', 'G-R01'],
  ['GD', '003', '04', 'GD-R03-B04'],
  ['1', 'R1', '', 'F1-R01'],
  ['F1', 'R3', 'B7', 'F1-R03-B07'],
  ['1', 'TEST-R01', '101', 'F1-TEST-R01-B101'],
  ['1', 'A-12', '7', 'F1-A-12-B07'],
  ['g', ' r 2 ', '', 'G-R02'],
  ['M', '4', '', 'M-R04'],
])('normalizes floor %s and rack %s', (f, r, b, code) =>
  expect(rackCode(f, r, b)).toBe(code),
);
it('rejects missing floor or number', () => {
  expect(() => rackCode('', '1', '')).toThrow();
  expect(() => rackCode('1', ' ', '')).toThrow();
  expect(() => rackCode('G/1/2', '1', '')).toThrow('INVALID_RACK');
  expect(() => rackCode('1', '-A', '')).toThrow('INVALID_RACK');
  expect(() => rackCode('1', 'A|1', '')).toThrow('INVALID_RACK');
});

it('keeps box numbers without changing the existing rack identifier', () => {
  expect(savedRackCode(' ', ' R005 ', '7')).toBe('R005-B07');
  expect(savedRackCode('', 'F2-R8', 'Box 3')).toBe('F2-R8-BOX3');
  expect(savedRackCode('', 'A1', '')).toBe('A1');
  expect(savedRackCode('G', 'TEST-R01', 'B02')).toBe('G-TEST-R01-B02');
  for (const invalid of ['A|1', 'A~2', '  ', 'A\n2'])
    expect(() => savedRackCode('', invalid, '')).toThrow();
  expect(() => savedRackCode('', 'A', 'B|1')).toThrow();
});
