import { afterEach, expect, it, vi } from 'vitest';

import { createQueueClient } from '../src/queue-client';

afterEach(() => vi.unstubAllEnvs());

it('signs LocalStack requests with its reserved test account even with an active AWS profile', async () => {
  vi.stubEnv('AWS_PROFILE', 'nonexistent-mba-worker-test-profile');
  const client = createQueueClient({
    region: 'ap-south-1',
    sqsEndpoint: 'http://localhost:4566',
  });
  try {
    expect(await client.config.credentials()).toMatchObject({
      accessKeyId: 'test',
      secretAccessKey: 'test',
    });
    expect(client.config.useQueueUrlAsEndpoint).toBe(false);
  } finally {
    client.destroy();
  }
});
