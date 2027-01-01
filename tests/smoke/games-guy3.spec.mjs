// Games Guy, third pass (Jan 1, 2027), on 16f7bf6. Every check is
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
  const org = await seedOrg(`gg3x${++n}`, { plan: 'crew' });
  const course = await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name: `zz gg3 ${RUN} ${n}`, holes: 9, pars: Object.fromEntries(P.map((p, i) => [i + 1, p])), force_new: true } });
  const ev = await must('POST', `/owner/api/orgs/${org.id}/events`, { body: { name: `zz-smoke gg3 ${n}`, slug: `zz-smoke-gg3-${RUN}-${n}`, holes: 9, course_id: course.id || course.course.id, enabled_games: ['stroke_play'], scoring_mode: 'single', team_size: 1 } }); trackEvent(ev.id);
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
  await page.getByRole('button', { name: 'Start our round' }).click(); await expect.poll(() => tokenOf(page), { timeout: 15000 }).toBeTruthy();
  const t = tokenOf(page); trackEvent((await ctx(t)).event.id); await expect(onHole(page, 1)).toBeVisible({ timeout: 15000 }); return t;
}
const finish = async (page) => { page.once('dialog', (d) => { say('FINISH ASKS', d.message()); d.accept(); }); await page.getByRole('button', { name: 'Finish round' }).click(); await expect(page.getByText('Round complete')).toBeVisible({ timeout: 15000 }); };

const strip = (page) => page.locator('button.sc-strip');
const results = async (page, t) => { const c = await ctx(t); await page.goto(`${c.links.leaderboard_url}/results`); await expect(page.locator('.rr-podium-spot').first()).toBeVisible(); say('RESULTS', await flat(page.locator('.rr-page'))); };

test('G301 stroke play: a ball picked up on one hole does not win the round', async ({ page }) => {
  const g = await front(page, ['Mike', 'Dave']); const t = await begin(page, { add: [] });
  await tapScores(page, 1, { Mike: 5, Dave: 4 });
  for (let h = 2; h <= 9; h++) await save(t, h, { Mike: P[h - 1], ...(h === 5 ? {} : { Dave: P[h - 1] }) }); // Dave picks up on 5
  await page.reload(); await finish(page); say('CARD', await flat(page.locator('.ms-page'))); await results(page, t);
  await page.goto(g.home); say('GROUP PAGE', await flat(page.locator('.ev-body')));
  await expect(page.getByText('Mike won').first()).toBeVisible();
});
test('G302 stroke play: going home after 5 does not win the round', async ({ page }) => {
  const g = await front(page, ['Mike', 'Dave']); const t = await begin(page, { add: [] });
  for (let h = 1; h <= 9; h++) await save(t, h, { Mike: P[h - 1] + (h === 1 ? 1 : 0), ...(h > 5 ? {} : { Dave: P[h - 1] }) });
  await page.reload(); await finish(page); await results(page, t);
  await page.goto(g.home); say('GROUP PAGE', await flat(page.locator('.ev-body')));
  await expect(page.getByText('Mike won').first()).toBeVisible();
});
test('G303 skins: what the card says rides is what the next hole pays', async ({ page }) => {
  await front(page, ['Ann', 'Ben']); const t = await begin(page, { add: ['Skins'], drop: ['Stroke play'] });
  await save(t, 1, { Ann: 4, Ben: 4 }); await save(t, 2, { Ann: 5 }); await save(t, 3, { Ann: 3, Ben: 3 }); // Ben picks up on 2
  await page.reload(); await expect(strip(page)).toBeVisible(); const rides = await flat(strip(page)); say('STRIP', rides); say('NOTES', (await page.locator('.sc-blank').allInnerTexts()).join(' '));
  await save(t, 4, { Ann: 6, Ben: 5 }); for (let h = 5; h <= 9; h++) await save(t, h, { Ann: P[h - 1], Ben: P[h - 1] });
  await page.reload(); await strip(page).click(); say('BEFORE FINISH', await flat(page.locator('.ms-standings')));
  await finish(page); if (!await page.locator('.ms-standings').isVisible()) await strip(page).click(); const end = await flat(page.locator('.ms-standings')); say('AFTER FINISH', end);
  const said = Number(/(\d+) skins on the next hole/.exec(rides)?.[1]); const paid = Number(/Ben (\d+)/.exec(end)?.[1]); say('SAID / PAID', `${said} / ${paid}`); expect(paid).toBe(said);
});
async function trip(game, names, days) {
  const org = await seedOrg(`gg3t${++n}`, { plan: 'trip' });
  const course = await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name: `zz gg3t ${RUN} ${n}`, holes: 9, pars: Object.fromEntries(P.map((p, i) => [i + 1, p])), force_new: true } });
  const ev = await must('POST', `/owner/api/orgs/${org.id}/events`, { body: { name: `zz-smoke gg3t ${n}`, slug: `zz-smoke-gg3t-${RUN}-${n}`, holes: 9, course_id: course.id || course.course.id, enabled_games: [game], scoring_mode: 'single', team_size: 1, use_handicaps: false } }); trackEvent(ev.id);
  for (const p of names) await must('POST', `/owner/api/events/${ev.id}/teams`, { body: { team_name: p, players: [p] } });
  await must('POST', `/owner/api/events/${ev.id}/status`, { body: { status: 'live' } }); let t = ev.scorer_token;
  for (const [d, rows] of days.entries()) {
    if (d) { const r = await must('POST', `/api/score/match/${t}/round`, { body: { action: 'next_day' } }); t = /match\/([^/?#]+)/.exec(r.scorer_url)[1]; trackEvent((await ctx(t)).event.id); }
    for (const [h, row] of rows.entries()) await save(t, h + 1, row);
    await must('POST', `/api/score/match/${t}/round`, { body: { action: 'finish' } });
  }
  return t;
}
test('G304 skins trip: level on skins share the place', async ({ page }) => {
  const day = [{ Ann: 5, Ben: 4, Cat: 5 }, { Ann: 4, Ben: 5, Cat: 5 }, { Ann: 4, Cat: 4 }]; // one skin each, Ben picks up on a hole the others tie
  const t = await trip('skins', ['Ann', 'Ben', 'Cat'], [day, day]); await results(page, t);
  const row = page.locator('.rr-table').first().locator('tbody tr'); await expect(row.nth(0)).toContainText('T1'); await expect(row.nth(1)).toContainText('T1');
});
test('G305 nine points trip: a total a person can read', async ({ page }) => {
  const long = [{ Ann: 4, Ben: 3, Cat: 5, Dee: 6 }, { Ann: 3, Ben: 4, Cat: 5, Dee: 6 }, { Ann: 3, Ben: 4, Cat: 4, Dee: 4 }];
  const t = await trip('nine_points', ['Ann', 'Ben', 'Cat', 'Dee'], [[{ Ann: 3, Ben: 4, Cat: 4, Dee: 4 }], long, long]); await results(page, t);
  expect(await flat(page.locator('.rr-page'))).not.toMatch(/\d\.\d{4,}/); // as shown: the raw text runs cells together
});
test('G306 tapping Nassau on a first round: who wins when Stroke play stays picked', async ({ page }) => {
  const g = await front(page, ['Mike', 'Dave']); const t = await begin(page, { add: ['Nassau'] });
  for (let h = 1; h <= 9; h++) await save(t, h, { Mike: P[h - 1], Dave: h < 4 ? P[h - 1] - 1 : h === 7 ? 9 : P[h - 1] });
  await page.reload(); await finish(page); await results(page, t); await page.goto(g.home); say('GROUP PAGE', await flat(page.locator('.ev-body')));
});
