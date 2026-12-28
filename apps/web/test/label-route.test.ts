import { expect, it } from 'vitest';

import { labelDestination, labelHref } from '../components/labels/destination';
it('keeps a counter and shop together across a Hindi queue handoff', () => {
  const job = '66666666-6666-4666-8666-666666666666';
  const url = new URL(
    labelHref('hi', 'a&shop=b', { tab: 'queue', counter: 'दुकान & West', job }),
    'https://unit.test',
  );
  expect(url.pathname).toBe('/hi/labels');
  expect(url.searchParams.getAll('shop')).toEqual(['a&shop=b']);
  expect(labelDestination(Object.fromEntries(url.searchParams))).toEqual({
    tab: 'queue',
    counter: 'दुकान & West',
    job,
  });
  expect(labelDestination({ tab: 'quick', job })).toEqual({
    tab: 'quick',
    counter: 'Main',
  });
  for (const q of [
    { tab: 'print' },
    { counter: ['A', 'B'] },
    { counter: '\u0000' },
    { job: 'unknown' },
  ])
    expect(labelDestination(q)).toEqual({ tab: 'purchase', counter: 'Main' });
});
