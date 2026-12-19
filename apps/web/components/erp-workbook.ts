import { ErpError, IMPORT_MAX_ROWS, parseDelimited } from '@mba/erp-core';

const invalid = (code = 'WORKBOOK_INVALID'): never => {
  throw new ErpError(code);
};
const elements = (node: Document | Element, name: string) =>
  Array.from(node.getElementsByTagNameNS('*', name));
const textOf = (node: Element) =>
  elements(node, 't')
    .map((t) => t.textContent ?? '')
    .join('');

export async function importTable(file: File): Promise<string[][]> {
  if (file.size > 2 * 1024 * 1024) invalid('WORKBOOK_SIZE');
  if (/\.(csv|tsv|txt)$/i.test(file.name))
    return parseDelimited(await file.text());
  if (!/\.xlsx$/i.test(file.name)) invalid();
  try {
    return await worksheet(new Uint8Array(await file.arrayBuffer()));
  } catch (e) {
    if (e instanceof ErpError) throw e;
    return invalid();
  }
}

// ECMA-376 SpreadsheetML. Read data parts only. No formulas, linked content,
// file system extraction or fallback to the first worksheet in ZIP order.
async function worksheet(bytes: Uint8Array) {
  const { unzipSync } = await import('fflate');
  let budget = 8 * 1024 * 1024;
  const names = new Set<string>();
  const parts = unzipSync(bytes, {
    filter(entry) {
      const { name, originalSize } = entry;
      if (
        names.has(name) ||
        names.size >= 256 ||
        name.includes('..') ||
        name.includes('\\') ||
        /vbaProject\.bin$/i.test(name)
      )
        invalid();
      names.add(name);
      if (
        !/^xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|styles\.xml|sharedStrings\.xml|worksheets\/[\w-]+\.xml)$/.test(
          name,
        )
      )
        return false;
      budget -= originalSize;
      if (budget < 0) invalid('WORKBOOK_SIZE');
      return true;
    },
  });
  const read = (path: string, root: string) => {
    const data = parts[path];
    if (!data) return invalid();
    const xml = new TextDecoder('utf-8', { fatal: true }).decode(data);
    if (/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(xml)) invalid();
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (
      doc.documentElement.localName !== root ||
      elements(doc, 'parsererror').length
    )
      invalid();
    return doc;
  };
  const sheets = elements(read('xl/workbook.xml', 'workbook'), 'sheet');
  const sheet = sheets[0];
  if (
    !sheet ||
    sheets.length !== 1 ||
    (sheet.getAttribute('state') ?? 'visible') !== 'visible'
  )
    return invalid('WORKBOOK_SHEETS');
  const id = sheet.getAttributeNS(
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
    'id',
  );
  const links = elements(
    read('xl/_rels/workbook.xml.rels', 'Relationships'),
    'Relationship',
  ).filter((el) => id && el.getAttribute('Id') === id);
  const link = links[0];
  if (
    links.length !== 1 ||
    !link ||
    link.getAttribute('TargetMode') === 'External' ||
    !link.getAttribute('Type')?.endsWith('/worksheet')
  )
    return invalid();
  const target = link.getAttribute('Target') ?? '';
  const path = target.startsWith('/') ? target.slice(1) : 'xl/' + target;
  if (!/^xl\/worksheets\/[\w-]+\.xml$/.test(path)) invalid();
  const doc = read(path, 'worksheet');
  if (elements(doc, 'f').length) invalid('WORKBOOK_FORMULA');
  if (elements(doc, 'mergeCell').length) invalid('WORKBOOK_LAYOUT');
  const hidden = (el: Element) =>
    ['1', 'true'].includes(el.getAttribute('hidden') ?? '');
  if (elements(doc, 'col').some(hidden)) invalid('WORKBOOK_LAYOUT');
  const strings = parts['xl/sharedStrings.xml']
    ? elements(read('xl/sharedStrings.xml', 'sst'), 'si').map(textOf)
    : [];
  const styles = parts['xl/styles.xml']
    ? elements(read('xl/styles.xml', 'styleSheet'), 'cellXfs')[0]
    : undefined;
  const formats = styles
    ? elements(styles, 'xf').map((x) => x.getAttribute('numFmtId') ?? '0')
    : ['0'];
  const value = (cell: Element) => {
    const type = cell.getAttribute('t') ?? 'n';
    if (type === 'inlineStr') return textOf(cell);
    const raw = elements(cell, 'v')[0]?.textContent ?? '';
    if (type === 's') {
      if (!/^\d+$/.test(raw)) return invalid();
      return strings[Number(raw)] ?? invalid();
    }
    if (type === 'str' || !raw) return raw;
    if (
      type !== 'n' ||
      !/^[-+]?\d+(?:\.\d+)?$/.test(raw) ||
      raw.replace(/\D/g, '').length > 15
    )
      return invalid('WORKBOOK_NUMBER');
    const format = formats[Number(cell.getAttribute('s') ?? 0)];
    if (!format || !['0', '1', '2', '3', '4', '49'].includes(format))
      return invalid('WORKBOOK_NUMBER');
    return raw;
  };
  const result: string[][] = [];
  let chars = 0;
  for (const row of elements(doc, 'row')) {
    if (hidden(row)) invalid('WORKBOOK_LAYOUT');
    const cells: string[] = [];
    for (const cell of elements(row, 'c')) {
      const ref = /^([A-Z]{1,2})([1-9]\d*)$/.exec(cell.getAttribute('r') ?? '');
      if (!ref?.[1] || ref[2] !== row.getAttribute('r')) return invalid();
      const col = Array.from(ref[1]).reduce(
        (n, c) => n * 26 + c.charCodeAt(0) - 64,
        0,
      );
      if (col > 64 || col <= cells.length) invalid('WORKBOOK_LAYOUT');
      while (cells.length < col - 1) cells.push('');
      const v = value(cell);
      chars += v.length;
      if (v.length > 2048 || chars > 2 * 1024 * 1024) invalid('WORKBOOK_SIZE');
      cells.push(v);
    }
    if (cells.some((c) => c.trim())) {
      if (result.length > IMPORT_MAX_ROWS) invalid('TOO_MANY_ROWS');
      if (Number(row.getAttribute('r')) !== result.length + 1)
        invalid('WORKBOOK_LAYOUT');
      result.push(cells);
    }
  }
  if (!result.length) invalid('EMPTY_FILE');
  return result;
}
