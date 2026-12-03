import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, type Page, test } from '@playwright/test';
import { z } from 'zod';

import { signIn } from './sign-in';

const fixtureOrigin = 'http://127.0.0.1:3101';
const controlSchema = z.object({
  rotations: z.number(),
  revocations: z.number(),
  expires: z.number(),
  currentRefresh: z.string(),
  currentAccess: z.string(),
});

async function control(page: Page, action = 'status') {
  const response = await page.request.post(fixtureOrigin + '/test/' + action, {
    headers: { 'x-playwright-fixture': '1' },
  });
  expect(response.status()).toBe(200);
  return controlSchema.parse(await response.json());
}

test('managed sign-in bootstraps once per subject and keeps credentials outside the browser app', async ({
  page,
}) => {
  await signIn(page);
  const first = await page.request.get('/api/me');
  expect(first.ok()).toBe(true);
  const profile = z.object({
    id: z.uuid(),
    securityEvents: z.array(z.object({ type: z.string() })),
  });
  const account = profile.parse(await first.json());
  await signIn(page);
  const next = profile.parse(await (await page.request.get('/api/me')).json());
  expect(next.id).toEqual(account.id);
  expect(
    next.securityEvents.filter((event) => event.type === 'sign_in'),
  ).toHaveLength(2);

  const cookies = await page.context().cookies('http://localhost:3100');
  const session = cookies.filter((cookie) =>
    cookie.name.startsWith('__Host-mba-session'),
  );
  expect(session.length).toBeGreaterThan(0);
  for (const cookie of session) {
    expect(cookie.httpOnly && cookie.secure).toBe(true);
    expect(cookie.sameSite).toBe('Lax');
    expect(cookie.path).toBe('/');
  }
  expect(cookies.some((cookie) => cookie.name === '__Host-mba-flow')).toBe(
    false,
  );
  const accessible = await page.evaluate(() =>
    [
      document.cookie,
      JSON.stringify(localStorage),
      JSON.stringify(sessionStorage),
      document.documentElement.outerHTML,
    ].join('\n'),
  );
  expect(accessible).not.toContain('__Host-mba-session');
  const { currentAccess, currentRefresh } = await control(page);
  expect(currentAccess.length).toBeGreaterThan(0);
  expect(currentRefresh.length).toBeGreaterThan(0);
  const secrets = [currentAccess, currentRefresh];
  const containsCredential = (text: string) =>
    secrets.some((secret) => text.includes(secret));
  // Check the values without including credentials in assertion output.
  expect(containsCredential(accessible)).toBe(false);
  expect(session.some((cookie) => containsCredential(cookie.value))).toBe(
    false,
  );
  const chunks = join(process.cwd(), '.next/static/chunks');
  const files = (await readdir(chunks, { recursive: true })).filter((file) =>
    file.endsWith('.js'),
  );
  expect(files.length).toBeGreaterThan(0);
  for (const file of files)
    expect(containsCredential(await readFile(join(chunks, file), 'utf8'))).toBe(
      false,
    );
});

test('state-changing account requests require double-submit CSRF and logout revokes the refresh token', async ({
  page,
}) => {
  await signIn(page);
  const origin = new URL(page.url()).origin;
  const blocked = await page.request.patch('/api/me', {
    headers: { origin },
    data: { fullName: 'Unsigned change' },
  });
  expect(blocked.status()).toBe(403);
  expect(await blocked.json()).toMatchObject({ code: 'CSRF_INVALID' });
  const csrf = (await page.context().cookies()).find(
    (cookie) => cookie.name === '__Host-mba-csrf',
  );
  if (!csrf) throw new Error('Missing CSRF cookie');
  const grant = await control(page);
  const signedOut = await page.request.post('/auth/logout', {
    headers: { origin, 'x-csrf-token': csrf.value },
  });
  expect(signedOut.status()).toBe(200);
  expect((await control(page)).revocations).toBe(1);
  const refresh = await page.request.post(fixtureOrigin + '/oauth2/token', {
    form: {
      grant_type: 'refresh_token',
      client_id: 'mba-browser-test',
      refresh_token: grant.currentRefresh,
    },
  });
  expect(refresh.status()).toBe(400);
  expect(await refresh.json()).toMatchObject({ error: 'invalid_grant' });
  expect((await page.request.get('/api/me')).status()).toBe(401);
});

test('expired access refreshes on the server and a revoked session returns to managed login', async ({
  page,
}) => {
  await control(page, 'short-lived');
  await signIn(page);
  // Let the initial account load settle before advancing beyond the access expiry.
  await expect
    .poll(async () => (await control(page)).rotations)
    .toBeGreaterThan(0);
  const initial = await control(page);
  await expect
    .poll(() => Math.floor(Date.now() / 1000), { timeout: 12_000 })
    .toBeGreaterThan(initial.expires);
  expect((await page.request.get('/api/me')).status()).toBe(200);
  expect((await control(page)).rotations).toBeGreaterThan(initial.rotations);
  await control(page, 'revoke');
  await page.goto('/orgs');
  await expect(page).toHaveURL(
    /^http:\/\/127\.0\.0\.1:3101\/oauth2\/authorize\?/,
  );
  await expect(page.getByLabel('Email code')).toBeVisible();
});
