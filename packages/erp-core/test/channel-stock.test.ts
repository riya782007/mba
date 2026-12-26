import { expect, it } from 'vitest';

import { channelHeader, channelPlan, simulateChannelWave } from '../src';

const sample = (row: string) => channelHeader + '\n' + row;
it('clears exposure before increases, keeps inactive channels blank and converges', () => {
  const t = sample('TEE-104,36,24,2,30,0,\nR-2,4,6,0,0,1,3');
  const plan = channelPlan(t);
  expect(plan).toMatchObject({ excess: 24, cuts: 3, raises: 1 });
  expect(plan.items[1]).toMatchObject({ shortage: 2, free: 0 });
  const cut = simulateChannelWave(t);
  expect(cut).toBe(sample('TEE-104,36,24,2,5,0,\nR-2,4,6,0,0,0,0'));
  const done = simulateChannelWave(cut);
  expect(done).toBe(sample('TEE-104,36,24,2,5,5,\nR-2,4,6,0,0,0,0'));
  expect(simulateChannelWave(done)).toBe(done);
  expect(simulateChannelWave(cut.replace('36,24', '36,36'))).toContain(
    '36,36,2,0,0,',
  );
});
it('never repeats the last piece and accepts spreadsheet cells', () => {
  expect(
    channelPlan(
      sample('A,1,0,0,0,1,1').replaceAll(',', '\t'),
    ).items[0]?.listings.map((x) => x.target),
  ).toEqual([0, 1, 0]);
  for (let n = 0; n < 100; n++) {
    const t = sample('A,' + n + ',3,1,5,14,12');
    const once = simulateChannelWave(t),
      done = simulateChannelWave(once);
    const plan = channelPlan(done);
    expect(plan.cuts + plan.raises).toBe(0);
    expect(plan.items[0]?.listings.reduce((a, l) => a + l.shown, 0)).toBe(
      Math.max(0, n - 4),
    );
  }
});
it('rejects the whole input if an item or count is ambiguous', () => {
  for (const [src, reason] of [
    ['', 'HEADER'],
    ['x'.repeat(64001), 'SIZE'],
    [channelHeader, 'SIZE'],
    [sample('A,0,0,0,0,0,0\na,0,0,0,0,0,0'), 'DUPLICATE'],
    [sample('A,0,0,0,,,'), 'UNMAPPED'],
    [sample('A,1,2'), 'ROW'],
    [sample('=A,1,2,0,0,0,0'), 'ROW'],
    [sample('A,0,,0,1,0,0'), 'UNITS'],
    [sample('A,0,0,0,1,0,-1'), 'UNITS'],
    [sample('A,0,0,0,1.5,0,0'), 'UNITS'],
    [sample('A,0,0,0,999999999,0,0'), 'UNITS'],
  ] as const)
    expect(() => simulateChannelWave(src)).toThrow(reason);
});
