import { describe, expect, it } from 'vitest';

import {
  keyFromOneToZero,
  learnCostCode,
  mergeLabelReads,
} from '../src/label-learn';

// Trader's word for 1 2 3 4 5 6 7 8 9 0: BLACKHORSE → key order 0…9 "EBLACKHORS".
const word = 'BLACKHORSE';
const key = keyFromOneToZero(word);
const code = (n: number) =>
  String(n).replace(/\d/g, (d) => key.charAt(Number(d)));

describe('cost code lessons', () => {
  it('turns a 1…0 word into the 0…9 key Newvora prints with', () => {
    expect(key).toBe('EBLACKHORS');
    expect(code(125)).toBe('BLK');
  });

  it('learns letters from a few rupee costs and asks only for the rest', () => {
    const lesson = learnCostCode([
      { letters: code(125), cost: 125 },
      { letters: code(340), cost: 340 },
      { letters: 'b l k', cost: 125 },
    ]);
    expect(lesson.unit).toBe('rupees');
    expect(lesson.conflicts).toEqual([]);
    expect(lesson.letters[1]).toBe('B');
    expect(lesson.letters[0]).toBe('E');
    expect(lesson.missing).toEqual([6, 7, 8, 9]);
    expect(lesson.key).toBeUndefined();
    const all = learnCostCode([
      { letters: code(1234), cost: 1234 },
      { letters: code(5678), cost: 5678 },
      { letters: code(90), cost: 90 },
    ]);
    expect(all.key).toBe(key);
  });

  it('spots paise codes, a filler letter, repeats and contradictions', () => {
    const paise = learnCostCode([
      { letters: code(945), cost: 9.45 },
      { letters: code(12500), cost: 125 },
    ]);
    expect(paise.unit).toBe('paise');
    expect(paise.conflicts).toEqual([]);
    const filler = learnCostCode([
      { letters: code(125) + 'Z', cost: 125 },
      { letters: code(36) + 'Q', cost: 36 },
    ]);
    expect(filler).toMatchObject({ unit: 'rupees', filler: true });
    expect(filler.letters[3]).toBe('A');
    expect(learnCostCode([{ letters: 'BL-', cost: 122 }]).conflicts).toEqual(
      [],
    );
    const clash = learnCostCode([
      { letters: 'BLK', cost: 125 },
      { letters: 'BLA', cost: 125 },
    ]);
    expect(clash.conflicts).toEqual([1]);
    expect(learnCostCode([{ letters: 'AB', cost: 0 }]).missing).toHaveLength(
      10,
    );
  });
});

describe('merging label reads', () => {
  it('keeps one line per value and marks text printed on every label', () => {
    const merged = mergeLabelReads([
      [
        { role: 'shop', text: 'Silver Studio' },
        { role: 'article', text: 'PD-24' },
        { role: 'rate', text: '₹115' },
        { role: 'other', text: 'No exchange' },
      ],
      [
        { role: 'shop', text: 'SILVER  STUDIO' },
        { role: 'article', text: 'ER-7' },
        { role: 'rate', text: '₹90' },
        { role: 'other', text: 'No exchange' },
      ],
    ]);
    expect(merged.map((m) => [m.role, m.fixed])).toEqual([
      ['shop', true],
      ['article', false],
      ['rate', false],
      ['other', true],
    ]);
    expect(merged[1]?.values).toEqual(['PD-24', 'ER-7']);
    expect(mergeLabelReads([[{ role: 'item', text: 'Ring' }]])[0]?.fixed).toBe(
      false,
    );
  });
});
