import { AiError } from '@mba/ai';
import { describe, expect, it } from 'vitest';

import { remainingJobs } from '../src/purchases';
import { failureReason } from '../src/vision';

const job = (id: string, copies: number) =>
  ({ p: { id }, qtyOnLabel: 1, copies }) as Parameters<
    typeof remainingJobs
  >[0][number];

describe('reprint of a stopped batch', () => {
  it('keeps only the stickers after the confirmed ones', () => {
    const left = remainingJobs([job('a', 3), job('b', 4), job('c', 2)], 5);
    expect(left.map((j) => [j.p.id, j.copies])).toEqual([
      ['b', 2],
      ['c', 2],
    ]);
  });
  it('reprints everything when nothing was confirmed', () => {
    expect(remainingJobs([job('a', 3)], 0)).toEqual([job('a', 3)]);
  });
  it('returns nothing once every sticker was confirmed', () => {
    expect(remainingJobs([job('a', 3)], 3)).toEqual([]);
  });
});

describe('provider failure reasons', () => {
  it.each([
    ['AI_TIMEOUT', 'timed_out'],
    ['AI_THROTTLED', 'busy'],
    ['AI_INVALID_RESPONSE', 'unreadable_reply'],
    ['AI_PROVIDER_UNAVAILABLE', 'unavailable'],
  ] as const)('maps %s to %s', (code, reason) =>
    expect(failureReason(new AiError(code))).toBe(reason),
  );
});
