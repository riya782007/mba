import { z } from 'zod';

const problemSchema = z.object({
  code: z.string(),
  plan: z.string().optional(),
  organizations: z
    .array(z.object({ slug: z.string(), name: z.string() }))
    .optional(),
});

export class AccountRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly organizations: { slug: string; name: string }[] = [],
    readonly plan?: string,
  ) {
    super(code);
  }
}

export function loginUrl(stepUp = false) {
  const params = new URLSearchParams({
    returnTo: window.location.pathname + window.location.search,
  });
  if (stepUp) params.set('prompt', 'login');
  return '/auth/login?' + params.toString();
}

export async function accountResponse(
  path: string,
  method = 'GET',
  body?: unknown,
  key?: string,
): Promise<Response> {
  const headers = new Headers({ accept: 'application/json' });
  if (
    method === 'POST' &&
    (['/api/me/console', '/api/me/checkout'].includes(path) ||
      path.startsWith('/api/me/website/') ||
      path.startsWith('/api/me/catalogue/') ||
      path.startsWith('/api/me/labels/') ||
      path.startsWith('/api/me/billing/'))
  )
    headers.set('idempotency-key', key ?? crypto.randomUUID());
  if (method !== 'GET') {
    const csrf = document.cookie
      .split('; ')
      .find((cookie) => cookie.startsWith('__Host-mba-csrf='))
      ?.slice('__Host-mba-csrf='.length);
    if (csrf) headers.set('x-csrf-token', csrf);
  }
  if (body !== undefined) headers.set('content-type', 'application/json');
  const response = await fetch(path, {
    method,
    headers,
    cache: 'no-store',
    credentials: 'same-origin',
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  if (response.ok) return response;
  const parsed = problemSchema.safeParse(
    await response.json().catch(() => null),
  );
  const code = parsed.success ? parsed.data.code : 'REQUEST_FAILED';
  if (response.status === 401 && code !== 'STEP_UP_REQUIRED')
    window.location.assign(loginUrl());
  throw new AccountRequestError(
    response.status,
    code,
    parsed.success ? parsed.data.organizations : undefined,
    parsed.success ? parsed.data.plan : undefined,
  );
}

export async function accountRequest(
  path: string,
  method = 'GET',
  body?: unknown,
  key?: string,
): Promise<unknown> {
  const response = await accountResponse(path, method, body, key);
  return response.status === 204 ? null : response.json();
}
