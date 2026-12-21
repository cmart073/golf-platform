// FL-39: a Free group starts from the home page with no email, keeps its
// code, sees the 72-hour line, and the upgrade panel opens.
import { test, expect } from '@playwright/test';
import { RUN, testIp, checkServer, call, must, cleanup, trackEvent, watchErrors, siteHeader } from './helpers.mjs';

test.beforeAll(checkServer);
test.afterAll(cleanup);

test('free start, score, 72-hour line, upgrade panel', async ({ page }) => {
  const errs = watchErrors(page);
  await siteHeader(page, 'CF-Connecting-IP', testIp());
  await page.goto('/?plan=free#book');
  await expect(page.getByText('Free rounds disappear 72 hours after the last score')).toBeVisible({ timeout: 15000 });
  await page.getByLabel('You *', { exact: true }).fill('zz-smoke Mike');
  await page.getByLabel('Your buddy *', { exact: true }).fill('zz-smoke Dave');
  await page.getByLabel('Group name (optional)').fill(`zz-smoke free ${RUN}`);
  await page.getByRole('button', { name: 'Start our round' }).click();
  // FL-72: the ready screen leads with the scorecard; the code is under More.
  await expect(page.getByRole('link', { name: 'Open the scorecard' })).toBeVisible({ timeout: 15000 });
  await page.locator('details.fs-more > summary').click();
  const code = page.getByLabel('Your group code');
  await expect(code).toBeVisible({ timeout: 15000 });
  await expect(code).toHaveValue(/^[a-z]+-[a-z]+-[a-z]+-[0-9]{2}$/);

  const link = await page.locator('a[href*="/match/"]').first().getAttribute('href');
  const tok = String(link || '').split('/match/').pop().split(/[?#]/)[0];
  expect(tok).toMatch(/^[A-Za-z0-9]{32}$/);
  const ctx = await must('GET', `/api/score/match/${tok}/context`);
  trackEvent(ctx.event?.id);
  await must('POST', `/api/score/match/${tok}/hole`, { body: { hole_number: 1, scores: ctx.teams.map((t) => ({ team_id: t.id, strokes: 4 })) } });

  await page.goto(`/match/${tok}`);
  await expect(page.getByText('zz-smoke Mike').first()).toBeVisible({ timeout: 15000 });
  await expect(page.getByText('This Free round disappears').first()).toBeVisible();
  // Upgrade panel opens from the kept line (nothing is sent).
  await page.getByRole('button', { name: 'Upgrade to keep it' }).first().click();
  await expect(page.getByRole('dialog', { name: /^Upgrade/ })).toBeVisible({ timeout: 10000 });
  errs.check();
  // The round is Free, so the 72-hour sweep would clear it too; cleanup deletes it now.
  expect((await call('GET', `/api/score/match/${tok}/context`)).status).toBe(200);
});
