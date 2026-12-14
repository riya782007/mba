import { type NextRequest, NextResponse } from 'next/server';
export function middleware(req: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const headers = new Headers(req.headers);
  headers.delete('x-forwarded-host');
  const host = (headers.get('host') ?? '').toLowerCase().replace(/:\d+$/, '');
  headers.set('x-site-host', host);
  const csp = [
    "default-src 'self'",
    "script-src 'self' 'nonce-" +
      nonce +
      "' https://checkout.razorpay.com" +
      (process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''),
    "style-src 'self' 'unsafe-inline'",
    "connect-src 'self' https://*.razorpay.com",
    'frame-src https://*.razorpay.com https://www.youtube-nocookie.com',
    "img-src 'self' data: https://*.s3.ap-south-1.amazonaws.com https://*.r2.cloudflarestorage.com",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
  ].join('; ');
  headers.set('content-security-policy', csp);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set('content-security-policy', csp);
  res.headers.set('referrer-policy', 'no-referrer');
  res.headers.set('cache-control', 'private, no-store');
  res.headers.set('x-content-type-options', 'nosniff');
  return res;
}
export const config = { matcher: ['/((?!_next/|site-health).*)'] };
