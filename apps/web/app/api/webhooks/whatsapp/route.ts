import { authConfig } from '@/lib/auth/config';

// Meta's WhatsApp webhook for every connected shop, passed to the API as
// is: the API checks the subscribe token and Meta's signature.
const MAX_WEBHOOK_BYTES = 1048576;

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const pass = new URLSearchParams();
  for (const k of ['hub.mode', 'hub.verify_token', 'hub.challenge']) {
    const v = q.get(k);
    if (v !== null) pass.set(k, v);
  }
  const response = await fetch(
    authConfig().api + '/v1/webhooks/whatsapp?' + pass.toString(),
    { redirect: 'error', signal: AbortSignal.timeout(9000) },
  );
  if (!response.ok) return new Response(null, { status: response.status });
  return new Response(await response.text(), {
    headers: { 'content-type': 'text/plain' },
  });
}

export async function POST(req: Request) {
  const size = Number(req.headers.get('content-length'));
  if (Number.isFinite(size) && size > MAX_WEBHOOK_BYTES)
    return new Response(null, { status: 413 });
  if (!req.body) return new Response(null, { status: 400 });
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const part = await reader.read();
    if (part.done) break;
    total += part.value.byteLength;
    if (total > MAX_WEBHOOK_BYTES) {
      await reader.cancel();
      return new Response(null, { status: 413 });
    }
    chunks.push(part.value);
  }
  const response = await fetch(authConfig().api + '/v1/webhooks/whatsapp', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(9000),
    headers: {
      'content-type': 'application/json',
      'x-hub-signature-256': req.headers.get('x-hub-signature-256') ?? '',
    },
    body: Buffer.concat(chunks),
  });
  return new Response(null, { status: response.status });
}
