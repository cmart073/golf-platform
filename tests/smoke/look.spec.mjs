// THROWAWAY: pictures of the changed screens for the log. Never release.
import { test } from '@playwright/test';
import { RUN, checkServer, seedOrg, must, trackEvent, cleanup, siteHeader } from './helpers.mjs';
test.beforeAll(checkServer); test.afterAll(cleanup); test.setTimeout(150000);
const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5]; let n = 0;
async function round(org, { games, teams, mode = 'single' }) {
  const course = await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name: `Made-up course ${++n} ${RUN}`, pars: Object.fromEntries(PARS.map((p, i) => [i + 1, p])), holes: 9, force_new: true } });
  const slug = `zz-lk-${RUN}-${n}`;
  const ev = await must('POST', `/owner/api/orgs/${org.id}/events`, { body: { name: `Saturday round ${n}`, slug, holes: 9, course_id: course.id || course.course.id, enabled_games: games, scoring_mode: mode, use_handicaps: false, team_size: 1 } });
  trackEvent(ev.id); ev.teams = [];
  for (const name of teams) ev.teams.push(await must('POST', `/owner/api/events/${ev.id}/teams`, { body: { team_name: name, players: [name] } }));
  await must('POST', `/owner/api/events/${ev.id}/status`, { body: { status: 'live' } });
  return { ...ev, card: `/match/${ev.scorer_token}`, board: `/o/${org.slug}/e/${slug}`, embed: `/embed/o/${org.slug}/e/${slug}`, tv: `/o/${org.slug}/e/${slug}/tv` };
}
async function shot(page, name, { full = true } = {}) {
  await page.waitForTimeout(700);
  const b = (await page.screenshot({ type: 'jpeg', quality: 55, scale: 'css', fullPage: full })).toString('base64');
  for (let i = 0; i < b.length; i += 6000) console.log(`SHOT ${name} ${i / 6000} ${b.slice(i, i + 6000)}`);
}
const save = (ev, h, row) => must('POST', `/api/score/match/${ev.scorer_token}/hole`, { body: { hole_number: h, scores: ev.teams.filter((t) => row[t.team_name] != null).map((t) => ({ team_id: t.id, strokes: row[t.team_name] })) } });
test('L1 outing with holes missing', async ({ page }) => {
  const org = await seedOrg('lq1', { plan: 'full' });
  const ev = await round(org, { games: ['stroke_play'], teams: ['Oak', 'Elm', 'Birch', 'Cedar'], mode: 'distributed' });
  const own = (i, h, v) => must('POST', `/api/score/${ev.teams[i].access_token}/hole`, { body: { hole_number: h, strokes: v } });
  for (let h = 1; h <= 9; h++) { if (h !== 5) await own(0, h, PARS[h - 1]); await own(1, h, PARS[h - 1] + (h < 3 ? 1 : 0)); await own(2, h, PARS[h - 1] + (h < 4 ? 1 : 0)); if (h < 6) await own(3, h, PARS[h - 1]); }
  await page.goto(`/score/${ev.teams[0].access_token}`); await page.locator('.sc-blank').waitFor(); await shot(page, 'Q1-team', { full: false });
  const as = `zz-smoke-lq-${RUN}@example.com`; await must('POST', '/owner/api/members', { body: { org_id: org.id, email: as } }); await siteHeader(page, 'x-dev-email', as);
  await page.goto(`/manage/event/${ev.id}`); await page.getByRole('button', { name: 'Finish the event' }).click(); await page.locator('.sc-sheet').waitFor(); await shot(page, 'Q2-ask', { full: false });
  await page.waitForTimeout(1100); await page.locator('.sc-sheet .ev-yes').click(); await page.getByText('Pass it on').waitFor(); await shot(page, 'Q3-event');
  await page.goto(`/manage/event/${ev.id}/print`); await page.locator('.print-page h2').first().waitFor({ timeout: 8000 }).catch(() => {}); await shot(page, 'Q4-print');
  await page.waitForTimeout(5000); await page.goto(ev.board); await page.locator('.lb-row').first().waitFor(); await shot(page, 'Q5-board');
  await page.goto(`${ev.board}/results`); await page.locator('.rr-podium-spot').first().waitFor(); await shot(page, 'Q6-results');
  await page.setViewportSize({ width: 1280, height: 720 }); await page.goto(ev.tv); await page.locator('.tv-row').first().waitFor(); await shot(page, 'Q7-tv', { full: false });
});
test('L2 group: start page, card during play, finished', async ({ page }) => {
  const org = await seedOrg('lq2', { plan: 'crew' });
  const ev = await round(org, { games: ['stroke_play', 'skins', 'nine_points'], teams: ['Ann', 'Ben'] });
  await save(ev, 1, { Ann: 4, Ben: 4 }); await save(ev, 2, { Ann: 5 }); await save(ev, 3, { Ann: 3, Ben: 3 });
  await page.goto(ev.card); await page.locator('button.sc-strip').click(); await shot(page, 'Q8-live');
  for (let h = 4; h <= 9; h++) await save(ev, h, { Ann: PARS[h - 1] + 1, Ben: PARS[h - 1] });
  await must('POST', `/api/score/match/${ev.scorer_token}/round`, { body: { action: 'finish' } }); await page.reload(); await page.locator('.ms-page').waitFor(); await page.locator('button.sc-strip').click({ timeout: 4000 }).catch(() => {}); await shot(page, 'Q9-done');
  await page.goto(`/group/${ev.scorer_token}`); await page.getByText('Ann won').first().waitFor({ timeout: 8000 }).catch(() => {}); await shot(page, 'Q10-group');
  await page.setViewportSize({ width: 320, height: 700 }); await page.goto(`/group/${ev.scorer_token}/start`); await page.getByText('on the side').waitFor(); await shot(page, 'Q11-start', { full: false });
});
