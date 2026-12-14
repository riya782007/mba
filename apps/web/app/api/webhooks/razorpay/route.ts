import { authConfig } from '@/lib/auth/config';

const MAX_WEBHOOK_BYTES = 1048576;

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
  const body = Buffer.concat(chunks);
  const response = await fetch(authConfig().api + '/v1/webhooks/razorpay', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(9000),
    headers: {
      'content-type': 'application/json',
      'x-razorpay-signature': req.headers.get('x-razorpay-signature') ?? '',
      'x-razorpay-event-id': req.headers.get('x-razorpay-event-id') ?? '',
    },
    body,
  });
  return new Response(null, { status: response.status });
}
