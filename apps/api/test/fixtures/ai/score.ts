import { billDraft, labelLook } from '@mba/ai';

import type { samples } from './samples';
type Case = (typeof samples)[number];
export type Scores = Record<string, { right: number; total: number }>;

// Compare in paper order. A skipped, duplicated or extra line is a miss.
// For optional fields a blank is correct only when the reference is blank.
export function score(scores: Scores, sample: Case, raw: unknown) {
  const schema = sample.kind === 'bill' ? billDraft : labelLook;
  const parsed = schema.safeParse(raw);
  function add(name: string, right: boolean) {
    const key = sample.kind + '.' + name;
    const entry = (scores[key] ??= { right: 0, total: 0 });
    entry.total++;
    if (right) entry.right++;
  }
  add('valid', parsed.success);
  const answer = parsed.data as Record<string, unknown> | undefined;
  const expected = sample.expected as Record<string, unknown>;
  const same = (a: unknown, b: unknown) =>
    typeof a === 'string' && typeof b === 'string'
      ? a.normalize('NFC').trim() === b.normalize('NFC').trim()
      : (a ?? null) === (b ?? null);
  const fieldNames =
    sample.kind === 'bill'
      ? [
          'sr',
          'name',
          'article',
          'unit',
          'pack',
          'quantity',
          'cost',
          'amount',
          'rate',
        ]
      : ['role', 'text'];
  for (const [key, truth] of Object.entries(expected)) {
    if (key === 'aspect' || (key === 'codeSide' && expected.code === 'none'))
      continue;
    if (!Array.isArray(truth)) {
      add(key, !!answer && same(truth, answer[key]));
      continue;
    }
    const got = answer?.[key] as Record<string, unknown>[] | undefined;
    add(key + '.length', got?.length === truth.length);
    for (let i = 0; i < Math.max(truth.length, got?.length ?? 0); i++) {
      const ref = truth[i] as Record<string, unknown> | undefined;
      const actual = got?.[i];
      for (const name of fieldNames)
        add(
          key + '.' + name,
          !!ref && !!actual && same(ref[name], actual[name]),
        );
    }
  }
}
