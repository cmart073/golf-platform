// FL-100: the customer's event page in four tabs, used as an organizer uses
// it, at phone size. Every action today's one-page version has must still work
// from its new place. Results are what the server saved.
import { test as base, expect } from '@playwright/test';
import { RUN, HOLES, checkServer, call, seedOrg, must, setStatus, siteHeader, trackEvent, cleanup, watchErrors } from './helpers.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let org; let foursome; let who; let n = 0; const courses = {};

const test = base.extend({
  page: async ({ page }, use) => {
    await siteHeader(page, 'x-dev-email', who);
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
    const errs = watchErrors(page, [/Refused to load the image/i, /net::ERR_/i, /127\.0\.0\.1:9\/sign-in/]);
    await use(page);
    errs.check();
  },
});

test.beforeAll(async () => {
  await checkServer();
  who = `zz-smoke-evp-${test.info().workerIndex}-${RUN}@example.com`;
  org = await seedOrg('evp'); foursome = await seedOrg('evp4', { plan: 'crew' });
  for (const o of [org, foursome]) await must('POST', '/owner/api/members', { body: { org_id: o.id, email: who } });
});
test.afterAll(cleanup);

async function seed({ o = org, teams = [], games = ['stroke_play'], shotgun = false, size = 2, single = false, status } = {}) {
  n += 1;
  courses[o.id] ||= must('POST', `/owner/api/orgs/${o.id}/courses`, { body: { name: `zz-smoke evp ${RUN} ${o.id}`, holes: HOLES, pars: Object.fromEntries(HOLES.map((h) => [h.hole_number, h.hole_number === 2 ? 3 : 4])), force_new: true } }).then((c) => c.id || c.course?.id);
  const ev = await must('POST', `/owner/api/orgs/${o.id}/events`, {
    body: { name: `zz-smoke evp ${n}`, slug: `zz-smoke-evp-${test.info().workerIndex}-${n}-${RUN}`, holes: 18, course_id: await courses[o.id], enabled_games: games, team_size: size, scoring_mode: single ? 'single' : 'distributed', ...(shotgun ? { start_type: 'shotgun' } : {}) },
  });
  trackEvent(ev.id);
  const made = [];
  for (const t of teams) made.push(await must('POST', `/owner/api/events/${ev.id}/teams`, { body: t }));
  if (status) await setStatus(ev.id, status);
  return { ...ev, teams: made, url: `/manage/event/${ev.id}` };
}
const read = (ev) => must('GET', `/owner/api/events/${ev.id}`);
const team = async (ev, name) => (await read(ev)).teams.find((t) => t.team_name === name);
const score = (t, h, v) => must('POST', `/api/score/${t.access_token}/hole`, { body: { hole_number: h, strokes: v } });
const allIn = async (t, v = 4) => { for (let h = 1; h <= 18; h++) await score(t, h, v); };
const tab = (page, name) => page.getByRole('navigation', { name: 'Event' }).getByRole('link', { name, exact: true });
const row = (page, name) => page.locator('.ev-row').filter({ has: page.locator('b', { hasText: new RegExp(`^${name}$`) }) });
const go = async (page, ev, q = '') => { await page.goto(ev.url + q); await expect(page.locator('.evp h1')).toBeVisible({ timeout: 15000 }); };
const sheet = (page) => page.locator('.sc-sheet');
const clip = (page) => page.evaluate(() => navigator.clipboard.readText());
const TWO = [{ team_name: 'Oak', players: ['Ann', 'Ben'] }, { team_name: 'Elm', players: ['Cal', 'Dee'] }];

// ── From the release checks ──
// Two taps of a thumb on the same spot.
async function twice(page, thing, ms = 200) {
  await thing.evaluate((e) => e.scrollIntoView({ block: 'center' })); const b = await thing.boundingBox(); const at = [b.x + b.width / 2, b.y + b.height / 2]; const from = Date.now();
  await page.touchscreen.tap(...at); await sleep(Math.max(0, ms - (Date.now() - from))); await page.touchscreen.tap(...at);
}
// Bad signal for the calls that match, once. how: 'hold' (till go()), 'lose': it gets there, the answer doesn't come back,
// 'late': the page is told it failed, and it gets there a moment after the page looked (till late()).
async function air(page, match, how) {
  let go_; const gate = new Promise((r) => { go_ = r; }); let hit; const arrived = new Promise((r) => { hit = r; }); let used = false; let landed;
  await page.route('**/api/**', async (route) => {
    const r = route.request(); if (used || !match(r)) return route.fallback();
    used = true;
    if (how === 'lose') { await route.fetch({ headers: { ...r.headers(), 'x-dev-email': who } }); hit(); return route.abort('connectionreset'); }
    if (how === 'late') { landed = async () => { const x = await fetch(r.url(), { method: r.method(), headers: { 'Content-Type': 'application/json', 'x-dev-email': who }, body: r.postData() }); expect(x.ok, 'the late one gets in').toBe(true); }; hit(); return route.abort('connectionreset'); }
    hit(); await gate; return route.fallback();
  });
  return { arrived, go: () => go_(), late: () => landed() };
}

test('E32 the first press gets there after the page looked: the second press finds it, and nothing is made twice', async ({ page }) => {
  const ev = await seed({ o: foursome, teams: TWO }); const post = (end) => (r) => r.method() === 'POST' && end.test(new URL(r.url()).pathname); page.on('dialog', (d) => d.accept());
  await go(page, ev, '?tab=teams'); await page.getByRole('button', { name: 'Add teams' }).click(); await page.getByLabel('Team name', { exact: true }).fill('Late');
  let a = await air(page, post(/\/teams$/), 'late'); await page.getByRole('button', { name: 'Add this team' }).click(); await expect(page.locator('.toast')).toContainText("didn't go through"); await a.late(); await page.getByRole('button', { name: 'Add this team' }).click(); await expect(page.getByText('Late added')).toBeVisible();
  await row(page, 'Paste a list').click(); await page.getByRole('textbox', { name: /One team a line/ }).fill('Fir, Ann\nAsh, Gil'); a = await air(page, post(/bulk$/), 'late'); await page.getByRole('button', { name: 'Add the list' }).click(); await a.arrived; await expect(page.getByRole('button', { name: 'Add the list' })).toBeEnabled(); await sleep(600); await a.late(); await page.getByRole('button', { name: 'Add the list' }).click(); await expect(page.getByText('2 teams added')).toBeVisible();
  expect((await read(ev)).teams.map((t) => t.team_name).sort()).toEqual(['Ash', 'Elm', 'Fir', 'Late', 'Oak']);
  // One more day.
  await go(page, ev, '?tab=settings&open=days'); const more = page.getByRole('button', { name: '+ Add round 2' }); a = await air(page, post(/rounds$/), 'late'); await more.click(); await expect(page.getByText("We can't tell if that went in")).toBeVisible(); await a.late(); await more.click(); await expect(page.getByRole('button', { name: '+ Add round 3' })).toBeVisible();
  const days = (await must('GET', `/owner/api/events/${ev.id}/rounds`)).rounds; expect(days).toHaveLength(2); for (const d of days.slice(1)) trackEvent(d.id);
  // A rematch.
  const done = await seed({ o: foursome, teams: TWO }); await setStatus(done.id, 'live'); await score(done.teams[0], 1, 4); await setStatus(done.id, 'completed'); const mine = async () => (await must('GET', `/owner/api/orgs/${foursome.id}/events`)).filter((e) => e.name.startsWith(`${done.name} (rematch`));
  await go(page, done); a = await air(page, post(/clone$/), 'late'); await page.getByRole('button', { name: 'Start a rematch' }).click(); await expect(page.getByText("We can't tell if that went in")).toBeVisible(); await a.late(); await page.getByRole('button', { name: 'Start a rematch' }).click(); await expect(page).not.toHaveURL(new RegExp(done.id));
  const made = await mine(); for (const e of made) trackEvent(e.id); expect(made).toHaveLength(1); await expect(page).toHaveURL(new RegExp(made[0].id));
});

test('E33 a sponsor whose first press gets there late is on once', async ({ page }) => {
  const ev = await seed({ teams: TWO }); await go(page, ev, '?tab=settings&open=sponsors'); const a = await air(page, (r) => r.method() === 'POST' && /sponsors$/.test(r.url()), 'late');
  await page.getByPlaceholder('https://example.com/logo.png').fill('https://example.com/logo.png'); const add = page.getByRole('button', { name: '+ Add', exact: true }); await add.click(); await expect(page.getByText("We can't tell if that went in")).toBeVisible(); await a.late(); await add.click(); await expect.poll(async () => (await read(ev)).sponsors.length).toBe(1); await sleep(800); expect((await read(ev)).sponsors).toHaveLength(1);
});
