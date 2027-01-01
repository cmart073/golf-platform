// FL-39 browser smoke test (local only). Run: npm run test:smoke
// Needs Chromium once: npx playwright install chromium
// and .dev.vars with ADMIN_AUTH_DISABLED=1 (same as test:e2e).
import { defineConfig, devices } from '@playwright/test';
import { SMOKE_BASE } from './tests/smoke/base.mjs';

const port = new URL(SMOKE_BASE).port || '8788';

export default defineConfig({
  testDir: 'tests/smoke',
  testMatch: '*.spec.mjs',
  timeout: 90000,
  retries: 0,
  workers: 3, // the offline tests run side by side; the rest one at a time
  reporter: [['list']],
  outputDir: 'test-results',
  use: {
    baseURL: SMOKE_BASE,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'phone', use: { ...devices['Pixel 7'] }, testMatch: ['look.spec.mjs', 'strokes.spec.mjs', 'games-guy.spec.mjs', 'games-guy2.spec.mjs', 'games-guy3.spec.mjs', 'games.spec.mjs', 'trip.spec.mjs'], workers: 3 }],
  webServer: {
    command: `npm run migrate:local && npm run build && npx wrangler pages dev dist --port ${port}`,
    url: SMOKE_BASE,
    reuseExistingServer: true,
    timeout: 180000,
  },
});
