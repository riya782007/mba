import { randomUUID } from 'node:crypto';

import { expect, it, vi } from 'vitest';

import { thumbnail } from '../src/catalogue-media';

vi.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: (
    _client: unknown,
    cmd: { input: { Key: string; Bucket: string } },
    options: { expiresIn: number },
  ) =>
    Promise.resolve(
      [cmd.input.Bucket, cmd.input.Key, options.expiresIn].join(':'),
    ),
}));

it('only signs tenant-owned product images for two minutes', async () => {
  const org = randomUUID(),
    key = 'org/' + org + '/catalogue/' + randomUUID();
  vi.stubEnv('LABEL_PRIVATE_BUCKET', 'private-test');
  try {
    expect(() => thumbnail(randomUUID(), key)).toThrow();
    expect(await thumbnail(org, key)).toBe(
      'private-test:' + key + '.thumb.webp:120',
    );
    expect(await thumbnail(org, key, true)).toBe(
      'private-test:' + key + '.webp:120',
    );
  } finally {
    vi.unstubAllEnvs();
  }
});
