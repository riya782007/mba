import { describe, expect, it } from 'vitest';

import { remainingJobs } from '../src/purchases';
import { httpReason } from '../src/vision';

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
    [401, 'key_rejected'],
    [403, 'key_rejected'],
    [404, 'model_not_found'],
    [429, 'out_of_credit_or_busy'],
    [400, 'request_refused'],
    [503, 'provider_down'],
    [418, 'http_418'],
  ])('maps HTTP %i to %s', (status, reason) =>
    expect(httpReason(status)).toBe(reason),
  );
});
