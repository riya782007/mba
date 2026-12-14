import { randomBytes } from 'node:crypto';

import { defineConfig, devices } from '@playwright/test';

const baseURL = 'http://localhost:3100';
export default defineConfig({
  testDir: './e2e',
  workers: 2,
  use: {
    baseURL,
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    },
  },
  projects: [
    {
      name: 'desktop',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 1000 },
      },
    },
    {
      name: 'mobile',
      use: {
        ...devices['Pixel 7'],
        viewport: { width: 375, height: 812 },
        defaultBrowserType: 'chromium',
      },
    },
  ],
  webServer: [
    {
      command:
        'pnpm --filter @mba/storefront exec next start --hostname 127.0.0.1 --port 3102',
      env: {
        API_ORIGIN: 'http://127.0.0.1:3101',
        WEB_ORIGIN: baseURL,
        STOREFRONT_SERVICE_SECRET: 'loopback-only-storefront-test-service',
      },
      url: 'http://127.0.0.1:3102/site-health',
      reuseExistingServer: false,
    },
    {
      command: 'node e2e/fixtures/identity-server.mjs',
      url: 'http://127.0.0.1:3101/health',
      reuseExistingServer: false,
    },
    {
      command: 'pnpm start',
      env: {
        HOSTNAME: '127.0.0.1',
        PORT: '3100',
        WEB_ORIGIN: baseURL,
        API_ORIGIN: 'http://127.0.0.1:3101',
        COGNITO_DOMAIN: 'http://127.0.0.1:3101',
        COGNITO_USER_POOL_ID: 'ap-south-1_Test',
        COGNITO_CLIENT_ID: 'mba-browser-test',
        COGNITO_TEST_ISSUER: 'http://127.0.0.1:3101',
        SESSION_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
      },
      url: baseURL + '/health',
      reuseExistingServer: false,
    },
  ],
});
