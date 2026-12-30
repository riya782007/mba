/* Teach Newvora a shop's stickers (owner, 30 Dec: "these people have small items in stacks in boxes and must
   already use some kind of labels, so for billing through scan we have to decode their label system").
   Rungnna's counter learned Karan's old software stickers by hand; here the shop scans three or four of its
   own stickers and this works out the format: the separator, a fixed start, and which piece is the item code,
   the article, the rate and the pieces. The owner checks the guess column by column before it is saved. */

import type { Field, Pattern } from './index';
import { undoDeadKeys } from './index';

const SEPS = ['|', '~', '^', ';', ',', '\t', '*', '#', '\\s'];
// Only when nothing else splits the stickers: these also appear inside article numbers (K5209/59SH).
const WEAK = ['/', '-'];

export type Column = {
  /** What the owner should see in this column, from each sample. */
  values: string[];
  /** The best guess at what the column holds; '' = not needed for billing. */
  guess: Field | '';
};

export type Learned =
  | {
      kind: 'pattern';
      sep: string;
      prefix: string;
      columns: Column[];
      rateDiv: number;
    }
  /** Each sticker is one plain code (an item number, EAN or the old software's code). */
  | { kind: 'code'; ean: boolean }
  /** The samples do not share one shape; the owner should scan one kind of sticker at a time. */
  | { kind: 'mixed' };

const split = (s: string, sep: string) =>
  (sep === '\\s' ? s.split(/\s+/) : s.split(sep)).map((t) => t.trim());
const isInt = (v: string) => /^\d{1,9}$/.test(v);
const isMoney = (v: string) =>
  /^\d{1,7}(?:\.\d{1,2})?$/.test(v.replace(/[,₹]/g, ''));

export function learnFormat(rawSamples: string[]): Learned {
  const samples = rawSamples
    .map((s) =>
      undoDeadKeys(s.replace(/\r/g, ''))
        .replace(/[\p{Cc}]/gu, '')
        .trim(),
    )
    .filter(Boolean)
    .slice(0, 10);
  if (!samples.length) return { kind: 'mixed' };

  // The separator: the one that splits every sample into the same number of pieces, the most pieces winning.
  let sep = '',
    count = 1;
  for (const list of [SEPS, WEAK]) {
    for (const s of list) {
      const n = split(samples[0] ?? '', s).length;
      if (n < 2 || n <= count) continue;
      if (samples.every((x) => split(x, s).length === n)) {
        sep = s;
        count = n;
      }
    }
    if (sep) break;
  }
  if (!sep) {
    if (
      samples.some(
        (s) =>
          /\s/.test(s) ||
          s.length > 40 ||
          SEPS.some((x) => x !== '\\s' && s.includes(x)),
      )
    )
      return { kind: 'mixed' };
    return {
      kind: 'code',
      ean: samples.every((s) => /^\d{8}$|^\d{12,13}$/.test(s)),
    };
  }

  let rows = samples.map((s) => split(s, sep));
  // A fixed word in front ("BUSY|…") is kept as the pattern's prefix so other stickers are not misread.
  let prefix = '';
  const first = rows.map((r) => r[0] ?? '');
  if (
    samples.length > 1 &&
    first.every((f) => f === first[0]) &&
    /^[A-Za-z][A-Za-z0-9]{0,7}$/.test(first[0] ?? '')
  ) {
    prefix = first[0] + (sep === '\\s' ? ' ' : sep);
    rows = rows.map((r) => r.slice(1));
  }
  const width = rows[0]?.length ?? 0;
  const columns: Column[] = Array.from({ length: width }, (_, i) => ({
    values: rows.map((r) => r[i] ?? ''),
    guess: '' as Field | '',
  }));

  const varies = (c: Column) =>
    samples.length === 1 || new Set(c.values).size > 1;
  const taken = new Set<Field>();
  const give = (c: Column, f: Field) => {
    if (taken.has(f) || c.guess) return;
    c.guess = f;
    taken.add(f);
  };

  // The code that tells items apart: letters and digits together (K5209/59SH), else a long number (5186).
  for (const c of columns)
    if (c.values.every((v) => /[A-Za-z]/.test(v) && /\d/.test(v)) && varies(c))
      give(c, 'style');
  for (const c of columns)
    if (c.values.every((v) => /^\d{4,14}$/.test(v)) && varies(c))
      give(c, taken.has('style') ? 'icode' : 'code');
  // Pieces: small whole numbers (1, 2, 12…). Rate: money-like numbers, mostly bigger than the pieces.
  for (const c of columns)
    if (
      c.values.every((v) => isInt(v) && Number(v) >= 1 && Number(v) <= 999) &&
      c.values.some((v) => Number(v) <= 50) &&
      c.values.every((v) => Number(v) <= 100)
    )
      give(c, 'qty');
  for (const c of columns)
    if (c.values.every((v) => isMoney(v) && Number(v.replace(/[,₹]/g, '')) > 0))
      give(c, 'rate');
  // A word that changes (CHAIN, RING): the item name.
  for (const c of columns)
    if (
      c.values.every((v) => /^[A-Za-z][A-Za-z .&'-]{1,40}$/.test(v)) &&
      varies(c)
    )
      give(c, 'item');

  return { kind: 'pattern', sep, prefix, columns, rateDiv: 1 };
}

/** The saved form of a learned (and owner-checked) format. */
export function toPattern(
  l: Extract<Learned, { kind: 'pattern' }>,
  name: string,
  map: (Field | '')[] = l.columns.map((c) => c.guess),
): Pattern {
  return {
    id: 'learned-' + Date.now().toString(36),
    name: name.trim().slice(0, 40) || 'Shop stickers',
    sep: l.sep,
    count: l.columns.length,
    prefix: l.prefix,
    map,
    rateDiv: l.rateDiv,
  };
}
