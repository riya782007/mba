export type MigrationPreset = 'vyapar' | 'busy' | 'tally' | 'standard';

export type MigrationField =
  'sku' | 'name' | 'category' | 'colour' | 'rate' | 'pieces' | 'rack';

export type ColumnMapping = Record<MigrationField, number>;

export function parseCsvRows(raw: string): string[][] {
  const input = raw.replace(/^\uFEFF/, '');
  if (!input.trim()) return [];
  const firstLine = input.split(/\r?\n/, 1)[0] ?? '';
  const delimiter = firstLine.includes('\t') ? '\t' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i] ?? '';
    if (quoted) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && !cell.length) {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && input[i + 1] === '\n') i += 1;
      row.push(cell.trim());
      if (row.some((v) => v !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((v) => v !== '')) rows.push(row);
  return rows;
}

const cleanHeader = (h: string) =>
  h
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

export function detectMigrationPreset(headers: string[]): {
  preset: MigrationPreset;
  mapping: ColumnMapping;
} {
  const norm = headers.map(cleanHeader);
  const findCol = (candidates: string[], exclude: number[] = []) => {
    for (const cand of candidates) {
      const idx = norm.findIndex(
        (h, i) => !exclude.includes(i) && (h === cand || h.includes(cand)),
      );
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const sku = findCol([
    'sku',
    'item code',
    'design code',
    'design no',
    'article',
    'barcode',
    'alias',
    'code',
  ]);
  const name = findCol(
    [
      'item name',
      'design name',
      'product name',
      'particulars',
      'product',
      'design',
      'item',
      'name',
    ],
    sku >= 0 ? [sku] : [],
  );
  const category = findCol([
    'category',
    'item category',
    'item group',
    'group',
    'under',
  ]);
  const colour = findCol(['colour', 'color', 'finish', 'polish', 'shade']);
  const rate = findCol([
    'sale price',
    'selling price',
    'sales price',
    'retail price',
    'retail',
    'rate',
    'mrp',
    'price',
  ]);
  const pieces = findCol([
    'opening stock qty',
    'opening stock',
    'op stock',
    'stock qty',
    'closing stock',
    'closing quantity',
    'physical',
    'pieces',
    'qty',
    'quantity',
    'stock',
  ]);
  const rack = findCol([
    'rack code',
    'rack',
    'godown',
    'shelf',
    'location',
    'bin',
  ]);

  let preset: MigrationPreset = 'standard';
  if (
    norm.some(
      (h) =>
        h.includes('item code') ||
        h.includes('opening stock qty') ||
        h === 'sale price',
    )
  ) {
    preset = 'vyapar';
  } else if (
    norm.some(
      (h) =>
        h.includes('op stock') ||
        h.includes('item group') ||
        h.includes('alias'),
    )
  ) {
    preset = 'busy';
  } else if (
    norm.some(
      (h) =>
        h === 'particulars' || h.includes('closing quantity') || h === 'under',
    )
  ) {
    preset = 'tally';
  }

  return {
    preset,
    mapping: { sku, name, category, colour, rate, pieces, rack },
  };
}

const unsafeFormula = (s: string) => /^[=+@-]|[\p{Cc}]/u.test(s);

function csvCell(s: string) {
  return '"' + s.replaceAll('"', '""') + '"';
}

export function buildNormalizedCountCsv(
  rows: string[][],
  mapping: ColumnMapping,
  defaultRack: string,
) {
  const outRows: Array<{
    line: number;
    sku: string;
    rack: string;
    pieces: number;
  }> = [];
  const errors: Array<{ line: number; reason: string }> = [];
  const seen = new Set<string>();
  const rackFallback = defaultRack.trim();

  for (
    let i = 1;
    i < rows.length && outRows.length + errors.length < 500;
    i++
  ) {
    const row = rows[i] ?? [];
    const sku = (mapping.sku >= 0 ? row[mapping.sku] : '')?.trim() ?? '';
    const rack =
      (mapping.rack >= 0 ? row[mapping.rack] : '')?.trim() || rackFallback;
    const rawQty =
      (mapping.pieces >= 0 ? row[mapping.pieces] : '')?.trim() ?? '';

    if (!sku) {
      errors.push({ line: i + 1, reason: 'Missing SKU / item code' });
      continue;
    }
    if (unsafeFormula(sku) || unsafeFormula(rack)) {
      errors.push({
        line: i + 1,
        reason: `Unsafe formula prefix in ${sku}`,
      });
      continue;
    }
    if (!rack) {
      errors.push({ line: i + 1, reason: `Missing rack for ${sku}` });
      continue;
    }
    const cleanQty = rawQty.replace(/,/g, '');
    if (!/^\d{1,7}$/.test(cleanQty)) {
      errors.push({
        line: i + 1,
        reason: `Invalid whole-number stock "${rawQty}" for ${sku}`,
      });
      continue;
    }
    const key = `${sku.toLowerCase()}\u0000${rack.toLowerCase()}`;
    if (seen.has(key)) {
      errors.push({
        line: i + 1,
        reason: `Duplicate ${sku} on rack ${rack}`,
      });
      continue;
    }
    seen.add(key);
    outRows.push({ line: i + 1, sku, rack, pieces: Number(cleanQty) });
  }

  const csv = [
    'sku,rack,pieces',
    ...outRows.map((r) =>
      [csvCell(r.sku), csvCell(r.rack), r.pieces].join(','),
    ),
  ].join('\n');

  return { csv, rows: outRows, errors };
}

export function buildDesignOnboardingBatch(
  rows: string[][],
  mapping: ColumnMapping,
  defaults: {
    supplier: string;
    category: string;
    colour: string;
    rackId: string;
    rackCode: string;
  },
) {
  const items: Array<{
    line: number;
    sku: string;
    article: string;
    name: string;
    supplier: string;
    category: string;
    colour: string;
    ratePaise: number;
    pieces: number;
    rackId: string;
  }> = [];
  const errors: Array<{ line: number; reason: string }> = [];
  const seenSku = new Set<string>();

  for (let i = 1; i < rows.length && items.length < 100; i++) {
    const row = rows[i] ?? [];
    const sku = (mapping.sku >= 0 ? row[mapping.sku] : '')?.trim() ?? '';
    const name = (mapping.name >= 0 ? row[mapping.name] : '')?.trim() || sku;
    const category =
      (mapping.category >= 0 ? row[mapping.category] : '')?.trim() ||
      defaults.category.trim() ||
      'Jewellery';
    const colour =
      (mapping.colour >= 0 ? row[mapping.colour] : '')?.trim() ||
      defaults.colour.trim() ||
      'Gold';
    const rateRaw = (mapping.rate >= 0 ? row[mapping.rate] : '')
      ?.trim()
      .replace(/[₹,\s]/g, '');
    const qtyRaw = (mapping.pieces >= 0 ? row[mapping.pieces] : '')
      ?.trim()
      .replace(/,/g, '');

    if (!sku) {
      errors.push({ line: i + 1, reason: 'Missing SKU' });
      continue;
    }
    if (unsafeFormula(sku) || unsafeFormula(name)) {
      errors.push({
        line: i + 1,
        reason: `Unsafe formula prefix in ${sku}`,
      });
      continue;
    }
    if (seenSku.has(sku.toLowerCase())) {
      errors.push({ line: i + 1, reason: `Duplicate SKU ${sku}` });
      continue;
    }
    const rateNum = Number(rateRaw);
    if (!Number.isFinite(rateNum) || rateNum <= 0) {
      errors.push({
        line: i + 1,
        reason: `Missing/invalid selling rate for ${sku}`,
      });
      continue;
    }
    const pieces = qtyRaw === '' ? 0 : Number(qtyRaw);
    if (!Number.isInteger(pieces) || pieces < 0 || pieces > 9999999) {
      errors.push({
        line: i + 1,
        reason: `Invalid stock quantity "${qtyRaw}" for ${sku}`,
      });
      continue;
    }
    seenSku.add(sku.toLowerCase());
    items.push({
      line: i + 1,
      sku: sku.slice(0, 100),
      article: sku.slice(0, 60),
      name: name.slice(0, 100),
      supplier: defaults.supplier.trim() || 'Opening Import',
      category: category.slice(0, 60),
      colour: colour.slice(0, 60),
      ratePaise: Math.round(rateNum * 100),
      pieces,
      rackId: defaults.rackId,
    });
  }

  return { items, errors };
}
