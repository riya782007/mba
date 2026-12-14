import { randomUUID } from 'node:crypto';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { catalogue } from '../src/website-catalogue';

afterEach(() => {
  vi.useRealTimers();
});

describe('C14 catalogue cache budget', () => {
  it('triggers at most 10 full reloads across 1,000 views and 100 sales and invalidates immediately on edits', async () => {
    vi.useFakeTimers();
    const start = new Date('2026-12-14T10:00:00Z').getTime();
    vi.setSystemTime(start);

    const orgA = randomUUID();
    const orgB = randomUUID();
    const state = new Map<
      string,
      {
        revision: number;
        cacheGen: number;
        cacheUpdatedAt: number;
        items: Array<Record<string, unknown>>;
        liveReads: number;
        readTimes: number[];
      }
    >();
    state.set(orgA, {
      revision: 1,
      cacheGen: 0,
      cacheUpdatedAt: 0,
      items: [{ variant: 'vA', product: 'pA', sku: 'A1', name: 'Shop A Ring' }],
      liveReads: 0,
      readTimes: [],
    });
    state.set(orgB, {
      revision: 1,
      cacheGen: 0,
      cacheUpdatedAt: 0,
      items: [{ variant: 'vB', product: 'pB', sku: 'B1', name: 'Shop B Ring' }],
      liveReads: 0,
      readTimes: [],
    });

    function makeTx(org: string) {
      return {
        execute: vi.fn(async (query: { queryChunks?: unknown[] }) => {
          const s = state.get(org);
          if (!s) throw new Error('missing state');
          const text = JSON.stringify(query);
          if (text.includes('from website_cache')) {
            if (
              s.cacheGen === s.revision &&
              Date.now() - s.cacheUpdatedAt < 600_000
            ) {
              return {
                rows: [{ items: s.items, expires: s.cacheUpdatedAt + 600_000 }],
              };
            }
            return { rows: [] };
          }
          if (text.includes('pg_advisory_xact_lock')) {
            return { rows: [] };
          }
          if (text.includes('insert into website_cache')) {
            s.cacheGen = s.revision;
            s.cacheUpdatedAt = Date.now();
            return { rows: [] };
          }
          if (text.includes('from variant v join product p')) {
            s.liveReads += 1;
            s.readTimes.push(Date.now());
            return { rows: s.items };
          }
          if (text.includes('select revision from website')) {
            return { rows: [{ revision: String(s.revision) }] };
          }
          return { rows: [] };
        }),
      };
    }

    const txA = makeTx(orgA);
    const txB = makeTx(orgB);

    // 1,000 views spread over 60 minutes, with 100 sales occurring in between (sales do not bump website.revision).
    for (let view = 0; view < 1000; view++) {
      if (view > 0 && view % 10 === 0) {
        // Sale happens: stock changes, revision unchanged.
        vi.advanceTimersByTime(36_000); // 100 * 36s = 3600s (60 min)
      }
      const itemsA = await catalogue(txA as never, orgA);
      expect(itemsA[0]?.sku).toBe('A1');
    }

    const statsA = state.get(orgA);
    if (!statsA) throw new Error('missing statsA');
    expect(statsA.liveReads).toBeLessThanOrEqual(10);
    expect(statsA.liveReads).toBeGreaterThanOrEqual(1);
    for (let i = 1; i < statsA.readTimes.length; i++) {
      const curr = statsA.readTimes[i] ?? 0;
      const prev = statsA.readTimes[i - 1] ?? 0;
      expect(curr - prev).toBeGreaterThanOrEqual(600_000);
    }

    // Immediate invalidation on design edit (bumps revision).
    const beforeEdit = statsA.liveReads;
    statsA.revision += 1;
    await catalogue(txA as never, orgA);
    expect(statsA.liveReads).toBe(beforeEdit + 1);

    // Tenant isolation between orgA and orgB.
    const itemsB = await catalogue(txB as never, orgB);
    expect(itemsB[0]?.sku).toBe('B1');
    const itemsAAgain = await catalogue(txA as never, orgA);
    expect(itemsAAgain[0]?.sku).toBe('A1');
  });
});
