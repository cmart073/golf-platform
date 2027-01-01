// THROWAWAY: pictures of the new screens, printed into the run's log.
import { test } from '@playwright/test';
import { HOLES, RUN, testIp, seedOrg, must, setStatus, siteHeader } from './helpers.mjs';
const shot = async (page, name) => { const b = (await page.screenshot({ type: 'jpeg', quality: 50, scale: 'css' })).toString('base64'); for (let i = 0; i * 3000 < b.length; i++) console.log(`SHOT ${name} ${i} ${b.slice(i * 3000, (i + 1) * 3000)}`); };
const FOUR = ['Mike', 'Dave', 'Tom', 'Joe'];
test('pictures', async ({ page }) => {
  await siteHeader(page, 'CF-Connecting-IP', testIp()); await page.setViewportSize({ width: 375, height: 740 });
  const org = await seedOrg('shots', { plan: 'crew' }); const course = await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name: `Pine ${RUN}`, holes: HOLES, pars: HOLES.map((h) => h.par), force_new: true } });
  const ev = await must('POST', `/owner/api/orgs/${org.id}/events`, { body: { name: 'Saturday', slug: `zz-shots-${RUN}`, holes: 18, course_id: course.id || course.course?.id, enabled_games: ['match_play'], scoring_mode: 'single', team_size: 1 } });
  for (const p of FOUR) await must('POST', `/owner/api/events/${ev.id}/teams`, { body: { team_name: p, players: [p] } }); await setStatus(ev.id, 'live'); await setStatus(ev.id, 'completed');
  await page.goto(`/group/${ev.scorer_token}/start`); await page.waitForTimeout(1000); const pick = (g, n) => page.getByRole('group', { name: g, exact: true }).getByRole('button', { name: n }).first().click();
  await pick('Who plays whom', /^2 v 2$/); await shot(page, 'open'); await page.getByRole('button', { name: 'Pick who plays together' }).click(); await page.waitForTimeout(300); await shot(page, 'jump');
  await pick('Who plays together', /Mike/); await page.evaluate(() => window.scrollTo(0, 0)); await shot(page, 'picked'); await pick('Who plays whom', /switch/); await page.evaluate(() => window.scrollTo(0, 9999)); await shot(page, 'foot');
  await page.goto('/start'); for (let i = 2; i < 4; i++) await page.getByRole('button', { name: 'Add a player' }).click(); for (const [i, p] of FOUR.entries()) await page.getByLabel(['You', 'Your buddy'][i] || `Player ${i + 1} (optional)`, { exact: true }).fill(p);
  await page.getByText('2 v 2', { exact: true }).click(); await page.getByRole('button', { name: 'Start our round' }).click(); await page.waitForTimeout(400); await shot(page, 'start');
});
