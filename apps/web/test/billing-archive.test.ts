import type { BillingView } from '@mba/billing';
import { describe, expect, it } from 'vitest';

import { oldEstimates } from '../components/billing/kachha';

const doc = (id: string, kind: string, state: string, date: string) => ({
  id,
  kind,
  state,
  date,
  version: 1,
  number: id,
  total: 100,
  snapshot: {},
  source: null,
  returned: {},
  due: 0,
  reason: null,
});

describe('old estimates to void', () => {
  it('lists only open estimates older than the days given', () => {
    const now = Date.parse('2026-12-30T00:00:00Z');
    const v = {
      documents: [
        doc('a', 'estimate', 'draft', '2026-11-01T00:00:00Z'),
        doc('b', 'estimate', 'held', '2026-11-20T00:00:00Z'),
        doc('c', 'estimate', 'draft', '2026-12-29T00:00:00Z'),
        doc('d', 'estimate', 'converted', '2026-10-01T00:00:00Z'),
        doc('e', 'estimate', 'void', '2026-10-01T00:00:00Z'),
        doc('f', 'cash', 'final', '2026-10-01T00:00:00Z'),
      ],
    } as unknown as BillingView;
    expect(oldEstimates(v, 30, now).map((d) => d.id)).toEqual(['a', 'b']);
    expect(oldEstimates(v, 0, now).map((d) => d.id)).toEqual(['a', 'b', 'c']);
  });
});
