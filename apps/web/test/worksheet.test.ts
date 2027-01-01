import { describe, expect, it } from 'vitest';

import {
  checkRow,
  empty,
  sampleDemoBill,
  summary,
} from '../components/labels/model';
import {
  applyOwnCodes,
  billCosts,
  costRows,
  goods,
  missingSerials,
  oddRates,
  ownPrefixes,
  packetPlan,
  parseColours,
  pastedRows,
  positions,
  proposal,
  quickPurchaseLine,
  splitColours,
  splitLine,
  suggestItemCode,
  suggestSupplierCode,
  supplierNumbers,
} from '../components/labels/worksheet';
const coded = {
  ...empty,
  sr: '2',
  article: '1069',
  unit: 'piece',
  quantity: '30',
  cost: '9.45',
  amount: '283.50',
};

it('previews a code-only supplier bill without turning the purchase rate into a selling price', () => {
  const original = { ...coded, name: 'Earlier', rate: '35.00', stickers: '0' };
  const lines = [coded, original];
  expect(goods(coded)).toBe(28350);
  expect(checkRow(coded, null).bad).toEqual(new Set(['name', 'rate']));
  expect(proposal(lines, [], '', '', '', true).next[0]?.rate).toBe('');
  const apply = proposal(lines, [], '', '', '५०', true);
  expect(apply).toMatchObject({ names: 1, prices: 1 });
  expect(apply.next[0]).toEqual({ ...coded, name: '1069', rate: '14.20' });
  expect(apply.next[1]).toBe(original);
  expect(coded.name).toBe('');
  expect(
    proposal(lines, [], '', 'Stud', '50', false, new Set([1])).next,
  ).toEqual(lines);
  for (const pct of ['-1', '1001', '5e3', '23.5'])
    expect(proposal(lines, [], '', 'Stud', pct, false).invalid).toBe(true);
});
it('keeps codes distinct and never borrows a name from another supplier or ambiguous stock', () => {
  const a = {
    sku: 'A',
    supplier: 'Example',
    name: 'Hoops',
    article: '1069',
    pack: 1,
    rack: 'R1',
    pieces: 8,
  };
  const b = { ...a, sku: 'B', name: 'Charm' };
  expect(proposal([coded], [a], 'example', '', '', true).next[0]?.name).toBe(
    'Hoops',
  );
  expect(proposal([coded], [a], 'other', '', '', true).next[0]?.name).toBe(
    '1069',
  );
  expect(proposal([coded], [a, b], 'example', '', '', true).next[0]?.name).toBe(
    '',
  );
});
it('never fills a price on a mismatched amount or an unknown conversion', () => {
  for (const l of [
    { ...coded, amount: '283.00' },
    { ...coded, unit: 'box' },
    { ...coded, unit: '' },
    { ...coded, cost: '?' },
  ]) {
    expect(proposal([l], [], '', 'Stud', '50', false).next[0]?.rate).toBe('');
  }
  const row = { ...coded, unit: 'box', pack: '3' };
  expect(proposal([row], [], '', 'Stud', '50', false).next[0]?.rate).toBe(
    '4.80',
  );
});
it('appends Excel data in rupees, including Hindi numerals and an optional printed check', () => {
  const result = pastedRows(
    'Stud\t0012\t३०\t९.४५\t283.50\r\n\t1069\t1\t2.50\t3\n',
    'piece',
    2,
  );
  expect(result?.[0]?.article).toBe('0012');
  expect(goods(result?.[0] ?? empty)).toBe(28350);
  expect(checkRow(result?.[1] ?? empty, null).bad.has('amount')).toBe(true);
  for (const text of [
    'A\t2\t3',
    'A\tB\tb\t34',
    '\t\t3\t2',
    'A\tB\t3\t4\nextra',
  ])
    expect(pastedRows(text, 'piece', 2)).toBeUndefined();
  expect(pastedRows('A\tB\t3\t4', 'piece', 0)).toBeUndefined();
});
it('selects only valid visible positions and offers missing paper numbers', () => {
  expect(positions('१–३, 5', 6)).toEqual(new Set([0, 1, 2, 4]));
  for (const v of ['', '0', '3-2', '1–7', 'x'])
    expect(positions(v, 6)).toBeUndefined();
  expect(
    missingSerials(['1', '2', '4', '5'].map((sr) => ({ ...coded, sr }))),
  ).toEqual([3]);
});
it('keeps printed pieces, paise and odd packets intact when one paper row holds several designs', () => {
  const row = {
    ...coded,
    name: 'Stud',
    quantity: '47',
    stickers: '8',
    rate: '14.20',
    pack: '6',
    amount: '444.15',
  };
  const data = { ...sampleDemoBill('A1'), lines: [row], total: '444.15' };
  const next = splitLine([row], 0, 3) ?? [];
  expect(next.map((l) => [l.article, l.quantity, l.stickers])).toEqual([
    ['1069-1', '18', '3'],
    ['1069-2', '18', '3'],
    ['1069-3', '11', '2'],
  ]);
  expect(packetPlan(next[2] ?? empty)).toMatchObject({ full: 1, last: 5 });
  const review = summary({ ...data, lines: next }, null);
  expect(review).toMatchObject({
    goods: 44415,
    payable: 44415,
    stickers: 8,
    mismatch: false,
  });
  expect(review?.lines.reduce((v, l) => v + l.pieces, 0)).toBe(47);
  for (const bad of [
    { ...row, stickers: '12' },
    { ...row, amount: '445' },
  ])
    expect(splitLine([bad], 0, 3)).toBeUndefined();
  expect(splitLine([row], 0, 9)).toBeUndefined();
  expect(
    splitLine(
      [{ ...row, quantity: '360', pack: '12', amount: '3402', stickers: '' }],
      0,
      30,
    ),
  ).toHaveLength(30);
});

it('parses paper shorthand as per-piece cost and previews carried names, including Hindi digits', () => {
  const first = quickPurchaseLine('TIKA 019430 4 X 12 53');
  expect(first).toMatchObject({
    line: {
      article: '019430',
      name: 'TIKA',
      quantity: '48',
      pack: '12',
      cost: '53',
    },
    total: 254400,
    stickers: 4,
  });
  expect(quickPurchaseLine('०१९४३१ १२ ५१', first?.line)).toMatchObject({
    line: { name: 'TIKA', article: '०१९४३१', quantity: '12' },
    carried: true,
    total: 61200,
  });
  expect(quickPurchaseLine('NATH-470 12 ₹47')?.line).toMatchObject({
    article: '470',
    name: 'NATH',
  });
  expect(quickPurchaseLine('स्टड १०६९ ३० ₹9.45')?.total).toBe(28350);
  for (const value of [
    'TIKA 0x12 123',
    'TIKA 123',
    'TIKA 4x0 1',
    'TIKA 2 1.111',
  ])
    expect(quickPurchaseLine(value)).toBeUndefined();
});

describe('bill costing on worksheet rows', () => {
  const row = (cost: string, quantity: string, amount = '', rate = '') => ({
    ...empty,
    article: 'A1',
    quantity,
    cost,
    amount,
    rate,
  });

  it('costs from the printed rate, keeps it, and never compounds', () => {
    const lines = [row('9.45', '30', '283.50'), row('10', '2')];
    const once = costRows(lines, { mult: 5, less: 10 });
    expect(once.changed).toBe(2);
    expect(once.next[0]).toMatchObject({
      cost: '42.53',
      amount: '1275.75',
      printed: '9.45',
      printedAmount: '283.50',
    });
    // Pressing again with the same terms changes nothing.
    expect(costRows(once.next, { mult: 5, less: 10 }).changed).toBe(0);
    // New terms recalculate from the bill, not from the costed figure.
    expect(costRows(once.next, { mult: 2, less: 0 }).next[1]?.cost).toBe(
      '20.00',
    );
  });

  it('only touches selected rows and counts rows that already had a price', () => {
    const lines = [row('10', '1', '', '14'), row('10', '1')];
    const r = costRows(lines, { mult: 2, less: 0 }, new Set([0]));
    expect(r.next[0]?.cost).toBe('20.00');
    expect(r.next[1]).toBe(lines[1]);
    expect(r.priced).toBe(1);
  });

  it("puts the bill's figures back exactly", () => {
    const lines = [row('9.45', '30', '283.50')];
    const costed = costRows(lines, { mult: 5, less: 10 }).next;
    const back = billCosts(costed);
    expect(back.changed).toBe(1);
    expect(back.next[0]).toEqual(lines[0]);
  });

  it('flags a selling price over ten times the cost', () => {
    expect(
      oddRates([row('9.45', '1', '', '14.20'), row('1', '1', '', '14')]),
    ).toEqual([2]);
  });
});

it('books costed rows without draft fields and rejects a real mismatch', () => {
  const [line] = costRows(
    [{ ...coded, name: 'Stud', rate: '90.00', photo: 'local-only' }],
    { mult: 2, less: 10 },
  ).next;
  if (!line) throw new Error('missing row');
  const draft = {
    ...sampleDemoBill('A1'),
    lines: [line],
    tax: '0',
    freight: '0',
    total: '510.30',
  };
  const result = summary(draft, null);
  expect(result?.input?.lines[0]).toMatchObject({ cost: 1701, amount: 51030 });
  expect(result?.mismatch).toBe(false);
  expect(JSON.stringify(result?.input)).not.toMatch(/printed|local-only/);
  expect(summary({ ...draft, total: '510.31' }, null)?.mismatch).toBe(true);
  expect(billCosts([line]).next[0]).toMatchObject({
    cost: '9.45',
    amount: '283.50',
  });
});

it('never copies a design photograph to a second product on split', () => {
  const split = splitLine([{ ...coded, photo: 'only-first' }], 0, 2);
  expect(split?.[0]?.photo).toBe('only-first');
  expect(split?.[1]?.photo).toBeUndefined();
});

describe('colour split (Yogendra: 2 green, 4 maroon)', () => {
  it('reads colour counts in English, Hindi and either order', () => {
    expect(parseColours('green 2, maroon 4')).toEqual([
      { colour: 'green', quantity: 2 },
      { colour: 'maroon', quantity: 4 },
    ]);
    expect(parseColours('हरा २ मैरून ४')).toEqual([
      { colour: 'green', quantity: 2 },
      { colour: 'maroon', quantity: 4 },
    ]);
    expect(parseColours('2 green + 4 rani pink')).toEqual([
      { colour: 'green', quantity: 2 },
      { colour: 'rani pink', quantity: 4 },
    ]);
    expect(parseColours('green-2; green 1')).toEqual([
      { colour: 'green', quantity: 3 },
    ]);
    expect(parseColours('green')).toBeUndefined();
    expect(parseColours('2 3')).toBeUndefined();
  });

  it('splits one bill row into colour rows that still add up', () => {
    const row = {
      ...empty,
      sr: '4',
      article: 'BS-1000',
      name: 'Kundan set',
      quantity: '6',
      unit: 'piece',
      pack: '1',
      cost: '250',
      amount: '1500',
      rate: '599',
    };
    const out = splitColours([row], 0, [
      { colour: 'green', quantity: 2 },
      { colour: 'maroon', quantity: 4 },
    ]);
    expect(Array.isArray(out)).toBe(true);
    const rows = out as (typeof row)[];
    expect(
      rows.map((r) => [r.colour, r.quantity, r.amount, r.article]),
    ).toEqual([
      ['green', '2', '500.00', 'BS-1000'],
      ['maroon', '4', '1000.00', 'BS-1000'],
    ]);
    expect(
      splitColours([row], 0, [
        { colour: 'green', quantity: 2 },
        { colour: 'maroon', quantity: 3 },
      ]),
    ).toEqual({ billed: 6, counted: 5 });
  });
});

describe('own codes (Yogendra: BS + KN + 001)', () => {
  it('suggests codes from names, skipping filler words', () => {
    expect(suggestSupplierCode('Best Art Jewellery')).toBe('BA');
    expect(suggestSupplierCode('Sharma Imitation Jewellers Pvt Ltd')).toBe(
      'SH',
    );
    expect(suggestItemCode('Kundan Necklace')).toBe('KN');
    expect(suggestItemCode('Ethnic Earrings')).toBe('EE');
    expect(suggestItemCode('Tikka')).toBe('TI');
    expect(suggestItemCode('टीका')).toBe('');
  });

  it('numbers new codes, reuses old ones and shares one code across colours', () => {
    const row = (article: string, name: string, colour = '') => ({
      ...empty,
      article,
      name,
      colour,
      quantity: '2',
      cost: '100',
      unit: 'piece',
    });
    const lines = [
      row('1000', 'Kundan Necklace', 'green'),
      row('1000', 'Kundan Necklace', 'maroon'),
      row('2000', 'Kundan Necklace'),
      row('77', 'Ethnic Earrings'),
      row('5', 'टीका'),
    ];
    const items = { 'kundan necklace': 'KN', 'ethnic earrings': 'EE' };
    expect(ownPrefixes(lines, 'BS', items)).toEqual(['BSKN', 'BSEE']);
    const r = applyOwnCodes(lines, {
      supplier: 'BS',
      items,
      known: { '77': 'BSEE004' },
      next: { BSKN: 12, BSEE: 5 },
    });
    expect(r.lines.map((l) => [l.article, l.supplierArticle])).toEqual([
      ['BSKN012', '1000'],
      ['BSKN012', '1000'],
      ['BSKN013', '2000'],
      ['BSEE004', '77'],
      ['5', undefined],
    ]);
    expect(r.missing).toEqual(['टीका']);
    // Applying again changes nothing; putting numbers back restores the bill.
    expect(
      applyOwnCodes(r.lines, {
        supplier: 'BS',
        items,
        known: { '1000': 'BSKN012', '2000': 'BSKN013', '77': 'BSEE004' },
        next: { BSKN: 14, BSEE: 5 },
      }).changed,
    ).toBe(0);
    expect(supplierNumbers(r.lines).map((l) => l.article)).toEqual([
      '1000',
      '1000',
      '2000',
      '77',
      '5',
    ]);
  });
});
