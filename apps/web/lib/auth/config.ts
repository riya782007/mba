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

export function authConfig() {
  const result = envSchema.safeParse(process.env);
  if (!result.success)
    throw new Error('Authentication configuration unavailable');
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
