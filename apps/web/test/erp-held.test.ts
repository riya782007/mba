import { describe, expect, it } from 'vitest';

import {
  freshHeld,
  HELD_HOURS,
  heldPieces,
  hold,
  MAX_HELD,
  resume,
} from '../components/erp-held';

const line = { item: 'i1', sku: 'TEE-M', name: 'Tee', qty: 2000 };
const bill = { lines: [line], phone: '9876543210', manual: '', offers: false };
const hour = 3_600_000;

describe('held bills', () => {
  it('holds a bill and resumes it', () => {
    const list = hold([], bill, 1000, 'a');
    expect(list).toEqual([{ ...bill, id: 'a', at: 1000 }]);
    expect(list.map(heldPieces)).toEqual([2]);
    const { bill: back, rest } = resume(list, 'a');
    expect(back).toMatchObject({ phone: '9876543210', lines: [line] });
    expect(rest).toEqual([]);
    const named = { ...line, salesperson: 'sp1' };
    expect(
      freshHeld([{ ...bill, id: 'c', at: 1000, lines: [named] }], 2000),
    ).toMatchObject([{ lines: [named] }]);
    expect(resume(list, 'b')).toEqual({ bill: undefined, rest: list });
  });
  it('refuses an empty cart and a full list', () => {
    expect(() => hold([], { ...bill, lines: [] }, 1, 'a')).toThrow(
      'HOLD_EMPTY',
    );
    let list = [] as ReturnType<typeof hold>;
    for (let i = 0; i < MAX_HELD; i++) list = hold(list, bill, i, String(i));
    expect(() => hold(list, bill, 99, 'x')).toThrow('HOLD_FULL');
  });
  it('keeps fresh, readable bills, oldest first', () => {
    const now = 100 * hour;
    const ok = { ...bill, id: 'b', at: now - hour };
    const older = { ...bill, id: 'a', at: now - 2 * hour };
    expect(
      freshHeld(
        [
          ok,
          older,
          { ...bill, id: 'stale', at: now - HELD_HOURS * hour },
          { ...bill, id: 'future', at: now + 1 },
          { ...bill, id: 'bad', lines: [{ ...line, qty: 0 }] },
          { ...bill, id: 'empty', lines: [] },
          { id: 'junk' },
          null,
        ],
        now,
      ).map((b) => b.id),
    ).toEqual(['a', 'b']);
    expect(freshHeld('nope', now)).toEqual([]);
  });
});
