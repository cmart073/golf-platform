// FL-39: an outing's money path in a real browser: a team scores on its
// phone link, the public leaderboard and the TV show it with the organizer's
// note, and the results page shows the podium and the sponsor thank-you.
import { test, expect } from '@playwright/test';
import { RUN, checkServer, seedOrg, seedEvent, setStatus, must, cleanup, watchErrors } from './helpers.mjs';

// Sponsor logos point at example.com; the site's CSP and the network may
// refuse them, which is fine for a smoke run.
const LOGO_NOISE = [/Refused to load the image/i, /net::ERR_/i];
const NOTE = `zz-smoke lunch at the turn ${RUN}`;
let org; let ev; let teams;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  await checkServer();
  org = await seedOrg('outing'); // new orgs are Full access (outings, courses)
  ({ ev, teams } = await seedEvent(org, 'outing', {
    teams: [
      { team_name: `zz-smoke Eagles ${RUN}`, players: ['Ann', 'Bob'] },
      { team_name: `zz-smoke Pars ${RUN}`, players: ['Cy', 'Di'] },
    ],
  }));
  await must('POST', `/api/admin/events/${ev.id}/sponsors`, { body: { logo_url: 'https://example.com/zz-smoke.png', name: `zz-smoke Hardware ${RUN}`, hole_number: 1 } });
  await must('PUT', `/api/admin/events/${ev.id}/announcement`, { body: { text: NOTE } });
  await must('POST', `/api/admin/events/${ev.id}/leaderboard-visibility`, { body: { visible: true } });
  await setStatus(ev.id, 'live');
});

test.afterAll(cleanup);

test('organizer opens the event in admin', async ({ page }) => {
  const errs = watchErrors(page, LOGO_NOISE);
  await page.goto(`/admin/event/${ev.id}`);
  await expect(page.getByText('zz-smoke outing event').first()).toBeVisible({ timeout: 15000 });
  await expect(page.getByText(teams[0].team_name || `zz-smoke Eagles ${RUN}`).first()).toBeVisible();
  errs.check();
});

test('a team saves hole 1 on its phone link', async ({ page }) => {
  const errs = watchErrors(page, LOGO_NOISE);
  const token = teams[0].access_token;
  expect(token, 'team create returns its scoring link key').toBeTruthy();
  await page.goto(`/score/${token}`);
  const box = page.getByLabel('Strokes on hole 1');
  await expect(box).toBeVisible({ timeout: 15000 });
  await box.fill('3');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.toast')).toContainText('Saved', { timeout: 15000 });
  errs.check();
});

test('leaderboard and TV show the score and the note', async ({ page }) => {
  const errs = watchErrors(page, LOGO_NOISE);
  const lb = `/o/${org.slug}/e/${ev.slug}`;
  await expect(async () => {
    await page.goto(lb);
    await expect(page.getByText(`zz-smoke Eagles ${RUN}`).first()).toBeVisible({ timeout: 4000 });
    await expect(page.getByText('-1').first()).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 30000 });
  await expect(page.getByText(NOTE).first()).toBeVisible();
  await page.goto(`${lb}/tv`);
  await expect(page.getByText(`zz-smoke Eagles ${RUN}`).first()).toBeVisible({ timeout: 15000 });
  await expect(page.getByText(NOTE).first()).toBeVisible();
  errs.check();
});

test('results page after the event is completed', async ({ page }) => {
  const errs = watchErrors(page, LOGO_NOISE);
  await setStatus(ev.id, 'completed');
  // The board reply is edge-cached for 5 s, so the first open can still be
  // the live one; the page itself re-checks every 10 s until it's final.
  await page.goto(`/o/${org.slug}/e/${ev.slug}/results`);
  await expect(page.getByText(`zz-smoke Eagles ${RUN}`).first()).toBeVisible({ timeout: 25000 });
  await expect(page.getByText('Thank you to our sponsors')).toBeVisible();
  errs.check();
});
