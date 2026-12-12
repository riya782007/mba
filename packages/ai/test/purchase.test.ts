import { expect, it, vi } from 'vitest';

import {
  type Attempt,
  flash,
  probe,
  providers,
  readBill,
} from '../src/purchase';
const line = { name: 'Ring', quantity: 2, cost: 100 };
const bill = { lines: [line] };
const photo = { image: 'one', strips: ['top', 'bottom'], expected: 0 };
it('rejects unusable answers and retries Groq once without JSON mode', async () => {
  const invoke = vi.fn(async ({ provider, json }: Attempt) =>
    provider === 'openai'
      ? {}
      : provider === 'gemini'
        ? null
        : json
          ? 'unsupported'
          : bill,
  );
  const result = await readBill(photo, providers, invoke);
  expect(result.lines).toHaveLength(1);
  expect(invoke.mock.calls.map(([a]) => a.provider)).toEqual([
    ...providers,
    'groq',
    ...providers,
    'groq',
  ]);
});
it('reads missing lines in strips and proofreads without discarding rows', async () => {
  const invoke = vi.fn(async () => bill);
  const result = await readBill({ ...photo, expected: 2 }, ['openai'], invoke);
  expect(invoke).toHaveBeenCalledTimes(4);
  expect(result.lines).toHaveLength(2);
});
it('does not dispatch to missing providers', async () => {
  const send = vi.fn();
  await expect(readBill(photo, [], send)).rejects.toThrow('AI_UNAVAILABLE');
  expect(send).not.toHaveBeenCalled();
});
it('reports failed providers and checks all configured providers', async () => {
  const invoke = vi.fn(async ({ provider }: Attempt) =>
    provider === 'openai' ? bill : null,
  );
  expect(await probe(providers, invoke, 'synthetic')).toEqual({
    openai: true,
    gemini: false,
    groq: false,
  });
  await expect(readBill(photo, ['groq'], invoke)).rejects.toThrow('AI_GROQ');
});
it('stops on quota failure', async () => {
  const invoke = vi.fn(async () => {
    throw new Error('quota');
  });
  await expect(readBill(photo, providers, invoke)).rejects.toThrow('quota');
  expect(invoke).toHaveBeenCalledOnce();
});
it('selects the latest plain Flash', () => {
  expect(
    flash([
      'models/gemini-2.5-flash',
      'gemini-3-flash-preview',
      'gemini-3.1-flash-lite',
      'gemini-2.10-flash',
    ]),
  ).toBe('gemini-2.10-flash');
  expect(flash([])).toBeUndefined();
});
