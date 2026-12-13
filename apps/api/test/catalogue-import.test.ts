import { strToU8, zipSync } from 'fflate';
import { expect, it } from 'vitest';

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
it('imports literal Excel rows and rejects formula cells with cached values', () => {
  const xml =
    '<worksheet><sheetData><row><c r="A1" t="s"><v>0</v></c><c r="B1" t="str"><v>rack</v></c><c r="C1" t="str"><v>pieces</v></c></row><row><c r="A2" t="inlineStr"><is><t>0001</t></is></c><c r="B2" t="str"><v>Main</v></c><c r="C2"><v>9</v></c></row></sheetData></worksheet>';
  const book = (s: string) =>
    Buffer.from(
      zipSync({
        'xl/worksheets/sheet1.xml': strToU8(s),
        'xl/sharedStrings.xml': strToU8('<sst><si><t>sku</t></si></sst>'),
      }),
    ).toString('base64');
  expect(parseCount(book(xml), 'xlsx')).toEqual([
    { sku: '0001', rack: 'Main', pieces: 9 },
  ]);
  expect(() =>
    parseCount(book(xml.replace('<v>9', '<f>3*3</f><v>9')), 'xlsx'),
  ).toThrow();
});
