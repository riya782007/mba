import { storefrontCommand } from '@mba/contracts';
import { type NextRequest, NextResponse } from 'next/server';

import { site } from '../site';
const calls = new Map<string, number>();
let windowMinute = -1;
export async function POST(req: NextRequest) {
  const host = req.headers.get('host');
  const origin = req.headers.get('origin');
  if (
    !host ||
    !origin ||
    !['https://' + host, 'http://' + host].includes(origin) ||
    req.headers.get('content-type') !== 'application/json'
  )
    return new Response(null, { status: 403 });
  const minute = Math.floor(Date.now() / 60000);
  if (minute !== windowMinute) {
    windowMinute = minute;
    calls.clear();
  }
  const addr =
    req.headers.get('x-vercel-forwarded-for') ??
    req.headers.get('x-real-ip') ??
    'local';
  if ((calls.get(addr) ?? 0) >= 100 || calls.size > 20000)
    return new Response(null, { status: 429 });
  calls.set(addr, (calls.get(addr) ?? 0) + 1);
  const length = Number(req.headers.get('content-length'));
  if (!length || length > 32000) return new Response(null, { status: 413 });
  const input: unknown = await req.json().catch(() => null);
  const pass = '__Host-nej-trade';
  if (
    input &&
    typeof input === 'object' &&
    'pass' in input &&
    typeof input.pass === 'string' &&
    /^[\w-]{60,512}$/.test(input.pass)
  ) {
    const res = NextResponse.json({ ok: true });
    res.cookies.set(pass, input.pass, {
      httpOnly: true,
      secure: true,
      path: '/',
      sameSite: 'strict',
      maxAge: 1800,
    });
    return res;
  }
  const parsed = storefrontCommand.safeParse(input);
  if (!parsed.success) return new Response(null, { status: 400 });
  const result = await site(parsed.data, req.cookies.get(pass)?.value);
  return new Response(result.body, {
    status: result.status,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'private, no-store',
    },
  });
}
