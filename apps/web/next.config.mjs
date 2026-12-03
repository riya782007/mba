import { fileURLToPath } from 'node:url';
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./i18n/request.ts');
export default withNextIntl({
  async rewrites() {
    return [
      { source: '/', destination: '/en' },
      { source: '/account', destination: '/en/account' },
      { source: '/orgs', destination: '/en/orgs' },
    ];
  },
  // Docker images use the standalone server; Vercel builds its own output.
  ...(process.env.VERCEL ? {} : { output: 'standalone' }),
  outputFileTracingRoot: fileURLToPath(new URL('../..', import.meta.url)),
  transpilePackages: ['@mba/ui'],
  poweredByHeader: false,
  devIndicators: false,
  experimental: { cpus: 2 },
});
