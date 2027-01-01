// Games Guy, fourth pass (Jan 1, 2027), on ce7408e. Every check is
// the right answer, so a failing test is a fault. Made-up data, local only.
import { test, expect } from '@playwright/test';
import { RUN, testIp, checkServer, seedOrg, must, trackEvent, cleanup, siteHeader, tapScores, onHole } from './helpers.mjs';
test.beforeAll(checkServer); test.afterAll(cleanup); test.setTimeout(120000);
test.beforeEach(async ({ page }) => { await siteHeader(page, 'CF-Connecting-IP', testIp()); });
const P = [4, 4, 3, 5, 4, 4, 3, 4, 5]; let n = 0;
const flat = async (l) => (await l.innerText()).replace(/\s+/g, ' ');
const say = (t, x) => console.log(`\n[${t}] ${x}`);
const tokenOf = (page) => /\/match\/([^/?#]+)/.exec(page.url())?.[1];
const ctx = (t) => must('GET', `/api/score/match/${t}/context`);
const save = async (t, h, row) => { const c = await ctx(t); await must('POST', `/api/score/match/${t}/hole`, { body: { hole_number: h, scores: Object.entries(row).map(([k, v]) => ({ team_id: c.teams.find((x) => x.team_name === k).id, strokes: v })) } }); };
// A group that played last week, on its start page.
async function front(page, names) {
  const org = await seedOrg(`gg4x${++n}`, { plan: 'crew' });
  const course = await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name: `zz gg4 ${RUN} ${n}`, holes: 9, pars: Object.fromEntries(P.map((p, i) => [i + 1, p])), force_new: true } });
  const ev = await must('POST', `/owner/api/orgs/${org.id}/events`, { body: { name: `zz-smoke gg4 ${n}`, slug: `zz-smoke-gg4-${RUN}-${n}`, holes: 9, course_id: course.id || course.course.id, enabled_games: ['stroke_play'], scoring_mode: 'single', team_size: 1 } }); trackEvent(ev.id);
  for (const p of names) await must('POST', `/owner/api/events/${ev.id}/teams`, { body: { team_name: p, players: [p] } });
  await must('POST', `/owner/api/events/${ev.id}/status`, { body: { status: 'live' } }); await save(ev.scorer_token, 1, Object.fromEntries(names.map((x) => [x, 4]))); await must('POST', `/owner/api/events/${ev.id}/status`, { body: { status: 'completed' } });
  await page.goto(`/group/${ev.scorer_token}/start`); return { org, home: `/group/${ev.scorer_token}` };
}
const games = (page) => page.getByRole('group', { name: 'Game' });
async function begin(page, { add, drop = [], strokes = {} }) {
  await page.getByRole('button', { name: 'More games' }).click();
  for (const g of drop || []) await games(page).getByRole('button', { name: `${g} ✓` }).click();
  for (const g of add) await games(page).getByRole('button', { name: g, exact: true }).click();
  await page.locator('.ev-row').filter({ hasText: 'Course, holes and strokes' }).click();
  for (const [k, v] of Object.entries(strokes)) await page.getByLabel(`${k} strokes`).fill(String(v));
  say('START PAGE', await flat(page.locator('.ev-body')));
  await page.getByRole('button', { name: /^Start (our round|with \d+)$/ }).click(); await expect.poll(() => tokenOf(page), { timeout: 15000 }).toBeTruthy();
  const t = tokenOf(page); trackEvent((await ctx(t)).event.id); await expect(onHole(page, 1)).toBeVisible({ timeout: 15000 }); return t;
}
const finish = async (page) => { page.once('dialog', (d) => { say('FINISH ASKS', d.message()); d.accept(); }); await page.getByRole('button', { name: 'Finish round' }).click(); await expect(page.getByText('Round complete')).toBeVisible({ timeout: 15000 }); };

const boardUrl = async (t) => (await ctx(t)).links.leaderboard_url;
// Everything a round stopped early says: board, results, group page. plays(name, hole) = score or null.
async function stopped(page, names, plays, { pick = [] } = {}) {
  const g = await front(page, names); const t = await begin(page, { add: pick }); const card = page.url();
  for (let h = 1; h <= 9; h++) { const row = Object.fromEntries(names.map((x) => [x, plays(x, h)]).filter((x) => x[1] != null)); if (Object.keys(row).length) await save(t, h, row); }
  const url = await boardUrl(t); await page.goto(url); await expect(page.locator('.lb-table').first()).toBeVisible(); say('BOARD DURING PLAY', await flat(page.locator('.lb-table').first()));
  await page.goto(card); await finish(page);
  await page.goto(`${url}/results`); await expect(page.locator('.rr-table').first()).toBeVisible({ timeout: 25000 }); /* the public answer is kept a few seconds */ say('RESULTS', await flat(page.locator('.rr-page')));
  await page.goto(g.home); say('GROUP PAGE', await flat(page.locator('.ev-body')));
}
test('G401 everybody stops after 7: the winner over those holes', async ({ page }) => {
  await stopped(page, ['Ann', 'Ben'], (x, h) => (h > 7 ? null : P[h - 1] + (x === 'Ben' && h < 4 ? 1 : 0)));
  await expect(page.getByText('Ann won').first()).toBeVisible();
});
test('G402 dark on 8: Ben putted out there, Ann did not', async ({ page }) => {
  await stopped(page, ['Ann', 'Ben'], (x, h) => (h > 8 || (h === 8 && x === 'Ann') ? null : P[h - 1] + (x === 'Ben' && h < 4 ? 1 : 0)));
  await expect(page.getByText('Ann won').first()).toBeVisible();
});
test('G403 two fours, rain: the first group is further, the second group leads', async ({ page }) => {
  const names = ['Ann', 'Art', 'Abe', 'Ada', 'Bea', 'Bob', 'Bud', 'Bix'];
  await stopped(page, names, (x, h) => (h > (x[0] === 'A' ? 7 : 5) ? null : P[h - 1] + (x === 'Bea' ? (h < 4 ? -1 : 0) : x === 'Ann' ? (h < 4 ? 1 : 0) : h < 6 ? 1 : 0)));
  await expect(page.getByText('Group code')).toBeVisible(); await expect(page.getByText('Ann won')).toHaveCount(0);
});
test('G404 control: Dave picks up, Mike has every hole', async ({ page }) => {
  await stopped(page, ['Mike', 'Dave'], (x, h) => (x === 'Dave' && h === 5 ? null : P[h - 1] + (x === 'Mike' && h === 1 ? 1 : 0)), { pick: ['Nassau'] });
  await expect(page.getByText('Mike won').first()).toBeVisible();
});
