import { expect, it, vi, afterEach } from 'vitest';
import { domainStatus, domainApi } from '../src/website-domains';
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
