import { strToU8, zipSync } from 'fflate';

// Exercise sparse cells, shared strings, rich inline text and the workbook's
// relationship (the data sheet is deliberately not sheet1.xml).
export function workbook(table: (string | number | null)[][], fault = '') {
  const strings: string[] = [];
  const rows = table
    .map(
      (row, i) =>
        `<row r="${i + 1}" ${i === 1 && fault === 'hidden' ? 'hidden="1"' : ''}>${row
          .map((cell, j) => {
            if (cell === null) return '';
            const r = String.fromCharCode(65 + j) + (i + 1);
            if (typeof cell === 'number')
              return `<c r="${r}">${fault === 'formula' ? '<f>1+1</f>' : ''}<v>${cell}</v></c>`;
            if (i === 0)
              return `<c r="${r}" t="s"><v>${strings.push(cell) - 1}</v></c>`;
            return `<c r="${r}" t="inlineStr"><is><r><t>${cell}</t></r></is></c>`;
          })
          .join('')}</row>`,
    )
    .join('');
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel =
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const files = {
    'xl/workbook.xml': strToU8(
      `<workbook xmlns="${ns}" xmlns:r="${rel}"><sheets><sheet name="Items" sheetId="2" r:id="rId4"/>${fault === 'multiple' ? '<sheet name="Another" sheetId="3" r:id="rId5"/>' : ''}</sheets></workbook>`,
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId4" Type="${rel}/worksheet" Target="worksheets/sheet2.xml"/></Relationships>`,
    ),
    'xl/sharedStrings.xml': strToU8(
      `<sst xmlns="${ns}">${strings.map((s) => '<si><t>' + s + '</t></si>').join('')}</sst>`,
    ),
    'xl/worksheets/sheet2.xml': strToU8(
      `<worksheet xmlns="${ns}"><sheetData>${rows}</sheetData></worksheet>`,
    ),
  };
  return {
    name: 'items.xlsx',
    mimeType:
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(zipSync(files)),
  };
}
