// FL-39: strangers and made-up links get a refusal, never data.
import { test, expect } from '@playwright/test';
import { checkServer, call, seedOrg, siteHeader, watchErrors } from './helpers.mjs';

const STRANGER = 'zz-smoke-stranger@example.com';
// Refusals are logged by the page on purpose; only uncaught errors count here.
const ANY_CONSOLE = [/./];

test.beforeAll(checkServer);

test('a stranger sees no organization data in either signed-in area', async ({ page }) => {
  const org = await seedOrg('guard');
  for (const api of ['/manage/api/orgs', '/owner/api/orgs']) {
    expect((await call('GET', api, { as: STRANGER })).status, api).toBe(403);
  }
  const errs = watchErrors(page, ANY_CONSOLE);
  await siteHeader(page, 'x-dev-email', STRANGER);
  for (const path of ['/manage', `/manage/org/${org.id}`, '/owner', `/owner/org/${org.id}`]) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    await expect(page.getByText(org.name)).toHaveCount(0);
  }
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
