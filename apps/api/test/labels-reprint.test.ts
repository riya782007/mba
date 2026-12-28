import { AiError } from '@mba/ai';
import { describe, expect, it } from 'vitest';

import { remainingJobs, reprintOffset } from '../src/purchases';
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

it('requires a physical count for an interrupted run and rejects skips outside the sent range', () => {
  const stopped = { state: 'stopped', confirmed: 3, sent: 6, total: 9 };
  for (const invalid of [undefined, -1, 4, 0.5, NaN])
    expect(reprintOffset(stopped, invalid)).toBeNull();
  expect(reprintOffset(stopped, 0)).toBe(3);
  expect(reprintOffset(stopped, 2)).toBe(5);
  expect(reprintOffset({ ...stopped, total: 6 }, 3)).toBeNull();
  expect(reprintOffset({ ...stopped, sent: 3 })).toBe(3);
  expect(reprintOffset({ ...stopped, state: 'sending' })).toBeNull();
  expect(reprintOffset({ ...stopped, state: 'done' })).toBe(0);
  expect(reprintOffset({ ...stopped, state: 'done' }, 2)).toBeNull();
});
