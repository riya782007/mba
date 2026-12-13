export function GET() {
  return new Response('ok', {
    headers: { 'x-nej-storefront': 'ready', 'cache-control': 'no-store' },
  });
}
