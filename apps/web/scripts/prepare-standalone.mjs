import { cp } from 'node:fs/promises';

// Next.js leaves static assets separate for CDN deployments; keep them with the local server.
// https://nextjs.org/docs/app/api-reference/config/next-config-js/output
// Vercel serves static assets itself and produces no standalone server.
if (process.env.VERCEL) process.exit(0);

const runtime = '.next/standalone/apps/web';
await Promise.all([
  cp('.next/static', runtime + '/.next/static', { recursive: true }),
  cp('public', runtime + '/public', { recursive: true }),
]);
