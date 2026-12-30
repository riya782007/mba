import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

import { type AuthConfig, authConfig } from './config';
import {
  clearFlow,
  clearSession,
  type Flow,
  matches,
  nowSeconds,
  randomToken,
  readFlow,
  readSession,
  type Session,
  setFlow,
  setSession,
  validCsrf,
} from './cookies';
import {
  authorizeUrl,
  exchange,
  freshSession,
  hostedLogout,
  InvalidGrant,
  revoke,
  safeReturnTo,
} from './provider';

const privateHeaders = {
  'cache-control': 'no-store, private',
  'referrer-policy': 'no-referrer',
};
function problem(status: number, code: string) {
  return NextResponse.json(
    { type: 'about:blank', title: code, status, code },
    {
      status,
      headers: {
        ...privateHeaders,
        'content-type': 'application/problem+json',
      },
    },
  );
}
// The sign-in pages are browser navigations: show a page, not JSON.
const retryName = '__Host-mba-auth-retry';
function page(status: number, req: NextRequest, returnTo = '/') {
  const hindi = req.cookies.get('mba-locale')?.value === 'hi';
  const text = hindi
    ? {
        title: 'साइन इन पूरा नहीं हुआ',
        body: 'आपका खाता सुरक्षित है। कृपया फिर से साइन इन करें।',
        button: 'फिर से साइन इन करें',
      }
    : {
        title: 'Sign-in did not finish',
        body: 'Your account is safe. Please sign in again to continue.',
        button: 'Sign in again',
      };
  const href =
    '/auth/login?returnTo=' +
    encodeURIComponent(returnTo.startsWith('/') ? returnTo : '/');
  const esc = (v: string) =>
    v.replace(
      /[&<>"]/g,
      (c) =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[
          c
        ] as string,
    );
  const html = `<!doctype html><html lang="${hindi ? 'hi' : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Newvora</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,sans-serif;background:#f4f2e7;color:#202b23}main{max-width:380px;margin:24px;padding:32px;background:#fff;border-radius:16px;box-shadow:0 8px 30px rgba(32,43,35,.12)}h1{font-size:22px;margin:0 0 8px}p{margin:0 0 24px;line-height:1.5;color:#4a5a4e}a{display:block;text-align:center;padding:12px;border-radius:10px;background:#202b23;color:#f4f2e7;text-decoration:none;font-weight:600}small{display:block;margin-top:16px;color:#6b776e}</style></head><body><main><h1>${esc(text.title)}</h1><p>${esc(text.body)}</p><a href="${esc(href)}">${esc(text.button)}</a><small>Newvora · riya@newvora.in</small></main></body></html>`;
  const res = new NextResponse(html, {
    status,
    headers: { ...privateHeaders, 'content-type': 'text/html; charset=utf-8' },
  });
  res.cookies.set(retryName, '', {
    secure: true,
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
  return res;
}
function redirect(url: string | URL) {
  return NextResponse.redirect(url, { status: 303, headers: privateHeaders });
}

function api(
  config: AuthConfig,
  path: string,
  access: string,
  method: string,
  req: NextRequest,
  body?: string,
) {
  return fetch(config.api + '/v1/me' + path, {
    method,
    body,
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(
      // Give the API time to return drafts even after a slow first reader.
      path.startsWith('/labels/')
        ? 95000
        : path.startsWith('/erp/')
          ? 20000
          : path.startsWith('/website/') || path.startsWith('/catalogue/')
            ? 60000
            : 10000,
    ),
    // The API determines the network peer. Never relay a browser-supplied forwarding chain.
    headers: {
      authorization: 'Bearer ' + access,
      ...(method === 'POST' &&
        (path === '/console' ||
          path === '/checkout' ||
          path.startsWith('/website/') ||
          path.startsWith('/catalogue/') ||
          path.startsWith('/billing/') ||
          path.startsWith('/labels/')) && {
          'idempotency-key': req.headers.get('idempotency-key') ?? '',
        }),
      ...(body !== undefined && { 'content-type': 'application/json' }),
      'user-agent': (req.headers.get('user-agent') ?? 'MBA').slice(0, 500),
    },
  });
}

const preferences = z.object({
  locale: z.enum(['en-IN', 'hi-IN']),
  theme: z.enum(['light', 'dark']),
});
function applyPreferences(res: NextResponse, payload: unknown) {
  const profile = preferences.safeParse(payload);
  if (!profile.success) return;
  const options = {
    path: '/',
    secure: true,
    sameSite: 'lax' as const,
    maxAge: 365 * 86400,
  };
  res.cookies.set(
    'mba-locale',
    profile.data.locale === 'hi-IN' ? 'hi' : 'en',
    options,
  );
  res.cookies.set('mba-theme', profile.data.theme, options);
}

export function login(req: NextRequest) {
  try {
    const config = authConfig();
    const flow: Flow = {
      state: randomToken(),
      nonce: randomToken(),
      verifier: randomToken(),
      started: nowSeconds(),
      stepUp: req.nextUrl.searchParams.get('prompt') === 'login',
      originalSub: readSession(req, config.key)?.sub ?? null,
      returnTo: safeReturnTo(
        req.nextUrl.searchParams.get('returnTo'),
        config.web,
      ),
    };
    const join = req.nextUrl.searchParams.get('signup') === '1' && !flow.stepUp;
    if (join && flow.originalSub) return redirect(config.web + flow.returnTo);
    // Cognito's hosted sign-up uses the same authorization-code challenge,
    // state and callback as sign-in. Never create a shop on a GET.
    const destination = authorizeUrl(config, flow);
    if (join) destination.pathname = '/signup';
    const res = redirect(destination);
    setFlow(res, config.key, flow);
    return res;
  } catch {
    return problem(503, 'AUTH_UNAVAILABLE');
  }
}
export async function callback(req: NextRequest) {
  try {
    const config = authConfig();
    const flow = readFlow(req, config.key);
    const params = req.nextUrl.searchParams;
    const returnTo = flow?.returnTo ?? '/';
    if (params.has('error')) return page(400, req, returnTo);
    if (
      !flow ||
      params.getAll('state').length !== 1 ||
      !matches(params.get('state') ?? undefined, flow.state) ||
      params.getAll('code').length !== 1
    ) {
      // A sign-in that outlived its cookie, or was started in another tab
      // or on another address. Start again once: the login service still
      // knows the person, so they come straight back signed in. The stale
      // code is never used.
      if (req.cookies.get(retryName)?.value) return page(400, req, returnTo);
      const res = redirect(
        config.web +
          '/auth/login?returnTo=' +
          encodeURIComponent(safeReturnTo(returnTo, config.web)),
      );
      res.cookies.set(retryName, '1', {
        secure: true,
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        maxAge: 120,
      });
      return res;
    }
    const code = params.get('code');
    if (!code || code.length > 4096) return page(400, req, returnTo);
    const session = await exchange(config, code, flow);
    const response = await api(
      config,
      '/bootstrap',
      session.access,
      'POST',
      req,
      JSON.stringify({ stepUp: flow.stepUp }),
    );
    if (!response.ok) {
      await revoke(config, session.refresh).catch(() => undefined);
      return page(response.status < 500 ? 401 : 503, req, flow.returnTo);
    }
    const profile: unknown = await response.json();
    const res = redirect(config.web + safeReturnTo(flow.returnTo, config.web));
    setSession(req, res, config.key, session);
    applyPreferences(res, profile);
    clearFlow(res);
    res.cookies.set(retryName, '', {
      secure: true,
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 0,
    });
    return res;
  } catch (error) {
    return page(error instanceof InvalidGrant ? 401 : 503, req);
  }
}

function expired(req: NextRequest) {
  const res = problem(401, 'LOGIN_REQUIRED');
  clearSession(req, res);
  return res;
}

export async function logout(req: NextRequest) {
  try {
    const config = authConfig();
    const before = readSession(req, config.key);
    if (!before) return problem(401, 'LOGIN_REQUIRED');
    if (!validCsrf(req, config.web, before))
      return problem(403, 'CSRF_INVALID');
    let session = before;
    try {
      session = await freshSession(config, before);
    } catch (error) {
      if (!(error instanceof InvalidGrant)) throw error;
    }
    // Attempt the event before revocation. An audit service outage must not
    // leave an unwanted refresh token usable.
    const event = await api(
      config,
      '/sign-out',
      session.access,
      'POST',
      req,
    ).catch(() => null);
    if (!event?.ok)
      console.warn('Account sign-out event could not be recorded');
    try {
      await revoke(config, session.refresh);
    } catch {
      const failed = problem(503, 'LOGOUT_UNAVAILABLE');
      if (session !== before) setSession(req, failed, config.key, session);
      return failed;
    }
    const res = NextResponse.json(
      { logoutUrl: hostedLogout(config) },
      { headers: privateHeaders },
    );
    clearSession(req, res);
    return res;
  } catch {
    return problem(503, 'LOGOUT_UNAVAILABLE');
  }
}
function supported(method: string, path: string) {
  if (
    /^\/(?:labels|billing|catalogue|website|erp|team)\/[0-9a-f-]{36}$/i.test(
      path,
    )
  )
    return method === 'POST';
  if (path === '/console') return method === 'GET' || method === 'POST';
  if (['/website-tickets', '/dealer', '/invites'].includes(path))
    return method === 'POST';
  if (path === '/checkout') return method === 'POST';
  if (path === '/organizations') return method === 'POST';
  if (path === '/access') return method === 'GET';
  if (/^\/plan\/[0-9a-f-]{36}$/i.test(path)) return method === 'GET';
  if (path === '/shop') return method === 'GET' || method === 'POST';
  if (!path) return ['GET', 'PATCH', 'DELETE'].includes(method);
  if (method === 'GET') return path === '/passkeys';
  if (method === 'POST')
    return [
      '/global-sign-out',
      '/passkeys/start',
      '/passkeys/complete',
    ].includes(path);
  return (
    method === 'DELETE' && /^\/passkeys\/[A-Za-z0-9_-]{1,4096}$/.test(path)
  );
}

class BodyTooLarge extends Error {}
async function requestBody(req: NextRequest) {
  if (!req.body) return undefined;
  const input = req.body.getReader(),
    parts: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const part = await input.read();
    if (part.done) break;
    length += part.value.byteLength;
    if (length > 1048576) {
      await input.cancel();
      throw new BodyTooLarge();
    }
    parts.push(part.value);
  }
  return Buffer.concat(parts).toString('utf8');
}
export async function account(
  req: NextRequest,
  ctx: { params: Promise<{ path?: string[] }> },
) {
  try {
    const path =
      (await ctx.params).path
        ?.map((p) => '/' + encodeURIComponent(p))
        .join('') ?? '';
    if (!supported(req.method, path)) return problem(404, 'NOT_FOUND');
    const config = authConfig(),
      before = readSession(req, config.key);
    if (!before) return problem(401, 'LOGIN_REQUIRED');
    if (req.method !== 'GET' && !validCsrf(req, config.web, before))
      return problem(403, 'CSRF_INVALID');
    const body = req.method === 'GET' ? undefined : await requestBody(req);
    let session: Session;
    try {
      session = await freshSession(config, before);
    } catch (error) {
      if (error instanceof InvalidGrant) return expired(req);
      throw error;
    }
    let response: Response;
    let payload: unknown;
    let emptyResponse: boolean;
    try {
      response = await api(config, path, session.access, req.method, req, body);
      const acceptedDeletion =
        !path && req.method === 'DELETE' && response.status === 202;
      emptyResponse = response.status === 204 || acceptedDeletion;
      payload = emptyResponse ? null : await response.json();
    } catch {
      const failed = problem(503, 'ACCOUNT_UNAVAILABLE');
      if (session !== before) setSession(req, failed, config.key, session);
      return failed;
    }
    const res = emptyResponse
      ? new NextResponse(null, {
          status: response.status,
          headers: privateHeaders,
        })
      : NextResponse.json(payload, {
          status: response.status,
          headers: {
            ...privateHeaders,
            ...(!response.ok && {
              'content-type': 'application/problem+json',
            }),
          },
        });
    if (
      response.ok &&
      ((!path && req.method === 'DELETE') || path === '/global-sign-out')
    ) {
      clearSession(req, res);
      res.headers.set('x-mba-logout-url', hostedLogout(config));
    } else {
      if (session !== before) setSession(req, res, config.key, session);
      if (response.ok && req.method === 'PATCH' && !path)
        applyPreferences(res, payload);
    }
    return res;
  } catch (error) {
    return error instanceof BodyTooLarge
      ? problem(413, 'BODY_TOO_LARGE')
      : problem(503, 'ACCOUNT_UNAVAILABLE');
  }
}
