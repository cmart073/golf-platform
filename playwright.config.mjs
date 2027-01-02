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
  projects: [
    { name: 'phone', use: { ...devices['Pixel 7'] }, testIgnore: ['league.spec.mjs', 'guard.spec.mjs', 'areas.spec.mjs', 'offline.spec.mjs', 'release.spec.mjs', 'tap.spec.mjs', 'event-page.spec.mjs', 'door.spec.mjs', 'new-event.spec.mjs', 'partners.spec.mjs', 'launch-bugs.spec.mjs', 'check93.spec.mjs', 'check100.spec.mjs', 'check101.spec.mjs', 'check103.spec.mjs', 'check107.spec.mjs'], workers: 1 },
    { name: 'desktop', use: { ...devices['Desktop Chrome'] }, testMatch: ['league.spec.mjs', 'guard.spec.mjs', 'areas.spec.mjs'], workers: 1 },
    // FL-84: scoring with no signal. Every test makes its own round.
    { name: 'offline', use: { ...devices['Pixel 7'] }, testMatch: ['offline.spec.mjs', 'release.spec.mjs', 'tap.spec.mjs', 'event-page.spec.mjs', 'door.spec.mjs', 'new-event.spec.mjs', 'partners.spec.mjs', 'launch-bugs.spec.mjs', 'check93.spec.mjs', 'check100.spec.mjs', 'check101.spec.mjs', 'check103.spec.mjs', 'check107.spec.mjs'], fullyParallel: true },
  ],
  webServer: {
    command: `npm run migrate:local && npm run build && npx wrangler pages dev dist --port ${port}`,
    url: SMOKE_BASE,
    reuseExistingServer: true,
    timeout: 180000,
  },
});
