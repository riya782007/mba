import { type NextRequest, NextResponse } from 'next/server';

// Next reads the nonce from the request CSP and applies it to framework scripts.
// https://nextjs.org/docs/app/guides/content-security-policy
export function middleware(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const development = process.env.NODE_ENV === 'development';
  // The ERP's Connections card opens Meta's WhatsApp sign-up, which needs
  // Facebook's SDK, its frames and its API on that page only.
  const facebook = request.nextUrl.pathname.endsWith('/erp');
  const policy = [
    ...(facebook
      ? [
          "connect-src 'self' https://*.facebook.com",
          'frame-src https://*.facebook.com',
        ]
      : []),
    ...(request.nextUrl.pathname.endsWith('/labels')
      ? [
          "connect-src 'self' wss://localhost:8181 wss://localhost:8282 wss://localhost:8383 wss://localhost:8484 wss://localhost.qz.io:8181 wss://localhost.qz.io:8282 wss://localhost.qz.io:8383 wss://localhost.qz.io:8484",
        ]
      : []),
    "default-src 'self'",
    "script-src 'self' 'nonce-" +
      nonce +
      "'" +
      (facebook ? ' https://connect.facebook.net' : '') +
      (development ? " 'unsafe-eval'" : ''),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:" +
      (request.nextUrl.pathname.endsWith('/labels') ||
      request.nextUrl.pathname.endsWith('/catalogue')
        ? ' https://*.s3.ap-south-1.amazonaws.com'
        : ''),
    "font-src 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
  const headers = new Headers(request.headers);
  const path = request.nextUrl.pathname;
  const canonicalAccountRoute =
    path === '/website' ||
    path === '/dealer' ||
    path === '/catalogue' ||
    path === '/erp' ||
    path === '/billing' ||
    path === '/labels' ||
    path === '/console' ||
    path === '/plans' ||
    path === '/account' ||
    path === '/account/plan' ||
    path === '/terms' ||
    path === '/privacy' ||
    path === '/refunds' ||
    path === '/demo' ||
    path === '/overview' ||
    path === '/how-it-works' ||
    path === '/pricing' ||
    path === '/orgs' ||
    path.startsWith('/orgs/');
  const locale = canonicalAccountRoute
    ? request.cookies.get('mba-locale')?.value === 'hi'
      ? 'hi'
      : 'en'
    : path.split('/')[1] || 'en';
  headers.set('x-mba-locale', locale);
  headers.set('Content-Security-Policy', policy);
  const destination = request.nextUrl.clone();
  destination.pathname = '/' + locale + path;
  const response = canonicalAccountRoute
    ? NextResponse.rewrite(destination, { request: { headers } })
    : NextResponse.next({ request: { headers } });
  response.headers.set('Content-Security-Policy', policy);
  return response;
}

export const config = {
  matcher: [
    '/website',
    '/dealer',
    '/catalogue',
    '/erp',
    '/billing',
    '/labels',
    '/console',
    '/plans',
    '/',
    '/account',
    '/account/plan',
    '/terms',
    '/privacy',
    '/refunds',
    '/demo',
    '/overview',
    '/how-it-works',
    '/pricing',
    '/orgs',
    '/orgs/:path*',
    '/(en|hi)/:path*',
  ],
};
