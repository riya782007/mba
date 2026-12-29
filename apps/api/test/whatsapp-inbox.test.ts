import { createHmac } from 'node:crypto';

import { afterEach, expect, it, vi } from 'vitest';

import { read, signed, verify } from '../src/erp-whatsapp-inbox';

afterEach(() => vi.unstubAllEnvs());

it("answers Meta's subscribe check only with the right token", () => {
  vi.stubEnv('META_WEBHOOK_VERIFY_TOKEN', 'a-long-enough-verify-token');
  const q = {
    'hub.mode': 'subscribe',
    'hub.verify_token': 'a-long-enough-verify-token',
    'hub.challenge': '1158201444',
  };
  expect(verify(q)).toBe('1158201444');
  expect(() => verify({ ...q, 'hub.verify_token': 'wrong' })).toThrow();
  expect(() => verify({ ...q, 'hub.challenge': '<script>' })).toThrow();
  vi.stubEnv('META_WEBHOOK_VERIFY_TOKEN', '');
  expect(() => verify(q)).toThrow();
});

it("accepts only bodies signed with Newvora's app secret", () => {
  const raw = Buffer.from('{"object":"whatsapp_business_account"}');
  const good =
    'sha256=' + createHmac('sha256', 'app-secret').update(raw).digest('hex');
  expect(signed(raw, good, 'app-secret')).toBe(true);
  expect(signed(raw, good, 'other-secret')).toBe(false);
  expect(signed(Buffer.from('{}'), good, 'app-secret')).toBe(false);
  expect(signed(raw, undefined, 'app-secret')).toBe(false);
});

it('reads text, button taps, captions and locations', () => {
  const base = { from: '919876543210', id: 'wamid.1', timestamp: '1767000000' };
  expect(
    read({ ...base, type: 'text', text: { body: 'Is the red kurta in M?' } }),
  ).toEqual({
    kind: 'text',
    body: 'Is the red kurta in M?',
  });
  expect(
    read({
      ...base,
      type: 'interactive',
      interactive: { button_reply: { title: 'Yes' } },
    }),
  ).toEqual({ kind: 'button', body: 'Yes' });
  expect(
    read({ ...base, type: 'image', image: { caption: 'This one' } }),
  ).toEqual({
    kind: 'image',
    body: 'This one',
  });
  expect(read({ ...base, type: 'image', image: {} })).toEqual({
    kind: 'image',
    body: null,
  });
  expect(
    read({
      ...base,
      type: 'location',
      location: { name: 'Shop', address: 'MG Road' },
    }),
  ).toEqual({ kind: 'location', body: 'Shop, MG Road' });
  expect(read({ ...base, type: 'reaction' })).toEqual({
    kind: 'other',
    body: null,
  });
});
