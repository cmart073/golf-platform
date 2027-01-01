// Games Guy, fifth pass (Jan 1, 2027), on 2e9bd53. Every check is the right
// answer, so a failing test is a fault. Made-up data, local only.
import { test, expect } from '@playwright/test';
import { testIp, checkServer, must, trackEvent, cleanup, siteHeader, onHole, bookPlan } from './helpers.mjs';
test.beforeAll(checkServer); test.afterAll(cleanup); test.setTimeout(150000);
const P = [4, 4, 3, 5, 4, 4, 3, 4, 5]; let n = 0;
const flat = async (l) => (await l.innerText()).replace(/\s+/g, ' ');
const say = (t, x) => console.log(`\n[${t}] ${x}`);
const tokenOf = (page) => /\/match\/([^/?#]+)/.exec(page.url())?.[1];
const ctx = (t) => must('GET', `/api/score/match/${t}/context`);
// A booked Trip pass: the start page, filled in and tapped.
async function trip(page, names, teams = null, game = null) {
  await siteHeader(page, 'CF-Connecting-IP', testIp()); await bookPlan(page, 'trip', `gg5x${++n}`); await expect(page.getByRole('heading', { name: 'You’re in. Play today if you want.' })).toBeVisible({ timeout: 15000 });
  const add = page.getByRole('button', { name: 'Add a player' });
  for (let i = 2; i < names.length; i++) if (!(await page.getByLabel(`Player ${i + 1} (optional)`, { exact: true }).count())) await add.click();
  for (let i = 0; i < names.length; i++) await page.getByLabel(['You', 'Your buddy'][i] || `Player ${i + 1} (optional)`, { exact: true }).fill(names[i]);
  if (teams) await page.getByLabel(teams).check();
  if (game) await page.getByLabel(game, { exact: true }).check();
  await page.getByText('Course, holes, strokes and group name').click(); await page.getByLabel('9', { exact: true }).check();
  say('START PAGE', await flat(page.locator('main')));
  await page.getByRole('button', { name: 'Start our round' }).click(); await page.getByRole('link', { name: 'Open the scorecard' }).click({ timeout: 15000 });
  await expect(onHole(page, 1)).toBeVisible({ timeout: 15000 }); trackEvent((await ctx(tokenOf(page))).event.id); return tokenOf(page);
}
const play = async (t, plays) => { const c = await ctx(t); for (let h = 1; h <= 9; h++) { const scores = c.teams.map((x) => ({ team_id: x.id, strokes: plays(x.team_name, h) })).filter((x) => x.strokes != null); if (scores.length) await must('POST', `/api/score/match/${t}/hole`, { body: { hole_number: h, scores } }); } };
const finish = async (page) => { page.once('dialog', (d) => { say('FINISH ASKS', d.message()); d.accept(); }); await page.getByRole('button', { name: 'Finish round' }).click(); await expect(page.getByText('Round complete')).toBeVisible({ timeout: 15000 }); };
const results = async (page, t) => { const url = (await ctx(t)).links.leaderboard_url; await page.waitForTimeout(6000); await page.goto(`${url}/results`); await expect(page.locator('.rr-table').first()).toBeVisible({ timeout: 25000 }); const x = await flat(page.locator('.rr-page')); say('RESULTS', x); return x; };
const board = async (page, t, back) => { await page.goto((await ctx(t)).links.leaderboard_url); await expect(page.locator('.lb-table').first()).toBeVisible(); say('BOARD DURING PLAY', await flat(page.locator('.lb-table').first())); await page.goto(back); };

test('G501 trip, two teams of four, rain: Team 1 at +3 after 7, Team 2 at -3 after 5', async ({ page }) => {
  const t = await trip(page, ['Al', 'Bo', 'Cy', 'Di', 'Ed', 'Flo', 'Gus', 'Hal'], 'Teams of 4'); const card = page.url();
  await play(t, (x, h) => (x === 'Team 1' ? (h > 7 ? null : P[h - 1] + (h < 4 ? 1 : 0)) : h > 5 ? null : P[h - 1] - (h < 4 ? 1 : 0)));
  await board(page, t, card); await finish(page); const r = await results(page, t);
  expect(r).not.toMatch(/Team 2 has no place/); await expect(page.locator('.rr-table tbody tr').first()).toContainText('Team 2');
});
test('G502 trip, eight golfers, rain: the first four at +3 and more after 7, Ed at -3 after 5', async ({ page }) => {
  const names = ['Al', 'Bo', 'Cy', 'Di', 'Ed', 'Flo', 'Gus', 'Hal']; const t = await trip(page, names); const card = page.url();
  await play(t, (x, h) => (names.indexOf(x) < 4 ? (h > 7 ? null : P[h - 1] + (h < (x === 'Al' ? 4 : 6) ? 1 : 0)) : h > 5 ? null : P[h - 1] + (x === 'Ed' ? (h < 4 ? -1 : 0) : 1)));
  await board(page, t, card); await finish(page); await results(page, t);
  await expect(page.locator('.rr-table tbody tr').first()).toContainText('Ed');
});
test('G503 trip of two days, level total, one more putt in the dark on day 2: both first', async ({ page }) => {
  let t = await trip(page, ['Ann', 'Ben'], null, 'Stroke play'); await play(t, (x, h) => P[h - 1] + (h < 3 ? 1 : 0)); await page.reload(); await finish(page);
  const day2 = await must('POST', `/api/score/match/${t}/round`, { headers: { 'CF-Connecting-IP': testIp() }, body: { action: 'next_day' } }); await page.goto(new URL(day2.scorer_url, page.url()).pathname);
  t = tokenOf(page); trackEvent((await ctx(t)).event.id); await play(t, (x, h) => (h > 6 && !(h === 7 && x === 'Ben') ? null : P[h - 1] + (h < 3 ? 1 : 0))); await page.reload(); await finish(page); await results(page, t);
  const url = (await ctx(t)).links.leaderboard_url; await page.goto(url); await page.waitForTimeout(3000); const total = page.getByRole('button', { name: /total/i }).or(page.getByRole('tab', { name: /total/i })).or(page.getByRole('link', { name: /total/i })); say('TOTAL BUTTONS', String(await total.count())); if (await total.count()) await total.first().click(); await page.waitForTimeout(1500);
  const x = await flat(page.locator('body')); say('TRIP TOTAL', x.slice(0, 900)); const m = /\/o\/([^/]+)\/e\/([^/?#]+)/.exec(url); const b = await must('GET', `/api/public/org/${m[1]}/event/${m[2]}/leaderboard?nocache=1`);
  say('TOTAL ROWS', JSON.stringify(b.combined.rows.map((r) => [r.team_name, r.position, r.total, r.holes_completed]))); expect(b.combined.rows.map((r) => r.position)).toEqual([1, 1]);
});
test('G504 trip, five golfers, rain after 7, Eve went home after 4: the question names her', async ({ page }) => {
  const names = ['Ann', 'Ben', 'Cat', 'Dan', 'Eve']; const t = await trip(page, names);
  await play(t, (x, h) => (h > (x === 'Eve' ? 4 : 7) ? null : P[h - 1] + (h === 1 && x !== 'Ann' ? 1 : 0)));
  await page.reload(); let asked = ''; page.once('dialog', (d) => { asked = d.message(); say('FINISH ASKS', asked); d.accept(); }); await page.getByRole('button', { name: 'Finish round' }).click(); await expect(page.getByText('Round complete')).toBeVisible({ timeout: 15000 });
  expect(asked).toContain('Eve after hole 4'); await results(page, t); await expect(page.locator('.rr-table tbody tr').first()).toContainText('Ann');
});
