import { defineConfig, devices } from '@playwright/test';

const baseURL = 'http://127.0.0.1:3100';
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
      use: { ...devices['Pixel 7'], defaultBrowserType: 'chromium' },
    },
  ],
  webServer: {
    command: 'pnpm start',
    env: { HOSTNAME: '127.0.0.1', PORT: '3100' },
    url: baseURL + '/health',
    reuseExistingServer: !process.env.CI,
  },
});
