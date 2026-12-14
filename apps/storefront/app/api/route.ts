import { storefrontCommand } from '@mba/contracts';
import { type NextRequest, NextResponse } from 'next/server';

import { site } from '../site';
const calls = new Map<string, number>();
let windowMinute = -1;
const MAX_BODY = 32768;

async function readJsonBody(req: NextRequest): Promise<unknown> {
  if (!req.body) return null;
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const part = await reader.read();
    if (part.done) break;
    total += part.value.byteLength;
    if (total > MAX_BODY) {
      await reader.cancel();
      return 'TOO_LARGE';
    }
    chunks.push(part.value);
  }
  if (!total) return null;
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    return null;
  }
}

export async function POST(req: NextRequest) {
  const host = req.headers.get('host');
  const origin = req.headers.get('origin');
  const contentType = req.headers.get('content-type') ?? '';
  if (
    !host ||
    !origin ||
    !['https://' + host, 'http://' + host].includes(origin) ||
    !contentType.toLowerCase().startsWith('application/json')
  )
    return new Response(null, { status: 403 });
  const length = Number(req.headers.get('content-length'));
  if (Number.isFinite(length) && length > MAX_BODY)
    return new Response(null, { status: 413 });
  const input = await readJsonBody(req);
  if (input === 'TOO_LARGE') return new Response(null, { status: 413 });
  const minute = Math.floor(Date.now() / 60000);
  if (minute !== windowMinute) {
    windowMinute = minute;
    calls.clear();
  }
  const addr =
    req.headers.get('x-vercel-forwarded-for') ??
    req.headers.get('x-real-ip') ??
    'local';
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
  const strict = ['checkout', 'confirm', 'track'].includes(parsed.data.action);
  const bucket = `${addr}:${strict ? 'pay' : 'read'}`;
  const limit = strict ? 20 : 100;
  if ((calls.get(bucket) ?? 0) >= limit || calls.size > 20000)
    return new Response(null, { status: 429 });
  calls.set(bucket, (calls.get(bucket) ?? 0) + 1);
  const result = await site(parsed.data, req.cookies.get(pass)?.value);
  return new Response(result.body, {
    status: result.status,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'private, no-store',
    },
  });
}
