import { createHash } from 'node:crypto';

import { createRemoteJWKSet, jwtVerify } from 'jose';
import { z } from 'zod';

import type { AuthConfig } from './config';
import {
  type Flow,
  matches,
  nowSeconds,
  randomToken,
  type Session,
} from './cookies';

const tokenResponse = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  id_token: z.string().min(1).optional(),
  token_type: z.string().regex(/^Bearer$/i),
});
const errorResponse = z.object({ error: z.string() });
const keys = new Map<string, ReturnType<typeof createRemoteJWKSet>>();
function verifier(config: AuthConfig) {
  let jwks = keys.get(config.issuer);
  if (!jwks) {
    jwks = createRemoteJWKSet(
      new URL(config.issuer + '/.well-known/jwks.json'),
      { timeoutDuration: 5000 },
    );
    keys.set(config.issuer, jwks);
  }
  return jwks;
}

export class InvalidGrant extends Error {}
const timed = () => AbortSignal.timeout(8000);
export function safeReturnTo(input: string | null, web: string) {
  if (
    !input ||
    input.length > 600 ||
    !input.startsWith('/') ||
    input.includes('\\') ||
    Array.from(input).some(
      (ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127,
    )
  )
    return '/orgs';
  const destination = new URL(input, web);
  const allowed = [
    '/console',
    '/plans',
    '/website',
    '/dealer',
    '/en/console',
    '/hi/console',
    '/en/plans',
    '/hi/plans',
    '/account',
    '/orgs',
    '/en/account',
    '/en/orgs',
    '/hi/account',
    '/hi/orgs',
  ];
  const orgDetail =
    /^\/(?:(?:en|hi)\/)?orgs\/[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(
      destination.pathname,
    );
  return destination.origin === web &&
    (allowed.includes(destination.pathname) || orgDetail)
    ? destination.pathname + destination.search
    : '/orgs';
}

// Cognito authorization-code flow and PKCE parameters:
// https://docs.aws.amazon.com/cognito/latest/developerguide/authorization-endpoint.html
export function authorizeUrl(config: AuthConfig, flow: Flow) {
  const url = new URL('/oauth2/authorize', config.domain);
  url.search = new URLSearchParams({
    client_id: config.client,
    response_type: 'code',
    redirect_uri: config.web + '/auth/callback',
    scope: 'openid email profile aws.cognito.signin.user.admin',
    state: flow.state,
    nonce: flow.nonce,
    code_challenge: createHash('sha256')
      .update(flow.verifier)
      .digest('base64url'),
    code_challenge_method: 'S256',
    ...(flow.stepUp && { prompt: 'login' }),
  }).toString();
  return url;
}
export function hostedLogout(config: AuthConfig) {
  const u = new URL('/logout', config.domain);
  u.search = new URLSearchParams({
    client_id: config.client,
    logout_uri: config.web + '/',
  }).toString();
  return u.href;
}

// https://docs.aws.amazon.com/cognito/latest/developerguide/token-endpoint.html
async function tokens(config: AuthConfig, fields: Record<string, string>) {
  const response = await fetch(config.domain + '/oauth2/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: config.client, ...fields }),
    cache: 'no-store',
    redirect: 'error',
    signal: timed(),
  });
  if (!response.ok) {
    const problem = errorResponse.safeParse(
      await response.json().catch(() => null),
    );
    if (problem.success && problem.data.error === 'invalid_grant')
      throw new InvalidGrant();
    throw new Error('Token endpoint unavailable');
  }
  return tokenResponse.parse(await response.json());
}
async function accessClaims(config: AuthConfig, access: string) {
  const { payload } = await jwtVerify(access, verifier(config), {
    issuer: config.issuer,
    algorithms: ['RS256'],
    requiredClaims: ['exp', 'sub', 'auth_time', 'client_id', 'token_use'],
  });
  const claims = z
    .object({
      sub: z.string().min(1),
      exp: z.number().int(),
      auth_time: z.number().int(),
      token_use: z.literal('access'),
      client_id: z.literal(config.client),
    })
    .parse(payload);
  const age = nowSeconds() - claims.auth_time;
  if (age < 0 || age > 30 * 86400) throw new InvalidGrant();
  return claims;
}

export async function exchange(
  config: AuthConfig,
  code: string,
  flow: Flow,
): Promise<Session> {
  const received = await tokens(config, {
    grant_type: 'authorization_code',
    code,
    code_verifier: flow.verifier,
    redirect_uri: config.web + '/auth/callback',
  });
  if (!received.id_token || !received.refresh_token) throw new InvalidGrant();
  const [{ payload: id }, access] = await Promise.all([
    jwtVerify(received.id_token, verifier(config), {
      issuer: config.issuer,
      audience: config.client,
      algorithms: ['RS256'],
      requiredClaims: ['exp', 'sub', 'nonce', 'token_use'],
    }),
    accessClaims(config, received.access_token),
  ]);
  if (
    id.token_use !== 'id' ||
    !matches(typeof id.nonce === 'string' ? id.nonce : undefined, flow.nonce) ||
    id.sub !== access.sub ||
    (flow.stepUp &&
      ((flow.originalSub && access.sub !== flow.originalSub) ||
        access.auth_time < flow.started - 5))
  )
    throw new InvalidGrant();
  return {
    access: received.access_token,
    refresh: received.refresh_token,
    sub: access.sub,
    expires: access.exp,
    deadline: access.auth_time + 30 * 86400,
    csrf: randomToken(),
  };
}
async function rotate(config: AuthConfig, session: Session) {
  const received = await tokens(config, {
    grant_type: 'refresh_token',
    refresh_token: session.refresh,
  });
  const claims = await accessClaims(config, received.access_token);
  if (claims.sub !== session.sub || !received.refresh_token)
    throw new InvalidGrant();
  return {
    ...session,
    access: received.access_token,
    refresh: received.refresh_token,
    expires: claims.exp,
  };
}
// Coalesce requests within one server. Cognito's configured rotation grace
// window handles requests reaching separate BFF instances at the same time.
const refreshing = new Map<string, Promise<Session>>();
export function freshSession(
  config: AuthConfig,
  session: Session,
): Promise<Session> {
  if (session.expires > nowSeconds() + 20) return Promise.resolve(session);
  const key = createHash('sha256').update(session.refresh).digest('hex');
  const current = refreshing.get(key);
  if (current) return current;
  const pending = rotate(config, session).finally(() => refreshing.delete(key));
  refreshing.set(key, pending);
  return pending;
}

// https://docs.aws.amazon.com/cognito/latest/developerguide/revocation-endpoint.html
export async function revoke(config: AuthConfig, refresh: string) {
  const response = await fetch(config.domain + '/oauth2/revoke', {
    method: 'POST',
    body: new URLSearchParams({ client_id: config.client, token: refresh }),
    redirect: 'error',
    cache: 'no-store',
    signal: timed(),
  });
  if (!response.ok) throw new Error('Revocation unavailable');
}
