import { hostName, type StorefrontCommand } from '@mba/contracts';
import { headers } from 'next/headers';
export async function site(command: StorefrontCommand, pass?: string) {
  const h = await headers();
  const host = hostName.safeParse(h.get('x-site-host'));
  const origin = process.env.API_ORIGIN,
    key = process.env.STOREFRONT_SERVICE_SECRET;
  if (!host.success || !origin || !key || key.length < 32)
    return Response.json({ code: 'NOT_FOUND' }, { status: 404 });
  return fetch(new URL('/v1/storefront', origin), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-site-host': host.data,
      'x-site-service': key,
      ...(pass ? { 'x-dealer-pass': pass } : {}),
    },
    body: JSON.stringify(command),
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  }).catch(() => Response.json({ code: 'UNAVAILABLE' }, { status: 503 }));
}
