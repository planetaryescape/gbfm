import { fileURLToPath, URL } from 'node:url'

import { defineConfig, devices } from '@playwright/test'

// Exercise the checked-out production build, with only disposable local API data.
export default defineConfig({
  testDir: '../e2e',
  testMatch: 'spotlight.spec.ts',
  timeout: 30_000,
  workers: 1,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  outputDir: '../test-results/spotlight',
  reporter: [['list'], ['html', { outputFolder: 'playwright-report/spotlight', open: 'never' }]],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://127.0.0.1:4175',
    colorScheme: 'dark',
    screenshot: 'on',
    video: { mode: 'on', size: { width: 1440, height: 900 } },
    trace: 'retain-on-failure',
    serviceWorkers: 'block',
  },
  webServer: [
    {
      command: 'bun run dev:e2e',
      cwd: fileURLToPath(new URL('../../server/', import.meta.url)),
      url: 'http://127.0.0.1:3013/health',
      timeout: 120_000,
      reuseExistingServer: false,
      env: {
        PORT: '3013',
        FRONTEND_URL: 'http://127.0.0.1:4175',
        BETTER_AUTH_URL: 'http://127.0.0.1:3013',
        BETTER_AUTH_SECRET: 'local-e2e-secret-at-least-32-characters',
      },
    },
    {
      command: 'bun scripts/effect-ui-workerd.ts --serve',
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      url: 'http://127.0.0.1:4175/about',
      timeout: 60_000,
      reuseExistingServer: false,
      env: { GBFM_FRONTEND_FIXTURE_BASE: 'http://127.0.0.1:3013' },
    },
  ],
})
