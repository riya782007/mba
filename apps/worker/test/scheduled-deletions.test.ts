import { createHmac, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { createDeletionReconciler } from '../src/account-deletion';
import { handle } from '../src/scheduled-deletions';

vi.mock('../src/account-deletion', () => ({
  createDeletionReconciler: vi.fn(),
}));
vi.mock('@vercel/oidc-aws-credentials-provider', () => ({
  awsCredentialsProvider: vi.fn(() => vi.fn()),
}));

const run = vi.fn().mockResolvedValue(undefined);
const close = vi.fn().mockResolvedValue(undefined);
const key = randomBytes(32);
const server = createServer((req, res) => {
  void handle(req, res);
});
let url: string;
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url =
    'http://127.0.0.1:' +
    (server.address() as AddressInfo).port +
    '/api/reconcile-accounts';
  vi.stubEnv('COGNITO_USER_POOL_ID', 'ap-south-1_Fixture');
  vi.stubEnv('SYSTEM_DATABASE_URL', 'postgresql://mba_system@localhost/mba');
  vi.stubEnv('AWS_ROLE_ARN', 'arn:aws:iam::111111111111:role/test-worker');
  vi.stubEnv('ACCOUNT_JOB_HMAC_KEY', key.toString('hex'));
});
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(createDeletionReconciler).mockReturnValue({ run, close });
});
afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  vi.unstubAllEnvs();
});

function invoke(age = 0, secret = key) {
  const time = String(Math.floor(Date.now() / 1000) - age);
  const signature = createHmac('sha256', secret)
    .update('POST\n/api/reconcile-accounts\n' + time)
    .digest('hex');
  return fetch(url, {
    method: 'POST',
    headers: { 'x-mba-job-time': time, 'x-mba-job-signature': signature },
  });
}

it('requires a recent signed POST before opening the directory or database', async () => {
  expect((await fetch(url)).status).toBe(405);
  expect((await fetch(url, { method: 'POST' })).status).toBe(401);
  expect((await invoke(120)).status).toBe(401);
  expect((await invoke(0, randomBytes(32))).status).toBe(401);
  expect(createDeletionReconciler).not.toHaveBeenCalled();
});
it('runs a signed job with a deadline and closes the connections', async () => {
  expect((await invoke()).status).toBe(204);
  expect(run).toHaveBeenCalledWith(expect.any(AbortSignal));
  expect(close).toHaveBeenCalledOnce();
});
it('returns a retryable failure and closes the worker on a dependency error', async () => {
  run.mockRejectedValueOnce(new Error('Database unavailable'));
  expect((await invoke()).status).toBe(503);
  expect(close).toHaveBeenCalledOnce();
});
