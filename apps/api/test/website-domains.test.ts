import { afterEach, expect, it, vi } from 'vitest';

import { checkDomain, domainApi, domainStatus } from '../src/website-domains';
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
const dns = {
  misconfigured: false,
  recommendedIPv4: [{ rank: 1, value: ['192.0.2.2'] }],
  recommendedCNAME: [{ rank: 1, value: 'example.invalid.' }],
};
it('requires binding, verification, configuration and TLS before routing', () => {
  const status = (
    verified: boolean,
    bound: boolean,
    ssl: boolean,
    ready: boolean,
  ) => domainStatus({ verified }, dns, bound, ssl, ready);
  expect(status(false, true, true, true)).toBe('waiting');
  expect(status(true, false, true, true)).toBe('waiting');
  expect(status(true, true, false, false)).toBe('verified');
  expect(status(true, true, true, false)).toBe('ssl');
  expect(status(true, true, true, true)).toBe('live');
  expect(
    domainStatus(
      { verified: true },
      { ...dns, misconfigured: true },
      true,
      true,
      true,
    ),
  ).toBe('waiting');
});
it('scopes domain add, verify, config and remove to the configured project and team', async () => {
  vi.stubEnv('STOREFRONT_VERCEL_TEAM', 'fixture-team');
  vi.stubEnv('STOREFRONT_VERCEL_PROJECT', 'fixture-project');
  vi.stubEnv('STOREFRONT_VERCEL_TOKEN', 'test-only');
  const mock = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (url) =>
      Response.json(
        String(url).includes('/config')
          ? dns
          : { name: 'shop.example.in', verified: true },
      ),
    );
  for (const op of ['add', 'verify', 'config', 'remove'] as const)
    await domainApi(op, 'shop.example.in');
  expect(mock.mock.calls.map((c) => c[1]?.method)).toEqual([
    'POST',
    'POST',
    'GET',
    'DELETE',
  ]);
  for (const [url] of mock.mock.calls) {
    expect(String(url)).toContain('teamId=fixture-team');
    expect(String(url)).toContain('fixture-project');
  }
  mock.mockResolvedValueOnce(new Response('', { status: 429 }));
  await expect(domainApi('add', 'shop.example.in')).rejects.toThrow();
});
it('returns 503 on malformed Vercel /config reply and supports non-TXT verification records', async () => {
  vi.stubEnv('STOREFRONT_VERCEL_TEAM', 'fixture-team');
  vi.stubEnv('STOREFRONT_VERCEL_PROJECT', 'fixture-project');
  vi.stubEnv('STOREFRONT_VERCEL_TOKEN', 'test-only');
  vi.stubEnv('WEBSITE_ENCRYPTION_KEY', Buffer.alloc(32, 3).toString('base64'));
  const mock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    if (String(url).includes('/config')) {
      return Response.json({ invalid: true });
    }
    return Response.json({
      name: 'trade.example.in',
      verified: true,
      verification: [
        {
          type: 'CNAME',
          domain: 'trade.example.in',
          value: 'cname.vercel-dns.com',
        },
      ],
    });
  });
  const tx = { execute: vi.fn().mockResolvedValue({ rows: [] }) };
  await expect(
    checkDomain(tx as never, '00000000-0000-7000-8000-000000000001', {
      id: '00000000-0000-7000-8000-000000000002',
      hostname: 'trade.example.in',
      state: 'waiting',
      expired: false,
      expected: [],
      observed: {},
    }),
  ).rejects.toMatchObject({ status: 503 });
  expect(mock).toHaveBeenCalled();
});
