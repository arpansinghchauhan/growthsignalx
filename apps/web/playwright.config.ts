import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  use: { baseURL: 'http://localhost:3100' },
  webServer: {
    command: 'pnpm exec next dev --port 3100',
    // Development only: there is no API to resolve the host, so force an edition.
    env: { EDITION_OVERRIDE: 'jaankar-bano', ADMIN_HOST: '127.0.0.1:3100' },
    url: 'http://localhost:3100',
    timeout: 180_000,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
