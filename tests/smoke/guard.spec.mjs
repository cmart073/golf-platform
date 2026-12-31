// FL-39: strangers and made-up links get a refusal, never data.
import { test, expect } from '@playwright/test';
import { checkServer, call, seedOrg, watchErrors } from './helpers.mjs';

const STRANGER = 'zz-smoke-stranger@example.com';
// Refusals are logged by the page on purpose; only uncaught errors count here.
const ANY_CONSOLE = [/./];

test.beforeAll(checkServer);

test('a stranger at /admin sees no organization data', async ({ page }) => {
  const org = await seedOrg('guard');
  const api = await call('GET', '/api/admin/orgs', { as: STRANGER });
  expect([401, 403]).toContain(api.status);
  const errs = watchErrors(page, ANY_CONSOLE);
  await page.setExtraHTTPHeaders({ 'x-dev-email': STRANGER });
  await page.goto('/admin');
  await page.waitForLoadState('networkidle');
  await expect(page.getByText(org.name)).toHaveCount(0);
  errs.check();
});

test('a made-up scoring link shows Invalid Link', async ({ page }) => {
  const errs = watchErrors(page, ANY_CONSOLE);
  await page.goto(`/score/${'x'.repeat(32)}`);
  await expect(page.getByText('Invalid Link')).toBeVisible({ timeout: 15000 });
  await page.goto(`/match/${'y'.repeat(32)}`);
  await expect(page.getByText('Invalid Link')).toBeVisible({ timeout: 15000 });
  errs.check();
});

test('an unknown page shows the not-found screen', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/zz-smoke-no-such-page');
  await expect(page.getByRole('heading', { name: 'That one’s out of bounds' })).toBeVisible();
  errs.check();
});
