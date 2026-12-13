import { it, expect } from 'vitest';
import { parseCount } from '../src/catalogue-import';
it('reads quoted and Hindi codes without coercing leading zeroes', () => {
  expect(parseCount('sku,rack,pieces\r\n"001","पहला",0\r\n', 'csv')).toEqual([
    { sku: '001', rack: 'पहला', pieces: 0 },
  ]);
  for (const row of [
    'B,A,-1',
    'B,A,1.1',
    'B,A,',
    'B,A,1,2',
    '=X,A,1',
    '"B,A,1',
    'B,A,1\nb,A,1',
  ])
    expect(() => parseCount('sku,rack,pieces\n' + row, 'csv')).toThrow();
  expect(() => parseCount('bad', 'xlsx')).toThrow();
});
