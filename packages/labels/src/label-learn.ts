/*
 * "Copy my label", learned rather than typed (owner, 1 Jan): from a few of the
 * trader's own labels Newvora works out what it can, so the trader answers
 * only what the labels cannot tell.
 *
 * Cost codes: the trader says what two or three labelled pieces cost; each
 * code's letters then give letters for those digits. The key Newvora keeps is
 * in digit order 0…9 (key[d] stands for d), as encodeCost uses it.
 */

export type CostSample = { letters: string; cost: number };
export type CostUnit = 'rupees' | 'paise';
export type CostLesson = {
  /** letters[d] stands for digit d, when known. */
  letters: (string | undefined)[];
  missing: number[];
  unit?: CostUnit;
  /** The trader's codes end with one letter that stands for nothing. */
  filler: boolean;
  /** Samples whose letters disagree with the others, 0-based. */
  conflicts: number[];
  /** Samples whose length fits neither rupees nor paise. */
  unfit: number[];
  /** Complete key, digit order 0…9, once all ten letters are known. */
  key?: string;
};

const clean = (s: string) => s.toUpperCase().replace(/[^A-Z-]/g, '');

function digitsFor(cost: number, unit: CostUnit) {
  if (!Number.isFinite(cost) || cost <= 0) return '';
  if (unit === 'rupees')
    return Number.isInteger(Math.round(cost * 100) / 100) &&
      Math.round(cost * 100) % 100 === 0
      ? String(Math.round(cost))
      : '';
  return String(Math.round(cost * 100)).padStart(3, '0');
}

function teach(samples: CostSample[], unit: CostUnit, filler: boolean) {
  const letters: (string | undefined)[] = Array(10).fill(undefined);
  const owner = new Map<string, number>();
  const conflicts = new Set<number>();
  const unfit: number[] = [];
  let used = 0;
  samples.forEach((s, i) => {
    let code = clean(s.letters);
    const digits = digitsFor(s.cost, unit);
    if (filler) code = code.slice(0, -1);
    if (!code || !digits || code.length !== digits.length) {
      unfit.push(i);
      return;
    }
    used++;
    const seen = new Set<string>();
    [...code].forEach((ch, j) => {
      const d = Number(digits[j]);
      // A dash stands for a digit already printed earlier in this code.
      if (ch === '-') {
        if (!seen.has(digits[j] ?? '')) conflicts.add(i);
        return;
      }
      seen.add(digits[j] ?? '');
      const had = letters[d];
      const other = owner.get(ch);
      if ((had && had !== ch) || (other !== undefined && other !== d))
        conflicts.add(i);
      else {
        letters[d] = ch;
        owner.set(ch, d);
      }
    });
  });
  return { letters, conflicts: [...conflicts], unfit, used };
}

/** Works out the trader's cost code letters from labelled pieces and their costs. */
export function learnCostCode(samples: CostSample[]): CostLesson {
  const usable = samples.filter((s) => clean(s.letters) && s.cost > 0);
  let best:
    | (ReturnType<typeof teach> & { unit: CostUnit; filler: boolean })
    | undefined;
  for (const unit of ['rupees', 'paise'] as const)
    for (const filler of [false, true]) {
      const r = teach(usable, unit, filler);
      if (!r.used) continue;
      const score = r.used * 10 - r.conflicts.length * 20 - (filler ? 1 : 0);
      const bestScore = best
        ? best.used * 10 - best.conflicts.length * 20 - (best.filler ? 1 : 0)
        : -Infinity;
      if (score > bestScore) best = { ...r, unit, filler };
    }
  if (!best)
    return {
      letters: Array(10).fill(undefined),
      missing: [1, 2, 3, 4, 5, 6, 7, 8, 9, 0],
      filler: false,
      conflicts: [],
      unfit: usable.map((_, i) => i),
    };
  const letters = best.letters;
  const missing = [1, 2, 3, 4, 5, 6, 7, 8, 9, 0].filter((d) => !letters[d]);
  const key = missing.length ? undefined : letters.join('');
  return {
    letters,
    missing,
    unit: best.unit,
    filler: best.filler,
    conflicts: best.conflicts,
    unfit: best.unfit,
    ...(key && new Set(key).size === 10 ? { key } : {}),
  };
}

/** A word written for digits 1 2 3 4 5 6 7 8 9 0, as traders say it, in key order 0…9. */
export const keyFromOneToZero = (word: string) =>
  word.length === 10 ? (word[9] ?? '') + word.slice(0, 9) : '';

export type ReadLine = { role: string; text: string };
export type MergedLine = ReadLine & {
  /** Printed the same on every label read. */
  fixed: boolean;
  /** Each label's value, for codes and lessons. */
  values: string[];
};

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toUpperCase();

/**
 * Combines what several labels show into one list of lines, in the first
 * label's order: one line per kind of value, marked fixed when every label
 * that has it prints the same text.
 */
export function mergeLabelReads(reads: ReadLine[][]): MergedLine[] {
  const out: MergedLine[] = [];
  const labels = reads.filter((r) => r.some((x) => x.text.trim()));
  for (const read of labels) {
    const taken = new Set<number>();
    for (const line of read) {
      const text = line.text.trim();
      if (!text) continue;
      // Unknown lines join a line with the same text; known roles join by role.
      const at = out.findIndex(
        (m, k) =>
          !taken.has(k) &&
          m.role === line.role &&
          (line.role !== 'other' ||
            m.values.some((v) => norm(v) === norm(text))),
      );
      if (at >= 0) {
        taken.add(at);
        const m = out[at];
        if (m) m.values.push(text);
      } else {
        out.push({ role: line.role, text, fixed: false, values: [text] });
        taken.add(out.length - 1);
      }
    }
  }
  const many = labels.length > 1;
  return out.map((m) => ({
    ...m,
    fixed:
      many &&
      m.values.length === labels.length &&
      m.values.every((v) => norm(v) === norm(m.values[0] ?? '')),
  }));
}
