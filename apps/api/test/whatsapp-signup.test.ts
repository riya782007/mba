import { afterEach, expect, it, vi } from 'vitest';

vi.mock('../src/erp-whatsapp-routing', () => ({
  reserveNumber: vi.fn(),
}));

vi.mock('../src/erp-connections', () => ({
  connectionSave: vi.fn(async () => ({
    id: 'c1',
    provider: 'whatsapp',
    status: 'ok',
    problem: null,
  })),
}));

import { connectionSave } from '../src/erp-connections';
import { type Ctx } from '../src/erp-stock';
import { reserveNumber } from '../src/erp-whatsapp-routing';
import { signupConfig, whatsappConnect } from '../src/erp-whatsapp-signup';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.mocked(connectionSave).mockClear();
  vi.mocked(reserveNumber).mockReset();
});

const c = { org: 'o1', user: 'u1', role: 'owner' } as unknown as Ctx;
const x = {
  action: 'whatsappConnect' as const,
  code: 'one-time-code-1234',
  wabaId: '123456789012',
  phoneNumberId: '987654321098',
};
const json = (body: object, status = 200) =>
  new Response(JSON.stringify(body), { status });
function saved() {
  const call = vi.mocked(connectionSave).mock.calls[0];
  if (!call) throw new Error('nothing saved');
  return call[1].credentials;
}
function meta() {
  vi.stubEnv('META_APP_ID', '1234567890');
  vi.stubEnv('META_APP_SECRET', 'test-only-secret-value');
  vi.stubEnv('META_SIGNUP_CONFIG_ID', '5555555555');
}

it('stays off until the Meta app is set up, and shares no secret', () => {
  vi.stubEnv('META_APP_ID', '');
  expect(signupConfig()).toBeNull();
  meta();
  expect(signupConfig()).toEqual({
    appId: '1234567890',
    configId: '5555555555',
    version: 'v26.0',
    solutionId: null,
  });
  vi.stubEnv('META_SOLUTION_ID', '777777777777');
  expect(signupConfig()?.solutionId).toBe('777777777777');
});

it('swaps the code, links the account, registers the number and saves the keys', async () => {
  meta();
  const calls: string[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const u = String(url);
    calls.push((init?.method ?? 'GET') + ' ' + u.split('?')[0]);
    if (u.includes('/phone_numbers?'))
      return json({ data: [{ id: x.phoneNumberId }] });
    if (u.includes('/oauth/access_token'))
      return json({ access_token: 'business-token-for-the-shop-123' });
    return json({ success: true });
  });
  const r = await whatsappConnect(c, x);
  expect(r).toMatchObject({ status: 'ok' });
  expect(calls).toEqual([
    'GET https://graph.facebook.com/v26.0/oauth/access_token',
    'GET https://graph.facebook.com/v26.0/123456789012/phone_numbers',
    'POST https://graph.facebook.com/v26.0/123456789012/subscribed_apps',
    'POST https://graph.facebook.com/v26.0/987654321098/register',
    'POST https://graph.facebook.com/v26.0/123456789012/message_templates',
  ]);
  expect(saved()).toMatchObject({
    provider: 'whatsapp',
    phoneNumberId: x.phoneNumberId,
    wabaId: x.wabaId,
    accessToken: 'business-token-for-the-shop-123',
  });
  const keys = saved();
  expect(keys.provider === 'whatsapp' && keys.pin).toMatch(/^[0-9]{6}$/);
});

it('saves nothing when Meta refuses the code', async () => {
  meta();
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    json({ error: { message: 'expired' } }, 400),
  );
  await expect(whatsappConnect(c, x)).rejects.toMatchObject({
    problemCode: 'SIGNUP_EXPIRED',
  });
  expect(connectionSave).not.toHaveBeenCalled();
});

it('keeps an already registered number without storing a new PIN', async () => {
  meta();
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    const u = String(url);
    if (u.includes('/phone_numbers?'))
      return json({ data: [{ id: x.phoneNumberId }] });
    if (u.includes('/oauth/access_token'))
      return json({ access_token: 'business-token-for-the-shop-123' });
    if (u.includes('/register')) return json({ error: {} }, 400);
    return json({ success: true });
  });
  await whatsappConnect(c, x);
  expect('pin' in saved()).toBe(false);
});

it('stops before changing Meta settings when the selected number is outside the account or already linked', async () => {
  let match = false;
  meta();
  const requests = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (url) =>
      String(url).includes('/oauth/access_token')
        ? json({ access_token: 'business-token-for-the-shop-123' })
        : json({ data: [{ id: match ? x.phoneNumberId : '123456789012' }] }),
    );
  await expect(whatsappConnect(c, x)).rejects.toMatchObject({
    problemCode: 'WHATSAPP_NUMBER_MISMATCH',
  });
  expect(reserveNumber).not.toHaveBeenCalled();
  match = true;
  vi.mocked(reserveNumber).mockRejectedValueOnce(
    new Error('WHATSAPP_NUMBER_IN_USE'),
  );
  await expect(whatsappConnect(c, x)).rejects.toThrow('WHATSAPP_NUMBER_IN_USE');
  expect(requests.mock.calls.map(([, init]) => init?.method)).toEqual([
    'GET',
    'GET',
    'GET',
    'GET',
  ]);
  expect(connectionSave).not.toHaveBeenCalled();
});
