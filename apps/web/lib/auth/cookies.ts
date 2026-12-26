import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

import type { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

export const sessionName = '__Host-mba-session';
export const csrfName = '__Host-mba-csrf';
export const flowName = '__Host-mba-flow';

export const sessionSchema = z.strictObject({
  access: z.string().min(1),
  refresh: z.string().min(1),
  sub: z.string().min(1),
  expires: z.number().int(),
  deadline: z.number().int(),
  csrf: z.string().min(32),
});
export type Session = z.infer<typeof sessionSchema>;
export const flowSchema = z.strictObject({
  state: z.string().min(32),
  nonce: z.string().min(32),
  verifier: z.string().min(43),
  returnTo: z.string(),
  started: z.number().int(),
  stepUp: z.boolean(),
  originalSub: z.string().nullable(),
});
export type Flow = z.infer<typeof flowSchema>;
const cookieOptions = {
  secure: true,
  httpOnly: true,
  sameSite: 'lax',
  path: '/',
} as const;
const chunkSize = 3000;
const maxChunks = 5;
const chunkName = (index: number) =>
  index ? sessionName + '-' + index : sessionName;

export const nowSeconds = () => Math.floor(Date.now() / 1000);
export const randomToken = () => randomBytes(32).toString('base64url');
export function matches(a: string | undefined, b: string | undefined) {
  if (!a || !b) return false;
  const left = Buffer.from(a),
    right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

// Cookie names are authenticated as associated data so envelopes cannot be
// transferred between the transient login and application session cookies.
function seal(key: Buffer, name: string, data: unknown) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(name));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(data), 'utf8'),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString(
    'base64url',
  );
}
function open<T>(
  key: Buffer,
  name: string,
  text: string,
  schema: z.ZodType<T>,
): T | null {
  try {
    const buf = Buffer.from(text, 'base64url');
    const decrypt = createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
    decrypt.setAAD(Buffer.from(name));
    decrypt.setAuthTag(buf.subarray(12, 28));
    return schema.parse(
      JSON.parse(
        Buffer.concat([
          decrypt.update(buf.subarray(28)),
          decrypt.final(),
        ]).toString('utf8'),
      ),
    );
  } catch {
    return null;
  }
}

// Sign-up with an emailed code, or a password reset, can take a while.
export const flowSeconds = 1800;
export function setFlow(res: NextResponse, key: Buffer, flow: Flow) {
  res.cookies.set(flowName, seal(key, flowName, flow), {
    ...cookieOptions,
    maxAge: flowSeconds,
  });
}
export function readFlow(req: NextRequest, key: Buffer) {
  const flow = open(
    key,
    flowName,
    req.cookies.get(flowName)?.value ?? '',
    flowSchema,
  );
  const age = flow ? nowSeconds() - flow.started : -1;
  return age >= 0 && age <= flowSeconds ? flow : null;
}
export function clearFlow(res: NextResponse) {
  res.cookies.set(flowName, '', { ...cookieOptions, maxAge: 0 });
}

export function readSession(req: NextRequest, key: Buffer) {
  const first = req.cookies.get(sessionName)?.value;
  if (!first || !/^[1-5]\./.test(first)) return null;
  const chunks = [first.slice(2)];
  for (let i = 1; i < Number(first[0]); i++) {
    const next = req.cookies.get(chunkName(i))?.value;
    if (!next) return null;
    chunks.push(next);
  }
  const session = open(key, sessionName, chunks.join(''), sessionSchema);
  return session && session.deadline > nowSeconds() ? session : null;
}
export function setSession(
  req: NextRequest,
  res: NextResponse,
  key: Buffer,
  session: Session,
) {
  const text = seal(key, sessionName, session);
  const count = Math.ceil(text.length / chunkSize);
  if (count > maxChunks) throw new Error('Session exceeds cookie budget');
  const maxAge = Math.max(0, session.deadline - nowSeconds());
  for (let i = 0; i < maxChunks; i++) {
    if (i < count) {
      const part = text.slice(i * chunkSize, (i + 1) * chunkSize);
      res.cookies.set(chunkName(i), (i === 0 ? count + '.' : '') + part, {
        ...cookieOptions,
        maxAge,
      });
    } else if (req.cookies.has(chunkName(i))) {
      res.cookies.set(chunkName(i), '', { ...cookieOptions, maxAge: 0 });
    }
  }
  res.cookies.set(csrfName, session.csrf, {
    ...cookieOptions,
    httpOnly: false,
    maxAge,
  });
}
export function clearSession(req: NextRequest, res: NextResponse) {
  for (let i = 0; i < maxChunks; i++) {
    if (i === 0 || req.cookies.has(chunkName(i)))
      res.cookies.set(chunkName(i), '', { ...cookieOptions, maxAge: 0 });
  }
  res.cookies.set(csrfName, '', {
    ...cookieOptions,
    httpOnly: false,
    maxAge: 0,
  });
  clearFlow(res);
}
export function validCsrf(req: NextRequest, origin: string, session: Session) {
  return (
    req.headers.get('origin') === origin &&
    matches(req.headers.get('x-csrf-token') ?? undefined, session.csrf) &&
    matches(req.cookies.get(csrfName)?.value, session.csrf)
  );
}
