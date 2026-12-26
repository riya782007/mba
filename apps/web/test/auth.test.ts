import { createHash, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';

import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { NextRequest, NextResponse } from 'next/server';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { authConfig } from '../lib/auth/config';
import {
  csrfName,
  flowName,
  nowSeconds,
  randomToken,
  readSession,
  sessionName,
  setSession,
} from '../lib/auth/cookies';
import { account, callback, login, logout } from '../lib/auth/handlers';
import { safeReturnTo } from '../lib/auth/provider';

const web = 'http://localhost:3100';
const profile = { locale: 'hi-IN', theme: 'light' };
const subject = '563f40cd-8ff5-436b-9af1-34d4ffe18e0e';
let server: Server;
let origin: string;
let nonce: string,
  challenge: string,
  codeUsed: boolean,
  revoked: boolean,
  rejectGrant: boolean,
  accessTTL: number,
  accessSub: string,
  signoutFailure: boolean;
let tokenCalls = 0,
  apiCalls = 0,
  refreshes = 0;
let auditForwardedHeader: string | undefined;
function request(
  path: string,
  cookies?: NextResponse,
  method = 'GET',
  headers: Record<string, string> = {},
) {
  const cookie = cookies?.cookies
    .getAll()
    .filter((c) => c.maxAge !== 0)
    .map((c) => c.name + '=' + c.value)
    .join('; ');
  return new NextRequest(web + path, {
    method,
    headers: { ...(cookie && { cookie }), ...headers },
  });
}
function cookieToken(res: NextResponse) {
  const token = res.cookies.get(csrfName)?.value;
  if (!token) throw new Error('Expected CSRF cookie');
  return token;
}
function loginRequest(queries = '') {
  const start = login(request('/auth/login' + queries));
  const provider = new URL(start.headers.get('location') ?? '');
  nonce = provider.searchParams.get('nonce') ?? '';
  challenge = provider.searchParams.get('code_challenge') ?? '';
  return {
    start,
    provider,
    url:
      '/auth/callback?code=single-use&state=' +
      provider.searchParams.get('state'),
  };
}
async function signIn() {
  const flow = loginRequest();
  const signed = await callback(request(flow.url, flow.start));
  expect(signed.status).toBe(303);
  return signed;
}
const me = { params: Promise.resolve({}) };

beforeAll(async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = {
    ...(await exportJWK(publicKey)),
    kid: 'test',
    alg: 'RS256',
    use: 'sig',
  };
  server = createServer((req, res) => {
    const serve = async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = Buffer.concat(chunks).toString();
      const form = new URLSearchParams(body);
      res.setHeader('content-type', 'application/json');
      if (req.url === '/pool/.well-known/jwks.json')
        return res.end(JSON.stringify({ keys: [jwk] }));
      if (req.url === '/oauth2/token') {
        tokenCalls++;
        const isRefresh = form.get('grant_type') === 'refresh_token';
        if (
          rejectGrant ||
          (isRefresh && revoked) ||
          (!isRefresh &&
            (codeUsed ||
              form.get('code') !== 'single-use' ||
              createHash('sha256')
                .update(form.get('code_verifier') ?? '')
                .digest('base64url') !== challenge))
        ) {
          res.statusCode = 400;
          return res.end(JSON.stringify({ error: 'invalid_grant' }));
        }
        if (isRefresh) refreshes++;
        else codeUsed = true;
        const jwt = async (
          claims: Record<string, unknown>,
          sub: string,
          exp: number,
        ) =>
          new SignJWT(claims)
            .setProtectedHeader({ alg: 'RS256', kid: 'test' })
            .setIssuer(origin + '/pool')
            .setSubject(sub)
            .setIssuedAt()
            .setExpirationTime(nowSeconds() + exp)
            .sign(privateKey);
        const access = await jwt(
          { client_id: 'client', token_use: 'access', auth_time: nowSeconds() },
          accessSub,
          isRefresh ? 900 : accessTTL,
        );
        const id = await jwt(
          { aud: 'client', token_use: 'id', nonce },
          subject,
          900,
        );
        return res.end(
          JSON.stringify({
            token_type: 'Bearer',
            access_token: access,
            id_token: id,
            refresh_token: isRefresh ? 'rotated' : 'initial',
          }),
        );
      }
      if (req.url === '/oauth2/revoke') {
        revoked = true;
        return res.end('{}');
      }
      if (req.url?.startsWith('/v1/me')) {
        apiCalls++;
        auditForwardedHeader = req.headers['x-forwarded-for']?.toString();
        if (req.url === '/v1/me' && req.method === 'DELETE') {
          res.statusCode = 202;
          return res.end();
        }
        if (req.url === '/v1/me/sign-out' && signoutFailure)
          res.statusCode = 503;
        return res.end(JSON.stringify(profile));
      }
      res.statusCode = 404;
      return res.end('{}');
    };
    void serve().catch(() => {
      res.statusCode = 500;
      res.end('{}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const bound = server.address();
  if (!bound || typeof bound === 'string') throw new Error('Missing test port');
  origin = 'http://127.0.0.1:' + bound.port;
  for (const [key, value] of Object.entries({
    WEB_ORIGIN: web,
    API_ORIGIN: origin,
    COGNITO_DOMAIN: origin,
    COGNITO_CLIENT_ID: 'client',
    COGNITO_USER_POOL_ID: 'ap-south-1_Test',
    COGNITO_TEST_ISSUER: origin + '/pool',
    SESSION_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
  }))
    vi.stubEnv(key, value);
});
beforeEach(() => {
  codeUsed = false;
  revoked = false;
  rejectGrant = false;
  accessTTL = 900;
  accessSub = subject;
  signoutFailure = false;
  tokenCalls = 0;
  apiCalls = 0;
  refreshes = 0;
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
});

describe('Cognito managed login and BFF', () => {
  it('binds an expiring server-only PKCE verifier to returned state and requires its one-time authorization code', async () => {
    const flow = loginRequest('?returnTo=/account');
    expect(flow.provider.searchParams.get('code_challenge_method')).toBe(
      'S256',
    );
    expect(flow.start.cookies.get(flowName)).toMatchObject({
      secure: true,
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 1800,
    });
    // A stale or mismatched sign-in starts again once, without using the code.
    const stale = await callback(
      request('/auth/callback?state=wrong&code=single-use', flow.start),
    );
    expect(stale.status).toBe(303);
    expect(stale.headers.get('location')).toBe(
      web + '/auth/login?returnTo=%2Faccount',
    );
    expect(stale.cookies.get('__Host-mba-auth-retry')?.value).toBe('1');
    // A second failure shows a page to sign in again, never a loop or JSON.
    const again = await callback(
      new NextRequest(web + '/auth/callback?state=wrong&code=single-use', {
        headers: { cookie: '__Host-mba-auth-retry=1' },
      }),
    );
    expect(again.status).toBe(400);
    expect(again.headers.get('content-type')).toContain('text/html');
    expect(await again.text()).toContain('Sign in again');
    expect(tokenCalls).toBe(0);
    const signed = await callback(request(flow.url, flow.start));
    expect(signed.headers.get('location')).toBe(web + '/account');
    expect(signed.cookies.get(sessionName)).toMatchObject({
      secure: true,
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
    });
    expect(signed.cookies.get(flowName)?.maxAge).toBe(0);
    expect(signed.cookies.get('mba-locale')?.value).toBe('hi');
    expect(signed.cookies.get('mba-theme')?.value).toBe('light');
    const replay = await callback(request(flow.url, flow.start));
    expect(replay.status).toBe(401);
    expect(apiCalls).toBe(1);
  });
  it('rejects a validly signed ID token with a different nonce or subject', async () => {
    for (const mismatch of ['nonce', 'sub']) {
      codeUsed = false;
      const flow = loginRequest();
      if (mismatch === 'nonce') nonce = 'different';
      else accessSub = 'another-subject';
      const res = await callback(request(flow.url, flow.start));
      expect(res.status).toBe(401);
      expect(res.cookies.has(sessionName)).toBe(false);
    }
    expect(apiCalls).toBe(0);
  });
  it('requires both the matching CSRF values and exact origin before proxying a mutation', async () => {
    const session = await signIn(),
      token = cookieToken(session);
    const invalidHeaders: Record<string, string>[] = [
      { origin: web },
      { origin: 'https://outside.example', 'x-csrf-token': token },
      { origin: web, 'x-csrf-token': 'wrong' },
    ];
    for (const headers of invalidHeaders) {
      const res = await account(
        request('/api/me', session, 'PATCH', headers),
        me,
      );
      expect(res.status).toBe(403);
    }
    expect(apiCalls).toBe(1);
    const updated = await account(
      request('/api/me', session, 'PATCH', {
        origin: web,
        'x-csrf-token': token,
        'x-forwarded-for': '192.0.2.1',
      }),
      me,
    );
    expect(updated.status).toBe(200);
    expect(auditForwardedHeader).toBeUndefined();
  });
  it('refreshes a near-expiry session, stores the replacement and clears cookies on invalid_grant', async () => {
    accessTTL = 5;
    const session = await signIn();
    const updated = await account(request('/api/me', session), me);
    expect(updated.status).toBe(200);
    expect(refreshes).toBe(1);
    expect(
      readSession(request('/account', updated), authConfig().key)?.refresh,
    ).toBe('rotated');
    rejectGrant = true;
    const rejected = await account(request('/api/me', session), me);
    expect(rejected.status).toBe(401);
    expect(rejected.cookies.get(sessionName)?.maxAge).toBe(0);
  });
  it('clears the browser session after an accepted directory deletion with an empty body', async () => {
    const session = await signIn();
    const res = await account(
      request('/api/me', session, 'DELETE', {
        origin: web,
        'x-csrf-token': cookieToken(session),
      }),
      me,
    );
    expect(res.status).toBe(202);
    expect(await res.text()).toBe('');
    expect(res.cookies.get(sessionName)?.maxAge).toBe(0);
    expect(res.headers.get('x-mba-logout-url')).toContain('/logout?');
  });
  it('revokes refresh on sign-out even if the audit API is unavailable', async () => {
    accessTTL = 5;
    const session = await signIn();
    signoutFailure = true;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const res = await logout(
        request('/auth/logout', session, 'POST', {
          origin: web,
          'x-csrf-token': cookieToken(session),
        }),
      );
      expect(res.status).toBe(200);
      expect(revoked).toBe(true);
      expect(res.cookies.get(csrfName)?.maxAge).toBe(0);
      expect((await account(request('/api/me', session), me)).status).toBe(401);
    } finally {
      warn.mockRestore();
    }
  });
  it('rejects untrusted return destinations and accepts a local confirmation path', () => {
    for (const path of [
      'https://outside.example',
      '//outside.example/account',
      '/\\outside.example/account',
      '/auth/logout',
    ]) {
      expect(safeReturnTo(path, web)).toBe('/orgs');
    }
    expect(safeReturnTo('/account?confirm=delete', web)).toBe(
      '/account?confirm=delete',
    );
    expect(safeReturnTo('/orgs/kesar-jewels?welcome=1', web)).toBe(
      '/orgs/kesar-jewels?welcome=1',
    );
    expect(safeReturnTo('/orgs/INVALID_SLUG', web)).toBe('/orgs');
  });
  it('requires CSRF and proxies POST /api/me/organizations to the API', async () => {
    const session = await signIn(),
      token = cookieToken(session);
    const orgParams = { params: Promise.resolve({ path: ['organizations'] }) };
    const blocked = await account(
      request('/api/me/organizations', session, 'POST', { origin: web }),
      orgParams,
    );
    expect(blocked.status).toBe(403);
    const created = await account(
      request('/api/me/organizations', session, 'POST', {
        origin: web,
        'x-csrf-token': token,
      }),
      orgParams,
    );
    expect(created.status).toBe(200);
    expect(apiCalls).toBe(2);
  });
  it('authenticates multipart cookies and keeps each part below the browser cookie limit', () => {
    const config = authConfig(),
      req = request('/account'),
      res = new NextResponse();
    const original = {
      access: randomBytes(1800).toString('base64url'),
      refresh: randomBytes(2000).toString('base64url'),
      csrf: randomToken(),
      expires: nowSeconds() + 600,
      deadline: nowSeconds() + 1000,
      sub: subject,
    };
    setSession(req, res, config.key, original);
    const pieces = res.cookies
      .getAll()
      .filter((c) => c.name.startsWith(sessionName));
    expect(pieces.length).toBeGreaterThan(1);
    expect(
      pieces.every(
        (c) => c.value.length + c.name.length < 3500 && c.httpOnly && c.secure,
      ),
    ).toBe(true);
    expect(readSession(request('/account', res), config.key)).toEqual(original);
    res.cookies.set(sessionName + '-1', 'corrupted');
    expect(readSession(request('/account', res), config.key)).toBeNull();
  });
  it('trims auth env values and derives WEB_ORIGIN from Vercel preview branch URL when unset', () => {
    vi.stubEnv('WEB_ORIGIN', '  https://mba-web.example.com \n');
    vi.stubEnv('API_ORIGIN', ' https://mba-api.example.com ');
    vi.stubEnv('COGNITO_DOMAIN', ' https://auth.example.com\n');
    vi.stubEnv('COGNITO_CLIENT_ID', ' client-id \n');
    vi.stubEnv('COGNITO_USER_POOL_ID', ' ap-south-1_Pool123 ');
    vi.stubEnv('COGNITO_TEST_ISSUER', '');
    expect(authConfig()).toMatchObject({
      web: 'https://mba-web.example.com',
      api: 'https://mba-api.example.com',
      domain: 'https://auth.example.com',
      client: 'client-id',
      issuer: 'https://cognito-idp.ap-south-1.amazonaws.com/ap-south-1_Pool123',
    });

    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv(
      'VERCEL_BRANCH_URL',
      'mba-web-git-feat-organization-onboarding-rungnna.vercel.app',
    );
    expect(authConfig().web).toBe('https://mba-web.example.com');

    vi.stubEnv('WEB_ORIGIN', '');
    expect(authConfig().web).toBe(
      'https://mba-web-git-feat-organization-onboarding-rungnna.vercel.app',
    );

    vi.stubEnv('VERCEL_ENV', 'production');
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(() => authConfig()).toThrow(
        'Authentication configuration unavailable',
      );
      expect(errorLog).toHaveBeenCalledWith(
        'Auth configuration invalid:',
        'WEB_ORIGIN',
      );
      expect(JSON.stringify(errorLog.mock.calls)).not.toContain(
        process.env.SESSION_ENCRYPTION_KEY ?? '',
      );
    } finally {
      errorLog.mockRestore();
      vi.unstubAllEnvs();
      for (const [key, value] of Object.entries({
        WEB_ORIGIN: web,
        API_ORIGIN: origin,
        COGNITO_DOMAIN: origin,
        COGNITO_CLIENT_ID: 'client',
        COGNITO_USER_POOL_ID: 'ap-south-1_Test',
        COGNITO_TEST_ISSUER: origin + '/pool',
        SESSION_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
      }))
        vi.stubEnv(key, value);
    }
  });
});
