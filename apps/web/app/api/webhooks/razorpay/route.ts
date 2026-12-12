import { authConfig } from '@/lib/auth/config';
export async function POST(req: Request) {
  const size = Number(req.headers.get('content-length'));
  if (!size || size > 1048576) return new Response(null, { status: 413 });
  const response = await fetch(authConfig().api + '/v1/webhooks/razorpay', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(9000),
    headers: {
      'content-type': 'application/json',
      'x-razorpay-signature': req.headers.get('x-razorpay-signature') ?? '',
      'x-razorpay-event-id': req.headers.get('x-razorpay-event-id') ?? '',
    },
    body: await req.arrayBuffer(),
  });
  return new Response(null, { status: response.status });
}
