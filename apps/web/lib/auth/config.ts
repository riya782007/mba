import { z } from 'zod';

const envSchema = z.object({
  WEB_ORIGIN: z.url(),
  API_ORIGIN: z.url(),
  COGNITO_DOMAIN: z.url(),
  COGNITO_CLIENT_ID: z.string().min(1),
  COGNITO_USER_POOL_ID: z.string().regex(/^([a-z0-9-]+)_([A-Za-z0-9]+)$/),
  SESSION_ENCRYPTION_KEY: z.string().regex(/^[a-fA-F0-9]{64}$/),
  COGNITO_TEST_ISSUER: z.url().optional(),
});

function isLoopback(url: URL) {
  return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

function trimEnv(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function previewWebOrigin(env: NodeJS.ProcessEnv): string | undefined {
  if (trimEnv(env.VERCEL_ENV) !== 'preview') return undefined;
  const host = trimEnv(env.VERCEL_BRANCH_URL) ?? trimEnv(env.VERCEL_URL);
  if (!host || !/^[a-zA-Z0-9.-]+(?::\d+)?$/.test(host)) return undefined;
  return `https://${host}`;
}

export function authConfig() {
  const result = envSchema.safeParse({
    WEB_ORIGIN:
      trimEnv(process.env.WEB_ORIGIN) ?? previewWebOrigin(process.env),
    API_ORIGIN: trimEnv(process.env.API_ORIGIN),
    COGNITO_DOMAIN: trimEnv(process.env.COGNITO_DOMAIN),
    COGNITO_CLIENT_ID: trimEnv(process.env.COGNITO_CLIENT_ID),
    COGNITO_USER_POOL_ID: trimEnv(process.env.COGNITO_USER_POOL_ID),
    SESSION_ENCRYPTION_KEY: trimEnv(process.env.SESSION_ENCRYPTION_KEY),
    COGNITO_TEST_ISSUER: trimEnv(process.env.COGNITO_TEST_ISSUER),
  });
  if (!result.success) {
    const fields = Array.from(
      new Set(
        result.error.issues.map((issue) => issue.path.join('.') || 'env'),
      ),
    );
    console.error('Auth configuration invalid:', fields.join(', '));
    throw new Error('Authentication configuration unavailable');
  }
  const e = result.data;
  const urls = [e.WEB_ORIGIN, e.API_ORIGIN, e.COGNITO_DOMAIN].map(
    (v) => new URL(v),
  );
  for (const url of urls) {
    if (
      (url.protocol !== 'https:' &&
        !(url.protocol === 'http:' && isLoopback(url))) ||
      url.search ||
      url.hash ||
      url.pathname !== '/' ||
      url.username ||
      url.password
    ) {
      console.error('Auth configuration invalid: origin format');
      throw new Error('Invalid authentication origin');
    }
  }
  let issuer =
    'https://cognito-idp.' +
    e.COGNITO_USER_POOL_ID.split('_')[0] +
    '.amazonaws.com/' +
    e.COGNITO_USER_POOL_ID;
  if (e.COGNITO_TEST_ISSUER) {
    const local = new URL(e.COGNITO_TEST_ISSUER);
    if (
      !urls.every(isLoopback) ||
      !isLoopback(local) ||
      local.protocol !== 'http:' ||
      local.username ||
      local.password ||
      local.search ||
      local.hash
    ) {
      console.error('Auth configuration invalid: test issuer');
      throw new Error('Test identity provider requires loopback origins');
    }
    issuer = local.href.replace(/\/$/, '');
  }
  return {
    web: new URL(e.WEB_ORIGIN).origin,
    api: new URL(e.API_ORIGIN).origin,
    domain: new URL(e.COGNITO_DOMAIN).origin,
    client: e.COGNITO_CLIENT_ID,
    key: Buffer.from(e.SESSION_ENCRYPTION_KEY, 'hex'),
    issuer,
  };
}
export type AuthConfig = ReturnType<typeof authConfig>;
