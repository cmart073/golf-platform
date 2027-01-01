// Games Guy, second pass (Jan 1, 2027), on the scoring fix. Every check is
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
  const org = await seedOrg(`gg2x${++n}`, { plan: 'crew' });
  const course = await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name: `zz gg2 ${RUN} ${n}`, holes: 9, pars: Object.fromEntries(P.map((p, i) => [i + 1, p])), force_new: true } });
  const ev = await must('POST', `/owner/api/orgs/${org.id}/events`, { body: { name: `zz-smoke gg2 ${n}`, slug: `zz-smoke-gg2-${RUN}-${n}`, holes: 9, course_id: course.id || course.course.id, enabled_games: ['stroke_play'], scoring_mode: 'single', team_size: 1 } }); trackEvent(ev.id);
  for (const p of names) await must('POST', `/owner/api/events/${ev.id}/teams`, { body: { team_name: p, players: [p] } });
  await must('POST', `/owner/api/events/${ev.id}/status`, { body: { status: 'live' } }); await save(ev.scorer_token, 1, Object.fromEntries(names.map((x) => [x, 4]))); await must('POST', `/owner/api/events/${ev.id}/status`, { body: { status: 'completed' } });
  await page.goto(`/group/${ev.scorer_token}/start`); return { org, home: `/group/${ev.scorer_token}` };
}
const games = (page) => page.getByRole('group', { name: 'Game' });
async function begin(page, { add, drop = [], strokes = {} }) {
  await page.getByRole('button', { name: 'More games' }).click();
  for (const g of drop) await games(page).getByRole('button', { name: `${g} ✓` }).click();
  for (const g of add) await games(page).getByRole('button', { name: g, exact: true }).click();
  await page.locator('.ev-row').filter({ hasText: 'Course, holes and strokes' }).click();
  for (const [k, v] of Object.entries(strokes)) await page.getByLabel(`${k} strokes`).fill(String(v));
  say('START PAGE', await flat(page.locator('.ev-body')));
  await page.getByRole('button', { name: 'Start our round' }).click(); await expect.poll(() => tokenOf(page), { timeout: 15000 }).toBeTruthy();
  const t = tokenOf(page); trackEvent((await ctx(t)).event.id); await expect(onHole(page, 1)).toBeVisible({ timeout: 15000 }); return t;
}
const finish = async (page) => { page.once('dialog', (d) => { say('FINISH ASKS', d.message()); d.accept(); }); await page.getByRole('button', { name: 'Finish round' }).click(); await expect(page.getByText('Round complete')).toBeVisible({ timeout: 15000 }); };

test('G201 front door, Nassau with strokes: strokes said, and the one who won the Nassau is the one who won', async ({ page }) => {
  const g = await front(page, ['Mike', 'Dave']); const t = await begin(page, { add: ['Nassau'], drop: ['Stroke play'], strokes: { Dave: 1 } });
  say('CARD TOP', await flat(page.locator('.ms-page')));
  await expect(page.locator('.sc-strokes')).toContainText('Dave gets a stroke on 4.');
  await tapScores(page, 1, { Mike: 4, Dave: 3 });
  for (let h = 2; h <= 9; h++) await save(t, h, { Mike: P[h - 1], Dave: h === 2 ? 3 : h === 3 ? 2 : h === 7 ? 9 : P[h - 1] });
  await page.reload(); await page.locator('button.sc-strip').click(); say('STANDINGS', await flat(page.locator('.ms-standings')));
  await finish(page); await page.goto(g.home); say('GROUP PAGE', await flat(page.locator('.ev-body')));
  const c = await ctx(t); await page.goto(`${c.links.leaderboard_url}/results`); await expect(page.locator('.rr-podium-spot').first()).toBeVisible(); say('RESULTS', await flat(page.locator('.rr-page')));
  await page.goto(g.home); await expect(page.getByText('Dave won').first()).toBeVisible();
});
test('G202 front door, Wolf with strokes: a wolf who picks up', async ({ page }) => {
  await front(page, ['Amy', 'Bob', 'Cal', 'Dee']); const t = await begin(page, { add: ['Wolf'], drop: ['Stroke play'], strokes: { Cal: 9 } });
  await expect(page.locator('.sc-strokes')).toContainText('Cal gets a stroke on every hole.');
  await tapScores(page, 1, { Bob: 4, Cal: 6, Dee: 5 }); await page.locator('.ms-bbb-card').filter({ hasText: 'Wolf' }).getByRole('button', { name: 'Bob' }).click(); // Amy picks up, Bob's 4 wins
  await expect.poll(async () => (await ctx(t)).wolf_picks.length).toBe(1);
  await save(t, 2, { Amy: 4, Bob: 5, Cal: 6, Dee: 5 }); await page.reload(); await page.locator('button.sc-strip').click(); say('STANDINGS', await flat(page.locator('.ms-standings'))); say('NOTES', (await page.locator('.sc-blank').allInnerTexts()).join(' ') || 'nothing says hole 1 has a blank');
  await expect(page.locator('.ms-standing-block').filter({ hasText: 'Wolf' })).toContainText(/Bob\s*2 pts/);
});
test('G203 skins all tied after the last hole: no next hole to promise', async ({ page }) => {
  await front(page, ['Mike', 'Dave']); const t = await begin(page, { add: ['Skins'] });
  for (let h = 1; h <= 9; h++) await save(t, h, { Mike: P[h - 1], Dave: P[h - 1] });
  await page.reload(); await expect(page.locator('button.sc-strip')).toBeVisible(); say('STRIP', await flat(page.locator('button.sc-strip'))); await expect(page.locator('button.sc-strip')).not.toContainText('on the next hole');
});
test('G204 words: press, blank hole, strokes on the hole', async ({ page }) => {
  await front(page, ['Mike', 'Dave']); const t = await begin(page, { add: ['Nassau', 'Match play'], strokes: { Mike: 3, Dave: 14 } });
  say('STROKES', await flat(page.locator('.sc-strokes'))); say('HOLE 1', await flat(page.locator('.sc-entry')));
  for (let h = 1; h <= 4; h++) await save(t, h, { Mike: P[h - 1], ...(h === 2 ? {} : { Dave: P[h - 1] + 2 }) });
  await page.reload(); await expect(onHole(page, 5)).toBeVisible(); await page.getByRole('button', { name: 'Press Overall' }).click(); say('PRESS SHEET', await flat(page.getByRole('dialog'))); await page.getByRole('dialog').getByRole('button', { name: 'Dave' }).click(); await page.getByRole('button', { name: 'Press from hole 5' }).click();
  await page.locator('button.sc-strip').click(); say('CARD', await flat(page.locator('.ms-page'))); await expect(page.locator('.sc-blank')).toContainText('Hole 2 has no score for Dave');
  await finish(page); say('FINISHED', await flat(page.locator('.ms-page')));
});
test('G205 control: front door match play with strokes is right everywhere', async ({ page }) => {
  const g = await front(page, ['Mike', 'Dave']); const t = await begin(page, { add: ['Match play'], strokes: { Dave: 1 } });
  for (let h = 1; h <= 9; h++) await save(t, h, { Mike: P[h - 1], Dave: P[h - 1] });
  await page.reload(); await page.locator('button.sc-strip').click(); await expect(page.locator('.ms-standings')).toContainText('5 holes won'); await finish(page);
  await page.goto(g.home); await expect(page.getByText('Dave won').first()).toBeVisible(); const c = await ctx(t); await page.goto(`${c.links.leaderboard_url}/results`); await expect(page.locator('.rr-podium-spot').first()).toContainText('Dave');
});
