import { afterEach, describe, expect, it, vi } from 'vitest';

const assume = vi.fn(async () => ({
  accessKeyId: 'ASIA-synthetic',
  secretAccessKey: 'synthetic',
  sessionToken: 'synthetic',
  expiration: new Date(Date.now() + 3600000),
}));
const fromWebToken = vi.fn(() => assume);
vi.mock('@aws-sdk/credential-provider-web-identity', () => ({ fromWebToken }));
const vercel = vi.fn(() => async () => ({ accessKeyId: 'vercel' }));
vi.mock('@vercel/oidc-aws-credentials-provider', () => ({
  awsCredentialsProvider: vercel,
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('AWS credentials without stored keys', () => {
  it('uses the Cloud Run identity token on Google and caches the credentials', async () => {
    const { createVercelAwsCredentials, GOOGLE_AWS_AUDIENCE } =
      await import('../src/bedrock');
    vi.stubEnv('K_SERVICE', 'mba-api');
    vi.stubEnv('AWS_REGION', 'ap-south-1');
    const meta = vi.fn(async () => new Response('google.id.token'));
    vi.stubGlobal('fetch', meta);
    const provider = createVercelAwsCredentials(
      'arn:aws:iam::123456789012:role/newvora-cloudrun',
    );
    expect(provider).toBeDefined();
    await provider?.();
    await provider?.();
    expect(meta).toHaveBeenCalledTimes(1);
    const [url, init] = meta.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/service-accounts/default/identity?');
    expect(url).toContain('audience=' + GOOGLE_AWS_AUDIENCE);
    expect((init.headers as Record<string, string>)['Metadata-Flavor']).toBe(
      'Google',
    );
    expect(fromWebToken).toHaveBeenCalledWith(
      expect.objectContaining({
        roleArn: 'arn:aws:iam::123456789012:role/newvora-cloudrun',
        webIdentityToken: 'google.id.token',
        roleSessionName: 'newvora-mba-api',
      }),
    );
    expect(vercel).not.toHaveBeenCalled();
  });

  it('keeps using Vercel OIDC on Vercel, and nothing without a role', async () => {
    const { createVercelAwsCredentials } = await import('../src/bedrock');
    vi.stubEnv('K_SERVICE', undefined);
    vi.stubEnv('AWS_ROLE_ARN', undefined);
    expect(createVercelAwsCredentials(undefined)).toBeUndefined();
    createVercelAwsCredentials('arn:aws:iam::123456789012:role/mba-dev-vercel');
    expect(vercel).toHaveBeenCalledOnce();
  });
});
