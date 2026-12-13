import { normalize } from '@mba/labels';
import { parse } from 'csv-parse/sync';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { unzipSync, strFromU8 } from 'fflate';
import { z } from 'zod';

function invalid(): never {
  throw new RangeError('INVALID_FILE');
}
function sheet(data: string) {
  let bytes = 0,
    entries = 0;
  const files = unzipSync(Buffer.from(data, 'base64'), {
    filter(file) {
      if (
        ++entries > 80 ||
        (bytes += file.originalSize) > 4000000 ||
        file.name.endsWith('.bin')
      )
        invalid();
      return /^(xl\/sharedStrings.xml|xl\/worksheets\/sheet\d+.xml)$/.test(
        file.name,
      );
    },
  });
  if (Object.keys(files).filter((n) => n.includes('worksheets')).length !== 1)
    invalid();
  const parser = new XMLParser({
    ignoreAttributes: false,
    parseTagValue: false,
    processEntities: false,
    isArray: (n) => ['c', 'row', 'si'].includes(n),
  });
  function read(key: string): unknown {
    const raw = strFromU8(files['xl/' + key + '.xml'] ?? invalid());
    if (
      /<!DOCTYPE|<!ENTITY|<(?:\w+:)?f[\s/>]/i.test(raw) ||
      XMLValidator.validate(raw) !== true
    )
      invalid();
    return parser.parse(raw);
  }
  const strings = files['xl/sharedStrings.xml']
    ? z
        .object({ sst: z.object({ si: z.array(z.object({ t: z.string() })) }) })
        .parse(read('sharedStrings')).sst.si
    : [];
  const cell = z.object({
    '@_r': z.string(),
    '@_t': z.string().optional(),
    v: z.string().optional(),
    is: z.object({ t: z.string() }).optional(),
  });
  const rows = z
    .object({
      worksheet: z.object({
        sheetData: z.object({
          row: z.array(z.object({ c: z.array(cell).length(3) })).max(501),
        }),
      }),
    })
    .parse(read('worksheets/sheet1')).worksheet.sheetData.row;
  return rows.map((row) =>
    row.c.map((c, i) => {
      if (
        c['@_r'][0] !== 'ABC'[i] ||
        !['s', 'inlineStr', 'str', 'n'].includes(c['@_t'] ?? 'n')
      )
        invalid();
      const value =
        c['@_t'] === 's' ? strings[Number(c.v)]?.t : (c.is?.t ?? c.v);
      return (value ?? invalid())
        .replaceAll('&amp;', '&')
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>');
    }),
  );
}
export function parseCount(data: string, format: 'csv' | 'xlsx') {
  const rows: string[][] =
    format === 'xlsx'
      ? sheet(data)
      : parse(data, {
          bom: true,
          delimiter: data.split('\n')[0]?.includes('\t') ? '\t' : ',',
          skip_empty_lines: true,
          max_record_size: 350,
          trim: true,
        });
  if (
    rows.shift()?.map(normalize).join(',') !== 'sku,rack,pieces' ||
    !rows.length ||
    rows.length > 500
  )
    invalid();
  const seen = new Set<string>();
  return rows.map((row) => {
    const [sku = '', rack = '', count = ''] = row.map((s) => s.trim());
    const key = JSON.stringify([normalize(sku), normalize(rack)]);
    if (
      row.length !== 3 ||
      seen.has(key) ||
      [sku, rack].some(
        (s) => !s || s.length > 100 || /^[=+@-]|[\p{Cc}]/u.test(s),
      ) ||
      !/^\d{1,7}$/.test(count)
    )
      invalid();
    seen.add(key);
    return { sku, rack, pieces: Number(count) };
  });
}
