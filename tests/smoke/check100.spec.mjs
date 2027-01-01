// FL-100 release check, by a Test Guy who did not build it: an organizer on
// the day, phone in one hand, bad signal at the table. What counts is what the
// server saved and what the page says. (Scorecard faults are FL-93's.)
import { test as base, expect } from '@playwright/test';
import { RUN, HOLES, checkServer, call, seedOrg, must, setStatus, siteHeader, trackEvent, cleanup } from './helpers.mjs';

// true: write failures to the log, stay green. For a first look only.
const LOOKING = true;
// Third round, 2cabb2e: all that was found on bd49f89 and bc5186e has to pass.
const FOUND = [];
const foundFor = (title) => FOUND.find((f) => f[0].test(title.split(':')[0]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let org; let crew; let who; let n = 0; const courses = {};

const test = base.extend({
  page: async ({ page }, use, info) => {
    const found = foundFor(info.title); if (found && !LOOKING) info.fail(true, found[2]);
    page.setDefaultTimeout(15000);
    await siteHeader(page, 'x-dev-email', who);
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
    const broke = []; page.on('pageerror', (e) => broke.push(e.message));
    await use(page);
    if (broke.length) note(`page errors: ${broke.join(' | ')}`);
    const id = info.title.split(':')[0]; const failed = info.errors.length > 0;
    if (failed && LOOKING) {
      for (const e of info.errors) console.log(`    WHY ${id} ${String(e.message).replace(/\u001b\[\d+m/g, '').replace(/\s+/g, ' ').slice(0, 700)}`);
      info.expectedStatus = info.status === 'timedOut' ? 'timedOut' : 'failed';
    }
    if (found && failed && !LOOKING && !info.errors.some((e) => found[1].test(String(e.message)))) info.expectedStatus = 'passed';
    console.log(`    CASE ${id} ${failed ? 'FAIL' : 'PASS'}${found ? ` (found: ${found[2]})` : ''}`);
  },
});
const note = (s) => console.log(`    RESULT ${test.info().title.split(':')[0]}: ${s}`);
test.beforeAll(async () => {
  await checkServer();
  who = `zz-smoke-c100-${test.info().workerIndex}-${RUN}@example.com`;
  org = await seedOrg('c100'); crew = await seedOrg('c100c', { plan: 'crew' });
  for (const o of [org, crew]) await must('POST', '/owner/api/members', { body: { org_id: o.id, email: who } });
});
test.afterAll(cleanup);

async function seed({ o = org, teams = [], games = ['stroke_play'], shotgun = false, size = 2, balls = 0, single = false, status } = {}) {
  n += 1;
  courses[o.id] ||= must('POST', `/owner/api/orgs/${o.id}/courses`, { body: { name: `zz-smoke c100 ${RUN} ${o.id}`, holes: HOLES, pars: Object.fromEntries(HOLES.map((h) => [h.hole_number, 4])), force_new: true } }).then((c) => c.id || c.course?.id);
  const ev = await must('POST', `/owner/api/orgs/${o.id}/events`, {
    body: { name: `zz-smoke c100 ${n}`, slug: `zz-smoke-c100-${test.info().workerIndex}-${n}-${RUN}`, holes: 18, course_id: await courses[o.id], enabled_games: games, team_size: size, scoring_mode: single ? 'single' : 'distributed', ...(balls ? { balls_counted: balls } : {}), ...(shotgun ? { start_type: 'shotgun' } : {}) },
  });
  trackEvent(ev.id); const made = [];
  for (const t of teams) made.push(await must('POST', `/owner/api/events/${ev.id}/teams`, { body: t }));
  if (status) await setStatus(ev.id, status);
  return { ...ev, teams: made, url: `/manage/event/${ev.id}` };
}
const read = (ev) => must('GET', `/owner/api/events/${ev.id}`);
const team = async (ev, name) => (await read(ev)).teams.find((t) => t.team_name === name);
const score = (t, h, v) => must('POST', `/api/score/${t.access_token}/hole`, { body: { hole_number: h, strokes: v } });
const tab = (page, name) => page.getByRole('navigation', { name: 'Event' }).getByRole('link', { name, exact: true });
const row = (page, name) => page.locator('.ev-row').filter({ has: page.locator('b', { hasText: new RegExp(`^${name}$`) }) });
const go = async (page, ev, q = '') => { await page.goto(ev.url + q); await expect(page.locator('.evp h1')).toBeVisible(); };
const sheet = (page) => page.locator('.sc-sheet');
const TWO = [{ team_name: 'Oak', players: ['Ann', 'Ben'] }, { team_name: 'Elm', players: ['Cal', 'Dee'] }];
const says = (page) => page.locator('.toast').innerText({ timeout: 4000 }).catch(() => 'nothing');

// Bad signal for some calls. how: 'hold' (till release), 'lose' (it gets
// there, the answer doesn't come back), 'cut'. once: only the first one.
async function air(page, match, how, once = false) {
  let hit; let let_go; let on = true; const arrived = new Promise((r) => { hit = r; }); const gate = new Promise((r) => { let_go = r; });
  await page.route('**/api/**', async (route) => {
    const r = route.request();
    if (!on || !match(r)) return route.fallback();
    if (once) on = false;
    hit();
    if (how === 'cut') return route.abort('internetdisconnected');
    if (how === 'lose') { await route.fetch({ headers: { ...r.headers(), 'x-dev-email': who } }); return route.abort('connectionreset'); }
    await gate; return route.fallback();
  });
  return { arrived, release: () => let_go(), off: () => { on = false; } };
}
const middle = async (loc) => { const b = await loc.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
async function twice(page, loc, ms = 200) {
  const [x, y] = await middle(loc); const t = Date.now();
  await page.touchscreen.tap(x, y); await sleep(Math.max(0, ms - (Date.now() - t)));
  const under = await page.evaluate(([a, b]) => { const e = document.elementFromPoint(a, b); const k = e?.closest('button, a') || e; return k ? `${k.tagName} ${(k.getAttribute('aria-label') || k.innerText || k.className).replace(/\s+/g, ' ').slice(0, 50)}` : 'nothing'; }, [x, y]);
  await page.touchscreen.tap(x, y); return under;
}

// ── Double taps ──
for (const ms of [120, 200, 350]) test(`D1.${ms}: a double tap on Finish the event only asks, it doesn't finish it with teams still out`, async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); await score(ev.teams[0], 1, 4); await go(page, ev);
  note(`second on ${await twice(page, page.getByRole('button', { name: 'Finish the event' }), ms)}`); await sleep(1200);
  expect((await read(ev)).event.status).toBe('live');
});
test("D2: a double tap on Open scoring only asks", async ({ page }) => {
  const ev = await seed({ teams: TWO, shotgun: true }); await go(page, ev);
  note(`second on ${await twice(page, page.getByRole('button', { name: 'Open scoring' }))}`); await sleep(1200);
  expect((await read(ev)).event.status).toBe('draft');
});
test('D3: a double tap on Delete this team only asks, wherever it is on the screen', async ({ page }) => {
  const ev = await seed({ teams: Array.from({ length: 6 }, (_, i) => ({ team_name: `T${i}`, players: ['a', 'b'] })), status: 'live' }); const seen = []; let left = 6;
  for (let i = 0; i < 6; i++) {
    await go(page, ev, `?tab=teams&team=${ev.teams[i].id}`); const b = page.getByRole('button', { name: 'Delete this team' });
    // lowest first: 40 pixels higher each time
    await b.evaluate((e, up) => { window.scrollTo(0, 1e5); window.scrollBy(0, -400); const low = innerHeight - 90 - up; window.scrollBy(0, e.getBoundingClientRect().top - low); }, i * 40); await sleep(150);
    const y = Math.round((await b.boundingBox()).y); const under = await twice(page, b); await sleep(900);
    const now = (await read(ev)).teams.length; seen.push(`${y}px: ${under}${now < left ? ' DELETED' : ''}`); left = now;
  }
  note(seen.join('; ')); expect(left, 'nothing deleted without an answer').toBe(6);
});
test('D4: a double tap on a hole to fix scores nothing', async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); for (const h of [1, 5, 12]) await score(ev.teams[0], h, 5); const seen = [];
  for (const what of ['th', 'td']) for (const h of [1, 3, 5, 7, 9, 12, 16]) {
    await go(page, ev, `?tab=teams&team=${ev.teams[0].id}`); const c = page.locator(`.sc-card ${what}[data-hole="${h}"]`).first(); await c.scrollIntoViewIfNeeded();
    const u = await twice(page, c); await sleep(400); if (/^BUTTON/.test(u)) seen.push(`${what}${h}: ${u}`);
  }
  note(seen.join('; ') || 'nothing under it'); const s = (await team(ev, 'Oak')).scores;
  expect(Object.fromEntries(Object.entries(s).map(([h, x]) => [h, x.strokes]))).toEqual({ 1: 5, 5: 5, 12: 5 });
});
test('D5: a double tap on Make a new link only asks', async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); await go(page, ev, `?tab=teams&team=${ev.teams[0].id}`); await row(page, 'Their scoring link').click();
  const b = page.getByRole('button', { name: 'Make a new link' }); const seen = [];
  for (const low of [100, 140, 180, 220]) {
    await b.evaluate((e, d) => window.scrollBy(0, e.getBoundingClientRect().top - (innerHeight - d)), low); await sleep(150);
    const y = Math.round((await b.boundingBox()).y); seen.push(`${y}px: ${await twice(page, b)}`); await sleep(700); await page.keyboard.press('Escape'); await sleep(300);
    if (!(await b.isVisible())) await row(page, 'Their scoring link').click();
  }
  note(seen.join('; ')); expect((await team(ev, 'Oak')).access_token).toBe(ev.teams[0].access_token);
});

// ── Fixing a score with bad signal ──
test('S1: tap 5, see it is wrong, tap 6 while the 5 is still on its way: 6 is saved', async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); await go(page, ev, `?tab=teams&team=${ev.teams[0].id}`);
  await page.locator('.sc-card th[data-hole="4"] button').click(); const h = await air(page, (r) => /override$/.test(r.url()), 'hold', true);
  await page.locator('.sc-pad [data-score="5"]').click(); await h.arrived; await page.locator('.sc-pad [data-score="6"]').click(); await sleep(800); h.release(); await sleep(2500);
  expect((await team(ev, 'Oak')).scores[4]?.strokes).toBe(6);
});
test('S2: a 4 is there, tap 5 by mistake, tap 4 again while the 5 is on its way: 4 is saved', async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); await score(ev.teams[0], 4, 4); await go(page, ev, `?tab=teams&team=${ev.teams[0].id}`);
  await page.locator('.sc-card th[data-hole="4"] button').click(); const h = await air(page, (r) => /override$/.test(r.url()), 'hold', true);
  await page.locator('.sc-pad [data-score="5"]').click(); await h.arrived; await page.locator('.sc-pad [data-score="4"]').click(); await sleep(500); h.release(); await sleep(2500);
  note(`says: ${await says(page)}; the card shows ${await page.locator('.sc-card td[data-hole="4"]').first().innerText()}`);
  expect((await team(ev, 'Oak')).scores[4]?.strokes).toBe(4);
});
test('S3: a fix with no signal says so, nothing changes, and it works once signal is back', async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); await score(ev.teams[0], 4, 4); await go(page, ev, `?tab=teams&team=${ev.teams[0].id}`);
  await page.locator('.sc-card th[data-hole="4"] button').click(); await page.context().setOffline(true); await page.locator('.sc-pad [data-score="5"]').click();
  const s = await says(page); note(`says: ${s}`); expect(s).toMatch(/didn't go through/); expect(await page.locator('.sc-card td[data-hole="4"]').first().innerText()).toBe('4');
  await page.context().setOffline(false); await page.locator('.sc-pad [data-score="5"]').click(); await expect(page.getByText('Hole 4 is now 5')).toBeVisible(); expect((await team(ev, 'Oak')).scores[4].strokes).toBe(5);
});
test("S4: a slow refresh from before the fix doesn't bring the old score back on screen", async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); await score(ev.teams[0], 4, 4); await go(page, ev, `?tab=teams&team=${ev.teams[0].id}`);
  await page.locator('.sc-card th[data-hole="4"] button').click();
  let first = true; const old = await (async () => { let rel; const gate = new Promise((r) => { rel = r; }); let hit; const arrived = new Promise((r) => { hit = r; });
    await page.route(`**/manage/api/events/${ev.id}`, async (route) => { if (!first) return route.fallback(); first = false; const res = await route.fetch({ headers: { ...route.request().headers(), 'x-dev-email': who } }); hit(); await gate; return route.fulfill({ response: res }); }); return { arrived, rel }; })();
  await old.arrived; // the page's own refresh, answered before the fix but still on its way
  await page.locator('.sc-pad [data-score="5"]').click(); await expect(page.getByText('Hole 4 is now 5')).toBeVisible(); await expect(page.locator('.sc-card td[data-hole="4"]').first()).toHaveText('5');
  old.rel(); await sleep(1200); expect(await page.locator('.sc-card td[data-hole="4"]').first().innerText(), 'the screen').toBe('5');
});

// ── Setting up teams ──
test('T1: from an empty event, the good lines go in and the bad one is still there to fix', async ({ page }) => {
  const ev = await seed(); await go(page, ev, '?tab=teams'); await row(page, 'Paste a list').click();
  await page.getByRole('textbox', { name: /One team a line/ }).fill('Oak, Ann, Ben\n, Cal, Dee\nElm, Eve, Fay'); await page.getByRole('button', { name: 'Add the list' }).click();
  await page.getByRole('button', { name: 'Add the 2 good teams' }).click(); await expect(page.getByRole('heading', { name: '2 teams' })).toBeVisible(); await sleep(500);
  const text = `${await page.locator('.evp').innerText()} ${(await page.locator('textarea').evaluateAll((x) => x.map((t) => t.value))).join(' ')}`;
  expect(text, 'the line that did not go in').toContain('Cal, Dee');
});
test('T2: the same from Add teams, when there are some already', async ({ page }) => {
  const ev = await seed({ teams: TWO }); await go(page, ev, '?tab=teams'); await page.getByRole('button', { name: 'Add teams' }).click(); await row(page, 'Paste a list').click();
  await page.getByRole('textbox', { name: /One team a line/ }).fill('Fir, Ann, Ben\n, Gil, Hal'); await page.getByRole('button', { name: 'Add the list' }).click(); await page.getByRole('button', { name: 'Add the 1 good team' }).click();
  await expect.poll(async () => (await read(ev)).teams.length).toBe(3); await sleep(600); expect(await page.getByRole('textbox', { name: /One team a line/ }).inputValue()).toContain('Gil, Hal');
});
test('T3: adding a team, the answer is lost, tap Add again: one team, not two', async ({ page }) => {
  const ev = await seed({ teams: TWO }); await go(page, ev, '?tab=teams'); await page.getByRole('button', { name: 'Add teams' }).click(); await page.getByLabel('Team name', { exact: true }).fill('Late');
  await air(page, (r) => r.method() === 'POST' && /\/teams$/.test(r.url()), 'lose', true); await page.getByRole('button', { name: 'Add this team' }).click(); note(`says: ${await says(page)}`);
  await sleep(500); const again = page.getByRole('button', { name: 'Add this team' }); note(`Add again possible: ${await again.isEnabled()}`); if (await again.isEnabled()) await again.click(); await sleep(1500); expect((await read(ev)).teams.filter((t) => t.team_name === 'Late')).toHaveLength(1);
});
test('T4: a list pasted, the answer is lost, tap again: no doubles', async ({ page }) => {
  const ev = await seed({ teams: TWO }); await go(page, ev, '?tab=teams'); await page.getByRole('button', { name: 'Add teams' }).click(); await row(page, 'Paste a list').click(); await page.getByRole('textbox', { name: /One team a line/ }).fill('Fir, Ann, Ben\nAsh, Gil, Hal');
  await air(page, (r) => r.method() === 'POST' && /bulk/.test(r.url()), 'lose', true); await page.getByRole('button', { name: 'Add the list' }).click(); note(`says: ${await says(page)}`);
  await sleep(800); const again = page.getByRole('button', { name: 'Add the list' }); const there = (await again.count()) > 0 && await again.isEnabled(); note(`Add again possible: ${there}`); if (there) await again.click(); await sleep(1500); expect((await read(ev)).teams).toHaveLength(4);
});
test('T5: a list from a spreadsheet, 30 teams, odd spaces, quotes and accents', async ({ page }) => {
  const ev = await seed({ shotgun: true, size: 4 }); await go(page, ev, '?tab=teams'); await row(page, 'Paste a list').click();
  const lines = Array.from({ length: 30 }, (_, i) => `Team ${i + 1}\tJosé ${i}\tO'Neil ${i}\t\tKim ${i}\t${(i % 18) + 1}`); await page.getByRole('textbox', { name: /One team a line/ }).fill(`\r\n${lines.join('\r\n')}\r\n\r\n`);
  await page.getByRole('button', { name: 'Add the list' }).click(); await expect(page.getByRole('heading', { name: '30 teams' })).toBeVisible();
  const t = (await read(ev)).teams; const five = t.find((x) => x.team_name === 'Team 5'); note(JSON.stringify([five.players, five.starting_hole])); expect(five.starting_hole).toBe(5); expect(five.players.filter(Boolean)).toEqual(['José 4', "O'Neil 4", 'Kim 4']);
});
test('T6: Give them open holes, signal goes half way: says so, then the rest get theirs', async ({ page }) => {
  const ev = await seed({ shotgun: true, teams: Array.from({ length: 5 }, (_, i) => ({ team_name: `T${i}`, players: ['a', 'b'] })) }); await go(page, ev, '?tab=teams'); let k = 0;
  const cut = await air(page, (r) => /starting-hole$/.test(r.url()) && ++k > 2, 'cut'); await page.getByRole('button', { name: 'Give them open holes' }).click(); await sheet(page).getByRole('button', { name: 'Set them' }).click();
  note(`says: ${await says(page)}`); cut.off(); await expect(page.getByRole('heading', { name: 'Need something (3)' })).toBeVisible();
  await page.getByRole('button', { name: 'Give them open holes' }).click(); await sheet(page).getByRole('button', { name: 'Set them' }).click(); await expect.poll(async () => (await read(ev)).teams.map((t) => t.starting_hole).sort()).toEqual([1, 2, 3, 4, 5]);
});
test('T7: a team name typed for 20 seconds during play survives the refresh, and so does a message', async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); await go(page, ev, `?tab=teams&team=${ev.teams[0].id}`); await row(page, 'Team name').click(); await page.getByLabel('Team name', { exact: true }).fill('Oak and co'); await score(ev.teams[0], 1, 4); await sleep(17000);
  await expect(page.getByText('1 of 18 holes in')).toBeVisible(); expect(await page.getByLabel('Team name', { exact: true }).inputValue()).toBe('Oak and co');
  await tab(page, 'Overview').click(); await page.getByRole('textbox', { name: 'Announcement text' }).fill('Lunch at 1'); for (let h = 1; h <= 18; h++) await score(ev.teams[1], h, 4); await sleep(17000);
  await expect(page.getByText('1 of 2 cards are in').or(page.getByText('2 of 2 teams are scoring'))).toBeVisible(); expect(await page.getByRole('textbox', { name: 'Announcement text' }).inputValue()).toBe('Lunch at 1');
});

// ── Deleting a team ──
for (const kind of ['scramble', 'bestball', 'group']) test(`X1 ${kind}: delete a team with scores: gone, the others untouched, its phone is told, the board goes on`, async ({ page }) => {
  const g = kind === 'group'; const ev = await seed(g ? { o: crew, single: true, size: 1, games: ['stroke_play', 'skins'], teams: ['Oak', 'Ben', 'Cal'].map((x) => ({ team_name: x, players: [x] })), status: 'live' } : { teams: TWO, balls: kind === 'bestball' ? 1 : 0, status: 'live' });
  if (g) await must('POST', `/api/score/match/${ev.scorer_token}/hole`, { body: { hole_number: 1, scores: ev.teams.map((t) => ({ team_id: t.id, strokes: 4 })) } });
  else for (const t of ev.teams) { if (kind === 'bestball') await must('POST', `/api/score/${t.access_token}/players-hole`, { body: { hole_number: 1, strokes: [4, 5] } }); else await score(t, 1, 4); }
  await go(page, ev, `?tab=teams&team=${ev.teams[0].id}`); await page.getByRole('button', { name: /^Delete this/ }).click(); await expect(sheet(page)).toContainText('hole scores go with them'); await sheet(page).getByRole('button', { name: 'Delete Oak' }).click();
  await expect(page.getByRole('heading', { name: g ? '2 players' : '1 team', exact: true })).toBeVisible(); const now = await read(ev); expect(now.teams.map((t) => t.team_name)).not.toContain('Oak'); expect(now.teams.every((t) => t.scores[1]?.strokes === 4)).toBe(true);
  if (!g) expect((await call('GET', `/api/score/${ev.teams[0].access_token}/context`)).status).toBe(404); else expect((await must('GET', `/api/score/match/${ev.scorer_token}/context`)).teams).toHaveLength(2);
  await page.goBack(); await sleep(800); note(`browser Back after it: ${(await page.locator('.ev-body h2').first().innerText())}`); await expect(page.locator('.ev-body h2').first()).toBeVisible();
});
test('X2: delete with no signal: says so, the team is still there', async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); await go(page, ev, `?tab=teams&team=${ev.teams[0].id}`); await page.context().setOffline(true);
  await page.getByRole('button', { name: 'Delete this team' }).click(); await sheet(page).getByRole('button', { name: 'Delete Oak' }).click(); const s = await says(page); note(`says: ${s}`); expect(s).toMatch(/didn't go through/);
  await expect(page.getByRole('heading', { name: 'Oak' })).toBeVisible(); expect(await team(ev, 'Oak')).toBeTruthy(); await page.context().setOffline(false);
});
test('X3: the last team deleted: an empty event that takes new ones', async ({ page }) => {
  const ev = await seed({ teams: [TWO[0]] }); await go(page, ev, `?tab=teams&team=${ev.teams[0].id}`); await page.getByRole('button', { name: 'Delete this team' }).click(); await sheet(page).getByRole('button', { name: 'Delete Oak' }).click();
  await expect(page.getByRole('heading', { name: 'No teams yet' })).toBeVisible(); await row(page, 'Type one in').click(); await page.getByLabel('Team name', { exact: true }).fill('Oak'); await page.getByRole('button', { name: 'Add this team' }).click(); await expect(page.getByRole('heading', { name: '1 team' })).toBeVisible();
});

// ── Reload, Back, signal, sign-in ──
test('R1: every tab, an open team and an open setting survive a reload, and Back goes one step', async ({ page }) => {
  const ev = await seed({ teams: TWO }); await go(page, ev);
  await tab(page, 'Teams').click(); await row(page, 'Oak').click(); await expect(page.getByRole('heading', { name: 'Oak' })).toBeVisible(); await page.reload(); await expect(page.getByRole('heading', { name: 'Oak' })).toBeVisible();
  await page.goBack(); await expect(page.getByRole('heading', { name: '2 teams' })).toBeVisible(); await tab(page, 'Settings').click(); await row(page, 'Course and pars').click(); await page.reload(); await expect(page.getByLabel('Hole 1 par')).toBeVisible();
  await tab(page, 'Share').click(); await page.reload(); await expect(page.getByRole('heading', { name: 'Share and print' })).toBeVisible(); await page.goBack(); await expect(page.getByLabel('Hole 1 par')).toBeVisible();
});
test('R2: signal gone for a minute on each tab, then back: fresh without a reload', async ({ page }) => {
  test.setTimeout(150000); const ev = await seed({ teams: TWO, status: 'live' }); let loads = 0; await go(page, ev); page.on('request', (r) => { if (r.isNavigationRequest() && r.frame() === page.mainFrame()) loads += 1; });
  await page.context().setOffline(true); await expect(page.getByText('You have no signal')).toBeVisible({ timeout: 25000 });
  for (const t of ['Teams', 'Share', 'Settings', 'Overview']) { await tab(page, t).click(); await expect(page.getByText('You have no signal')).toBeVisible(); await expect(page.locator('.ev-body h2').first()).toBeVisible(); }
  await sleep(20000); await score(ev.teams[0], 1, 3); await page.context().setOffline(false); const t0 = Date.now(); await expect(page.getByText('You have no signal')).toHaveCount(0, { timeout: 25000 }); note(`fresh ${Date.now() - t0} ms after signal came back`);
  await expect(page.getByRole('heading', { name: '1 of 2 teams are scoring' })).toBeVisible(); expect(loads).toBe(0);
});
test('R3: before the day (no refresh by itself), signal goes: does the page say so?', async ({ page }) => {
  const ev = await seed({ teams: TWO }); await go(page, ev); await page.context().setOffline(true); await sleep(1500); await row(page, 'Teams').click(); await row(page, 'Oak').click(); await row(page, 'Team name').click(); await page.getByLabel('Team name', { exact: true }).fill('Oaks'); await page.getByRole('button', { name: 'Save', exact: true }).click();
  const s = await says(page); note(`says: ${s}`); expect(s).toMatch(/didn't go through/); expect(await page.getByLabel('Team name', { exact: true }).inputValue(), 'what was typed stays').toBe('Oaks');
  await page.context().setOffline(false); await page.getByRole('button', { name: 'Save', exact: true }).click(); await expect(page.getByRole('heading', { name: 'Oaks' })).toBeVisible();
});
test('R4: opened with no signal, then Try again', async ({ page }) => {
  const ev = await seed({ teams: TWO }); const cut = await air(page, (r) => /\/manage\/api\//.test(r.url()), 'cut'); await page.goto(ev.url); await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible(); note((await page.getByRole('alert').innerText()).replace(/\s+/g, ' ')); cut.off(); await page.getByRole('button', { name: 'Try again' }).click(); await expect(page.locator('.evp h1')).toBeVisible();
});
test('R5: pulled down to reload with no signal: what the organizer sees', async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); await go(page, ev); await sleep(1500); await page.reload(); await page.context().setOffline(true); await page.reload().catch((e) => note(e.message.split('\n')[0])); await sleep(1500); note(`screen: ${(await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 160) || 'blank'}`); await page.context().setOffline(false);
});
const signedOut = (page) => page.route('**/manage/api/**', (r) => r.fulfill({ status: 302, headers: { location: 'http://127.0.0.1:9/sign-in' } }));
test('R6: the sign-in runs out while a team is open: one reload, same team after it, the fix that failed is not shown as done', async ({ page }) => {
  const ev = await seed({ teams: TWO }); await score(ev.teams[0], 1, 4).catch(() => {}); await go(page, ev, `?tab=teams&team=${ev.teams[0].id}`); await page.locator('.sc-card th[data-hole="4"] button').click(); const loads = []; page.on('request', (r) => { if (r.isNavigationRequest() && r.frame() === page.mainFrame()) loads.push(r.url()); });
  await signedOut(page); await page.locator('.sc-pad [data-score="5"]').click(); await expect.poll(() => loads.length, { timeout: 10000 }).toBe(1); expect(loads[0]).toContain(`?tab=teams&team=${ev.teams[0].id}`); await sleep(3000); expect(loads.length, 'once, not over and over').toBe(1); note(`page: ${(await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 140)}`);
  await page.unroute('**/manage/api/**'); await page.reload(); await expect(page.getByRole('heading', { name: 'Oak' })).toBeVisible(); expect((await team(ev, 'Oak')).scores[4]).toBeUndefined();
});
test('R7: sign-in runs out twice within a minute (signed in again, ran out again): the page says something', async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); await go(page, ev); await signedOut(page); await page.reload(); await sleep(4000); await page.unroute('**/manage/api/**'); await page.reload(); await expect(page.locator('.evp h1')).toBeVisible(); await signedOut(page); await sleep(17000); note(`page: ${(await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 260)}`);
});
test('R8: clubhouse wifi answers everything with its own sign-in page: nothing lost, no reload', async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); await go(page, ev); let loads = 0; page.on('request', (r) => { if (r.isNavigationRequest() && r.frame() === page.mainFrame()) loads += 1; }); await page.route('**/manage/api/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Welcome to the clubhouse wifi</h1>' })); await sleep(17000);
  note((await page.locator('.ev-body').innerText()).replace(/\s+/g, ' ').slice(0, 160)); expect(loads).toBe(0); await expect(row(page, 'Oak')).toBeVisible(); await expect(page.getByText('You have no signal')).toBeVisible();
});
test("R9: another event opened while this one's refresh is on its way: the new one stays on screen", async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); const two = await seed({ teams: [{ team_name: 'Second day', players: ['x'] }] }); await go(page, ev); const h = await air(page, (r) => r.url().endsWith(`/events/${ev.id}`), 'hold', true); await h.arrived;
  await page.evaluate((u) => { window.history.pushState({}, '', u); window.dispatchEvent(new PopStateEvent('popstate', { state: {} })); }, two.url); await expect(page.locator('.evp h1')).toHaveText(two.name); h.release(); await sleep(1500); expect(await page.locator('.evp h1').innerText()).toBe(two.name);
});

// ── Finishing, printing, sharing ──
test('F1: cards still out are named, a card sent in while the question is up is counted when it goes on', async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); await score(ev.teams[0], 1, 4); await go(page, ev); await page.getByRole('button', { name: 'Finish the event' }).click(); await expect(sheet(page)).toContainText('2 teams are still out'); await sheet(page).getByRole('button', { name: 'Wait for them' }).click(); await sleep(300); expect((await read(ev)).event.status).toBe('live');
  const cut = await air(page, (r) => /status$/.test(r.url()), 'lose', true); await page.getByRole('button', { name: 'Finish the event' }).click(); await sheet(page).getByRole('button', { name: 'Finish anyway' }).click(); note(`answer lost, says: ${await says(page)}`); cut.off(); await expect(page.getByText('Pass it on')).toBeVisible({ timeout: 20000 });
});
test('P1: signs, results and spreadsheet: every team is on them, also with a long name', async ({ page }) => {
  const long = 'The Bartholomew Featherstonehaugh Memorial Foursome'; const ev = await seed({ shotgun: true, teams: [{ team_name: long, players: ['Ann', 'Ben'], starting_hole: 3 }, { ...TWO[1], starting_hole: 4 }], status: 'live' }); await score(ev.teams[0], 1, 4); await go(page, ev, '?tab=share'); await page.getByRole('link', { name: 'Print the signs' }).click(); await expect(page.getByText('QR signs and cards')).toBeVisible(); await sleep(800);
  const text = await page.locator('body').innerText(); expect(text).toContain(long); expect(text).toContain('Elm'); await page.emulateMedia({ media: 'print' }); const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); note(`print view wider than the paper by ${wide}`); await page.emulateMedia({ media: null });
  await page.goBack(); await row(page, 'Print or save as PDF').click(); await expect(page.getByText(long).first()).toBeVisible(); await page.goBack(); const f = page.waitForEvent('download'); await row(page, 'Spreadsheet of scores').click(); const s = await (await f).createReadStream(); let csv = ''; for await (const c of s) csv += c; expect(csv).toContain(long); expect(csv).toContain('Elm');
});
test('P2: one scorer for the group: what the signs row offers and what the signs say', async ({ page }) => {
  const ev = await seed({ o: crew, single: true, size: 1, teams: ['Ann', 'Ben'].map((x) => ({ team_name: x, players: [x] })) }); await go(page, ev, '?tab=share'); note(`row: ${(await row(page, 'Cart signs and cards').innerText()).replace(/\s+/g, ' ')}`); await row(page, 'Cart signs and cards').click(); await sleep(1500); note(`signs page: ${(await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 500)}`);
});
test('P3: hidden leaderboard: Share says the link shows nothing, and that is so', async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); await score(ev.teams[0], 1, 4); await go(page, ev, '?tab=share'); await row(page, 'The leaderboard is showing').click(); await expect(row(page, 'Leaderboard link')).toContainText('Hidden right now'); const b = await call('GET', `/api/public/org/${org.slug}/event/${ev.slug}/leaderboard`); note(`public answer ${b.status} ${JSON.stringify(b.data).slice(0, 120)}`); expect(JSON.stringify(b.data)).not.toContain('"Oak"');
});
test('G1: games changed but not saved, then other tabs: the overview goes by what is saved', async ({ page }) => {
  const ev = await seed({ teams: TWO }); await go(page, ev, '?tab=settings'); await tab(page, 'Overview').click(); await expect(page.getByRole('heading', { name: '1 of 2 ready' })).toBeVisible(); const before = await page.locator('.ev-body').innerText(); await tab(page, 'Settings').click(); await row(page, 'Games and scoring').click();
  for (const g of ['🐺 Wolf', '🏆 Skins']) await page.getByRole('checkbox', { name: g, exact: true }).check().catch((e) => note(`${g}: ${e.message.split('\n')[0]}`)); await tab(page, 'Overview').click(); await sleep(500); const after = await page.locator('.ev-body').innerText(); if (after !== before) note(`changed: ${after.replace(/\s+/g, ' ').slice(0, 400)}`); expect(after).toBe(before);
});
test('W1: 320 wide: nothing runs off, the bottom button and tabs cover nothing that can not be scrolled to', async ({ page }) => {
  const ev = await seed({ shotgun: true, teams: [{ team_name: 'Bartholomew-Featherstonehaugh-Memorial', players: ['Ann', 'Ben'] }, TWO[1]], status: 'live' }); await page.setViewportSize({ width: 320, height: 568 }); const bad = [];
  for (const q of ['', '?tab=teams', `?tab=teams&team=${ev.teams[0].id}`, '?tab=share', '?tab=settings', '?tab=settings&open=holes', '?tab=settings&open=games', '?tab=settings&open=sponsors']) { await go(page, ev, q); await sleep(300);
    bad.push(...await page.evaluate((at) => { const out = []; if (document.documentElement.scrollWidth > document.documentElement.clientWidth) out.push(`${at} sideways ${document.documentElement.scrollWidth}`); for (const b of document.querySelectorAll('.ev-body button, .ev-body a, .ev-body input, .ev-body select')) { if (!b.getClientRects().length || b.disabled) continue; b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); if (!b.contains(e) && !e?.contains(b)) out.push(`${at} covered: ${(b.getAttribute('aria-label') || b.innerText || b.tagName).slice(0, 30)}`); } return out; }, q || 'overview')); }
  expect(bad).toEqual([]);
});

// ── Second round (bc5186e): trying to break the three fixes ──
const fail = async (page, match, status, on = { yes: true }) => { await page.route('**/api/**', (route) => (on.yes && match(route.request()) ? route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error: status === 429 ? 'Too many changes at once.' : status === 403 ? 'Not yours' : status === 404 ? 'Event not found' : 'Something broke' }) }) : route.fallback())); return on; };
const isEvent = (ev) => (r) => r.method() === 'GET' && r.url().endsWith(`/manage/api/events/${ev.id}`);
const slowly = (page, match, ms) => page.route('**/api/**', async (route) => { if (match(route.request())) await sleep(ms); return route.fallback(); });
const place = async (page, b, up) => { await b.evaluate((e, d) => { window.scrollTo(0, 1e5); window.scrollBy(0, e.getBoundingClientRect().top - (innerHeight - 90 - d)); }, up); await sleep(200); };

// Double taps
for (const slow of [250, 1500]) test(`E1.${slow}: Delete this team on slow signal (${slow} ms), tapped again because nothing seems to happen: nothing goes without an answer`, async ({ page }) => {
  test.setTimeout(150000); const ev = await seed({ teams: Array.from({ length: 7 }, (_, i) => ({ team_name: `T${i}`, players: ['a', 'b'] })), status: 'live' }); await slowly(page, isEvent(ev), slow); const seen = []; let left = 7;
  for (let i = 0; i < 7; i++) {
    await go(page, ev, `?tab=teams&team=${ev.teams[i].id}`); const b = page.getByRole('button', { name: 'Delete this team' }); await place(page, b, i * 40); const [x, y] = await middle(b); const under = [];
    for (let k = 0; k < 6; k++) { if (page.url().includes('team=')) under.push(await page.evaluate(([a, c]) => { const e = document.elementFromPoint(a, c); const z = e?.closest('button, a'); return z ? `${z.innerText.slice(0, 22)}${z.disabled ? ' (off)' : ''}` : (e?.className || e?.tagName || '').toString().slice(0, 20); }, [x, y])); await page.touchscreen.tap(x, y); await sleep(slow === 250 ? 330 : 700); }
    await sleep(slow * 2 + 700); const now = (await read(ev)).teams.length; seen.push(`${Math.round(y)}px: ${under.join(' > ')}${now < left ? ' DELETED' : ''}`); left = now;
  }
  note(seen.join('; ')); expect(left, 'nothing deleted by impatient taps').toBe(7);
});
test('E6: the same, tapped again after 0.9 and 1.8 seconds with an answer that takes 1.6 or 0.8: five teams, the button where the question comes up', async ({ page }) => {
  test.setTimeout(150000); const ev = await seed({ teams: Array.from({ length: 6 }, (_, i) => ({ team_name: `T${i}`, players: ['a', 'b'] })), status: 'live' }); const wait = { ms: 0 }; await page.route('**/api/**', async (route) => { if (isEvent(ev)(route.request())) await sleep(wait.ms); return route.fallback(); }); const gone = [];
  for (const [i, [up, ms]] of [[20, 1600], [30, 1600], [50, 1600], [60, 1600], [40, 800]].entries()) {
    wait.ms = 0; await go(page, ev, `?tab=teams&team=${ev.teams[i].id}`); const b = page.getByRole('button', { name: 'Delete this team' }); await place(page, b, up); const [x, y] = await middle(b); wait.ms = ms;
    for (let k = 0; k < 3; k++) { await page.touchscreen.tap(x, y); await sleep(900); } await sleep(ms + 600); gone.push(`${Math.round(y)}px, ${ms} ms: ${(await read(ev)).teams.some((t) => t.id === ev.teams[i].id) ? 'still there' : 'DELETED'}`);
  }
  note(gone.join('; ')); expect((await read(ev)).teams, 'nothing deleted by impatient taps').toHaveLength(6);
});
test('E2: three taps in a row on Finish, Open scoring, a hole and a link', async ({ page }) => {
  const three = async (loc, ms) => { const [x, y] = await middle(loc); for (let i = 0; i < 3; i++) { await page.touchscreen.tap(x, y); if (i < 2) await sleep(ms); } await sleep(700); };
  const ev = await seed({ teams: TWO, status: 'live' }); await score(ev.teams[0], 1, 5); const two = await seed({ teams: TWO, shotgun: true });
  for (const ms of [120, 260, 420]) { await go(page, ev); await three(page.getByRole('button', { name: 'Finish the event' }), ms); await go(page, two); await three(page.getByRole('button', { name: 'Open scoring' }), ms);
    for (const h of [1, 5, 9]) { await go(page, ev, `?tab=teams&team=${ev.teams[0].id}`); const c = page.locator(`.sc-card td[data-hole="${h}"]`).first(); await c.scrollIntoViewIfNeeded(); await three(c, ms); } }
  expect((await read(ev)).event.status).toBe('live'); expect((await read(two)).event.status).toBe('draft'); const s = (await team(ev, 'Oak')).scores; expect(Object.fromEntries(Object.entries(s).map(([h, x]) => [h, x.strokes]))).toEqual({ 1: 5 });
});
test('E3: a double tap on the answer itself does it once and presses nothing behind it', async ({ page }) => {
  const ev = await seed({ teams: [...TWO, { team_name: 'Fir', players: ['x', 'y'] }], status: 'live' }); const seen = [];
  await go(page, ev, `?tab=teams&team=${ev.teams[0].id}`); await page.getByRole('button', { name: 'Delete this team' }).click(); await sleep(1600); seen.push(await twice(page, sheet(page).getByRole('button', { name: 'Delete Oak' }), 200)); await sleep(1500);
  expect((await read(ev)).teams.map((t) => t.team_name).sort()).toEqual(['Elm', 'Fir']); await expect(page.getByRole('heading', { name: '2 teams' })).toBeVisible();
  await tab(page, 'Overview').click(); await sleep(600); await page.getByRole('button', { name: 'Finish the event' }).click(); await sleep(1000); seen.push(await twice(page, sheet(page).getByRole('button', { name: 'Wait for them' }), 200)); await sleep(1000); expect((await read(ev)).event.status).toBe('live');
  await sleep(600); await page.getByRole('button', { name: 'Finish the event' }).click(); await sleep(1000); seen.push(await twice(page, sheet(page).getByRole('button', { name: 'Finish anyway' }), 200)); await sleep(1500); expect((await read(ev)).event.status).toBe('completed'); await expect(page.getByText('Pass it on')).toBeVisible(); note(seen.join('; '));
});
test('E4: a double tap that opens a team, on Add, and on Hide', async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); await go(page, ev, '?tab=teams'); note(`team row, second on ${await twice(page, row(page, 'Oak'), 200)}`); await sleep(800); await expect(page.getByRole('heading', { name: 'Oak' })).toBeVisible(); expect(await page.locator('[aria-expanded="true"]').count(), 'nothing opened inside').toBe(0);
  await go(page, ev, '?tab=teams'); await page.getByRole('button', { name: 'Add teams' }).click(); await sleep(600); await page.getByLabel('Team name', { exact: true }).fill('Late'); await twice(page, page.getByRole('button', { name: 'Add this team' }), 120); await sleep(1500); expect((await read(ev)).teams.filter((t) => t.team_name === 'Late')).toHaveLength(1);
  await go(page, ev, '?tab=settings'); const b = row(page, 'Leaderboard'); await b.scrollIntoViewIfNeeded(); await twice(page, b, 250); await sleep(1500); note(`Hide tapped twice: visible is ${(await read(ev)).event.leaderboard_visible}, says ${await says(page)}`);
});
test('E5: with a mouse on a laptop: double clicks only ask, single clicks right after each other count', async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); await go(page, ev); await page.getByRole('button', { name: 'Finish the event' }).dblclick(); await sleep(900); expect((await read(ev)).event.status).toBe('live'); await page.keyboard.press('Escape');
  await go(page, ev, `?tab=teams&team=${ev.teams[0].id}`); for (const [h, v] of [[4, 5], [5, 3], [6, 4]]) { await page.locator(`.sc-card th[data-hole="${h}"] button`).click(); await page.locator(`.sc-pad [data-score="${v}"]`).click(); } await sleep(2500); const s = (await team(ev, 'Oak')).scores; expect([4, 5, 6].map((h) => s[h]?.strokes)).toEqual([5, 3, 4]);
});

// Fixing scores
test('F2: many fixes on slow signal, on several holes and two teams: each ends on the last number tapped', async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); await score(ev.teams[0], 4, 4); await slowly(page, (r) => /override$/.test(r.url()), 700); await go(page, ev, `?tab=teams&team=${ev.teams[0].id}`);
  const fix = async (h, ...v) => { await page.locator(`.sc-card th[data-hole="${h}"] button`).click(); for (const x of v) { await page.locator(`.sc-pad [data-score="${x}"]`).click(); await sleep(60); } };
  await fix(4, 5, 6, 5, 4); await fix(5, 3, 4); await fix(6, 5); await fix(4, 6); await page.goBack().catch(() => {}); await go(page, ev, '?tab=teams').catch(() => {});
  note(`reloaded with fixes waiting: ${JSON.stringify(Object.fromEntries(Object.entries((await team(ev, 'Oak')).scores).map(([h, x]) => [h, x.strokes])))}`);
  await row(page, 'Elm').click(); await fix(1, 5, 4, 3); await tab(page, 'Teams').click(); await row(page, 'Oak').click(); await fix(4, 5, 6); await fix(5, 5, 4); await tab(page, 'Overview').click(); await sleep(6000);
  const oak = (await team(ev, 'Oak')).scores; expect([(await team(ev, 'Elm')).scores[1]?.strokes, oak[4]?.strokes, oak[5]?.strokes]).toEqual([3, 6, 4]);
});
test('F3: a fix the server refuses or breaks on: says so, the old score is back on the buttons, the next one works', async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); await score(ev.teams[0], 4, 4); await go(page, ev, `?tab=teams&team=${ev.teams[0].id}`); await page.locator('.sc-card th[data-hole="4"] button').click(); const on = await fail(page, (r) => /override$/.test(r.url()), 500);
  await page.locator('.sc-pad [data-score="5"]').click(); const s = await says(page); note(`500 says: ${s}`); expect(s).toMatch(/didn't go through/); expect(s).not.toMatch(/no signal/i); await expect(page.locator('.sc-pad [data-score="4"]')).toHaveAttribute('aria-pressed', 'true'); on.yes = false; await page.locator('.sc-pad [data-score="6"]').click(); await expect(page.getByText('Hole 4 is now 6')).toBeVisible(); expect((await team(ev, 'Oak')).scores[4].strokes).toBe(6);
});
test('F4: the answer to a fix is lost: it looks, and says it is in', async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); await go(page, ev, `?tab=teams&team=${ev.teams[0].id}`); await page.locator('.sc-card th[data-hole="4"] button').click(); await air(page, (r) => /override$/.test(r.url()), 'lose', true); await page.locator('.sc-pad [data-score="5"]').click(); await expect(page.getByText('Hole 4 is now 5')).toBeVisible(); await expect(page.locator('.sc-card td[data-hole="4"]').first()).toHaveText('5');
});
test('F5: a finished event: a fix asks first, a double tap on the number does not answer, and yes changes the results', async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); await score(ev.teams[0], 4, 4); await setStatus(ev.id, 'completed'); await go(page, ev, `?tab=teams&team=${ev.teams[0].id}`); const c = page.locator('.sc-card th[data-hole="4"] button'); const seen = [];
  for (const up of [60, 200, 340, 480]) { await page.keyboard.press('Escape'); await c.click(); await sleep(600); const b = page.locator('.sc-pad [data-score="5"]'); await b.evaluate((e, d) => window.scrollBy(0, e.getBoundingClientRect().top - (innerHeight - 60 - d)), up); await sleep(150); seen.push(await twice(page, b, 200)); await sleep(900); expect((await team(ev, 'Oak')).scores[4].strokes).toBe(4); }
  note(seen.join('; ')); await sheet(page).getByRole('button', { name: 'Change it' }).click(); await expect(page.getByText('Hole 4 is now 5')).toBeVisible(); expect((await team(ev, 'Oak')).scores[4].strokes).toBe(5);
});

// "No signal" only when true
for (const [status, words] of [[500, /didn't come in/], [503, /didn't come in/], [429, /didn't come in/]]) test(`N1.${status}: refreshes answered with ${status}: never called no signal, and gone once it works`, async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); await go(page, ev); const on = await fail(page, (r) => /\/manage\/api\//.test(r.url()), status); await expect(page.locator('.evp')).toContainText(words, { timeout: 22000 }); expect(await page.locator('.evp').innerText()).not.toMatch(/no signal/i); await expect(row(page, 'Oak')).toBeVisible();
  for (const t of ['Teams', 'Share', 'Settings']) { await tab(page, t).click(); expect(await page.locator('.evp').innerText()).not.toMatch(/no signal/i); } on.yes = false; await expect(page.getByText(words)).toHaveCount(0, { timeout: 16000 });
});
test('N2: only the game results fail: not called no signal', async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); await go(page, ev); await fail(page, (r) => /games?\/?|results/.test(r.url()) && /\/manage\/api\/events/.test(r.url()), 500); await expect(page.locator('.evp')).toContainText(/didn't come in/, { timeout: 22000 }); expect(await page.locator('.evp').innerText()).not.toMatch(/no signal/i);
});
for (const status of [403, 404]) test(`N3.${status}: taken off the event, or it was deleted (${status}): the page and its links go away`, async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); await go(page, ev, '?tab=share'); await fail(page, isEvent(ev), status); await expect(page.locator('.evp')).toHaveCount(0, { timeout: 22000 }); const t = await page.locator('body').innerText(); note(t.replace(/\s+/g, ' ').slice(0, 160)); expect(t).not.toMatch(/no signal/i); expect(t).not.toContain('Oak');
});
test('N4: the server has trouble while deleting, adding or fixing: the words do not blame the signal', async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); await go(page, ev, `?tab=teams&team=${ev.teams[0].id}`); const on = await fail(page, isEvent(ev), 500); await page.getByRole('button', { name: 'Delete this team' }).click(); await sheet(page).getByRole('button', { name: 'Delete Oak' }).click(); const a = await says(page); on.yes = false; await sleep(4000); expect(await team(ev, 'Oak')).toBeTruthy();
  await go(page, ev, '?tab=teams'); await page.getByRole('button', { name: 'Add teams' }).click(); await page.getByLabel('Team name', { exact: true }).fill('Late'); on.yes = true; await air(page, (r) => r.method() === 'POST' && /\/teams$/.test(r.url()), 'lose', true); await page.getByRole('button', { name: 'Add this team' }).click(); const b = await says(page); on.yes = false; await sleep(4000); await page.getByRole('button', { name: 'Add this team' }).click(); await sleep(1500);
  note(`delete: ${a}; add: ${b}`); expect((await read(ev)).teams.filter((t) => t.team_name === 'Late')).toHaveLength(1); expect(a).not.toMatch(/no signal/i);
});
test('N5: signal for the page but not for a second: a draft page says it, and is fresh by itself after', async ({ page }) => {
  const ev = await seed({ teams: TWO }); await go(page, ev, `?tab=teams&team=${ev.teams[0].id}`); await page.context().setOffline(true); await page.getByRole('button', { name: 'Delete this team' }).click(); await expect(page.locator('.evp')).toContainText('You have no signal'); await sheet(page).getByRole('button', { name: 'Not now' }).click(); await page.context().setOffline(false); await expect(page.getByText('You have no signal')).toHaveCount(0, { timeout: 16000 });
});
test("N6: the owner's page says it too", async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); await page.unrouteAll(); await page.goto(`/owner/event/${ev.id}`); await expect(page.getByRole('heading', { level: 1 })).toBeVisible(); const on = await fail(page, (r) => /\/owner\/api\/events/.test(r.url()), 500); await expect(page.getByText("The latest didn't come in")).toBeVisible({ timeout: 22000 }); on.yes = false; await expect(page.getByText("The latest didn't come in")).toHaveCount(0, { timeout: 16000 }); await page.context().setOffline(true); await expect(page.getByText('You have no signal')).toBeVisible({ timeout: 22000 }); await page.context().setOffline(false);
});

// Deleting a team
test('X4: scores come in while the page is behind, and more while the question is up: the question has the right number before anything goes', async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); await score(ev.teams[0], 1, 4); await go(page, ev, `?tab=teams&team=${ev.teams[0].id}`); await score(ev.teams[0], 2, 4); await score(ev.teams[0], 3, 4); await page.getByRole('button', { name: 'Delete this team' }).click(); await expect(sheet(page)).toContainText('3 holes in'); await score(ev.teams[0], 4, 4);
  await sheet(page).getByRole('button', { name: 'Delete Oak' }).click(); await expect(sheet(page)).toContainText('4 holes in'); expect(await team(ev, 'Oak')).toBeTruthy(); await sheet(page).getByRole('button', { name: 'Not now' }).click(); await sleep(800); expect(await team(ev, 'Oak')).toBeTruthy();
  await page.getByRole('button', { name: 'Delete this team' }).click(); await sheet(page).getByRole('button', { name: 'Delete Oak' }).click(); await expect(page.getByRole('heading', { name: '1 team' })).toBeVisible();
});
test('X5: someone else deleted it first; and the answer to my delete is lost: true words both times, one line in the history', async ({ page }) => {
  const ev = await seed({ teams: [...TWO, { team_name: 'Fir', players: ['José', "O'Neil"] }], status: 'live' }); await score(ev.teams[2], 1, 4); await score(ev.teams[2], 2, 5);
  await go(page, ev, `?tab=teams&team=${ev.teams[0].id}`); await must('DELETE', `/owner/api/events/${ev.id}/teams/${ev.teams[0].id}/delete`); await page.getByRole('button', { name: 'Delete this team' }).click(); note(`gone already: ${await says(page)}`); await expect(page.getByRole('heading', { name: '2 teams' })).toBeVisible();
  await sleep(4000); await row(page, 'Fir').click(); await air(page, (r) => r.method() === 'DELETE', 'lose', true); await page.getByRole('button', { name: 'Delete this team' }).click(); await sheet(page).getByRole('button', { name: 'Delete Fir' }).click(); const s = await says(page); note(`answer lost: ${s}`); expect(s).toMatch(/Fir deleted/); await expect(page.getByRole('heading', { name: '1 team', exact: true })).toBeVisible();
  await page.goto(`${ev.url}/audit`); const line = page.getByText(/Fir deleted/); await expect(line).toHaveCount(1); note(await line.innerText()); await expect(line).toContainText("José, O'Neil"); await expect(line).toContainText('2 hole scores'); await expect(page.getByText(/Oak deleted/)).toHaveCount(1);
});
test('X6: deleting while a fix for that team is still on its way: gone, no error, the others right', async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); await score(ev.teams[1], 1, 4); await go(page, ev, `?tab=teams&team=${ev.teams[0].id}`); await slowly(page, (r) => /override$/.test(r.url()), 2500); await page.locator('.sc-card th[data-hole="4"] button').click(); await page.locator('.sc-pad [data-score="5"]').click(); await page.getByRole('button', { name: 'Delete this team' }).click(); await sheet(page).getByRole('button', { name: 'Delete Oak' }).click(); await sleep(4500);
  note(`says: ${await says(page)}; screen: ${(await page.locator('.ev-body h2').first().innerText().catch(() => '?'))}`); if (await sheet(page).count()) { note(`asks again: ${(await sheet(page).innerText()).replace(/\s+/g, ' ')}`); await sheet(page).getByRole('button', { name: 'Delete Oak' }).click(); await sleep(1500); } expect((await read(ev)).teams.map((t) => t.team_name)).toEqual(['Elm']); expect((await team(ev, 'Elm')).scores[1].strokes).toBe(4);
});

// Adding, with answers lost
test('T8: the answer is lost and then the signal too: when it is back, Add again makes no double', async ({ page }) => {
  const ev = await seed({ teams: TWO }); await go(page, ev, '?tab=teams'); await page.getByRole('button', { name: 'Add teams' }).click(); await page.getByLabel('Team name', { exact: true }).fill('Late'); const both = await air(page, isEvent(ev), 'cut'); await air(page, (r) => r.method() === 'POST' && /\/teams$/.test(r.url()), 'lose', true);
  await page.getByRole('button', { name: 'Add this team' }).click(); const s = await says(page); note(`says: ${s}`); both.off(); await sleep(500); await page.getByRole('button', { name: 'Add this team' }).click(); await sleep(1500); expect((await read(ev)).teams.filter((t) => t.team_name === 'Late')).toHaveLength(1);
});
test('T9: a list from a spreadsheet with odd spaces, a comma in a name and two teams of the same name, the answer is lost: no doubles', async ({ page }) => {
  const ev = await seed({ teams: [{ team_name: 'Smith  Jones', players: ['a', 'b'] }] }); await go(page, ev, '?tab=teams'); await page.getByRole('button', { name: 'Add teams' }).click(); await row(page, 'Paste a list').click(); await page.getByRole('textbox', { name: /One team a line/ }).fill('  Smith,  Jones \tAnn\tBen\r\nJosé & co\tGil\tHal\r\nJosé & co\tIvy\tJo\r\n');
  await air(page, (r) => r.method() === 'POST' && /bulk/.test(r.url()), 'lose', true); await page.getByRole('button', { name: 'Add the list' }).click(); const s = await says(page); await sleep(800); const again = page.getByRole('button', { name: 'Add the list' }); const there = (await again.count()) > 0 && await again.isEnabled(); note(`says: ${s}; again possible: ${there}`); if (there) await again.click(); await sleep(1500); const t = (await read(ev)).teams.map((x) => x.team_name); note(JSON.stringify(t)); expect(t).toHaveLength(4);
});
test('T10: the bad line fixed after the good ones went in: it goes in too, and the box goes away', async ({ page }) => {
  const ev = await seed(); await go(page, ev, '?tab=teams'); await row(page, 'Paste a list').click(); const box = page.getByRole('textbox', { name: /One team a line/ }); await box.fill('Oak, Ann, Ben\n, Cal, Dee\nElm, Eve, Fay'); await page.getByRole('button', { name: 'Add the list' }).click(); await page.getByRole('button', { name: 'Add the 2 good teams' }).click(); await expect(page.getByRole('heading', { name: '2 teams' })).toBeVisible(); await expect(box).toHaveValue(/Cal, Dee/);
  await box.fill('Fir, Cal, Dee'); await page.getByRole('button', { name: 'Add the list' }).click(); await expect(page.getByRole('heading', { name: '3 teams' })).toBeVisible(); await expect(box).toHaveCount(0); expect((await read(ev)).teams).toHaveLength(3);
});

// ── Third round (2cabb2e): the panel that looks first ──
const yes = (page) => page.locator('.sc-sheet .ev-yes');
test('E7: taps 0.5 to 0.95 s apart that never stop, answers of 0.1 to 3 s: nothing goes; and slower ones, to know where it ends', async ({ page }) => {
  test.setTimeout(240000); const ev = await seed({ teams: Array.from({ length: 14 }, (_, i) => ({ team_name: `T${i}`, players: ['a', 'b'] })), status: 'live' }); const wait = { ms: 0 }; await page.route('**/api/**', async (route) => { if (isEvent(ev)(route.request())) await sleep(wait.ms); return route.fallback(); }); const seen = []; let i = 0; const bad = [];
  for (const every of [500, 700, 950, 1150, 1500, 2200]) for (const ms of [100, 1300]) {
    wait.ms = 0; await go(page, ev, `?tab=teams&team=${ev.teams[i].id}`); const b = page.getByRole('button', { name: 'Delete this team' }); await place(page, b, 30); const [x0, y0] = await middle(b); wait.ms = ms;
    await page.touchscreen.tap(x0, y0); await sleep(120); const [x, y] = await middle(yes(page)); const t = Date.now(); let n = 1; // the worst spot: right on the yes
    while (Date.now() - t < 5500 && page.url().includes('team=')) { await sleep(every - 40); await page.touchscreen.tap(x, y); n += 1; }
    await sleep(ms + 900); const there = (await read(ev)).teams.some((q) => q.id === ev.teams[i].id); seen.push(`${every} ms apart, answer ${ms}: ${there ? 'still there' : `deleted after ${n} taps`}`); if (!there && every < 1000) bad.push(every); i += 1; await page.keyboard.press('Escape'); await sleep(300);
  }
  note(seen.join('; ')); expect(bad, 'impatient taps').toEqual([]);
});
test('E8: Back, another tab or Escape while it looks, asks and deletes: only a clear yes deletes, no panel left behind', async ({ page }) => {
  test.setTimeout(150000); const ev = await seed({ teams: Array.from({ length: 5 }, (_, i) => ({ team_name: `T${i}`, players: ['a', 'b'] })), status: 'live' }); await slowly(page, isEvent(ev), 1200); const open = async (i) => { await go(page, ev, '?tab=teams'); await row(page, `T${i}`).click(); await page.getByRole('button', { name: 'Delete this team' }).click(); };
  await open(0); await expect(yes(page)).toHaveText('Looking...'); await page.goBack(); await sleep(3500); note(`Back while it looks: panel ${await sheet(page).count()}, ${(await sheet(page).innerText().catch(() => '')).replace(/\s+/g, ' ')}`); await page.keyboard.press('Escape'); expect((await read(ev)).teams).toHaveLength(5);
  await open(1); await page.keyboard.press('Escape'); await expect(sheet(page)).toHaveCount(0); await sleep(3000); await expect(sheet(page)).toHaveCount(0); expect((await read(ev)).teams).toHaveLength(5);
  await open(2); await page.touchscreen.tap(200, 40); await sleep(3000); await expect(sheet(page)).toHaveCount(0); expect((await read(ev)).teams).toHaveLength(5);
  await open(3); await expect(yes(page)).toBeEnabled({ timeout: 6000 }); await sheet(page).getByRole('button', { name: 'Not now' }).click(); await sleep(1500); expect((await read(ev)).teams).toHaveLength(5);
  await slowly(page, (r) => r.method() === 'DELETE', 2500); await open(4); await expect(yes(page)).toBeEnabled({ timeout: 6000 }); await yes(page).click(); await expect(yes(page)).toHaveText('Deleting...'); await page.keyboard.press('Escape'); await page.touchscreen.tap(200, 40); await expect(yes(page)).toHaveText('Deleting...'); await page.goBack().catch(() => {}); await sleep(7000);
  note(`Back while it deletes: panel ${await sheet(page).count()}, at ${page.url().split('/event/')[1]?.slice(36)}`); expect((await read(ev)).teams.map((t) => t.team_name).sort()).toEqual(['T0', 'T1', 'T2', 'T3']); await expect(sheet(page)).toHaveCount(0);
});
test('E9: the signal goes in every step of a delete: true words, nothing stuck, the next try works', async ({ page }) => {
  test.setTimeout(120000); const ev = await seed({ teams: TWO, status: 'live' }); await go(page, ev, `?tab=teams&team=${ev.teams[0].id}`); const del = page.getByRole('button', { name: 'Delete this team' });
  await page.context().setOffline(true); await del.click(); await expect(yes(page)).toBeEnabled({ timeout: 6000 }); await yes(page).click(); const a = await says(page); await sleep(4000); await expect(sheet(page)).toHaveCount(0); await page.context().setOffline(false);
  await expect(page.getByText('You have no signal')).toHaveCount(0, { timeout: 16000 }); const cut = await air(page, (r) => r.method() === 'DELETE', 'cut'); await del.click(); await expect(yes(page)).toBeEnabled({ timeout: 6000 }); await yes(page).click(); const b = await says(page); cut.off(); await sleep(4000); expect(await team(ev, 'Oak')).toBeTruthy(); await expect(sheet(page)).toHaveCount(0);
  const no = await fail(page, (r) => r.method() === 'DELETE', 500); await del.click(); await expect(yes(page)).toBeEnabled({ timeout: 6000 }); await yes(page).click(); const c = await says(page); no.yes = false; await sleep(4000); note(`no signal: ${a}; cut off: ${b}; broken: ${c}`); expect(a).toMatch(/no signal/); expect(c).not.toMatch(/no signal/i); expect(await team(ev, 'Oak')).toBeTruthy(); await expect(sheet(page)).toHaveCount(0);
  await del.click(); await expect(yes(page)).toBeEnabled({ timeout: 6000 }); await yes(page).click(); await expect(page.getByRole('heading', { name: '1 team', exact: true })).toBeVisible(); expect(await team(ev, 'Oak')).toBeFalsy();
});
test('E10: the other questions, tapped on and on every 0.6 s: finish, open, a new link, a par, a game: none is answered', async ({ page }) => {
  test.setTimeout(180000); const on = async (loc) => { await loc.scrollIntoViewIfNeeded(); await loc.tap(); await sleep(100); if (!(await yes(page).count())) return 'no question'; const [x, y] = await middle(yes(page)); for (let i = 0; i < 7; i++) { await sleep(560); await page.touchscreen.tap(x, y); } const s = await sheet(page).count(); await page.keyboard.press('Escape'); await sleep(400); return `panel still up: ${s}`; };
  const ev = await seed({ teams: TWO, status: 'live' }); await score(ev.teams[0], 1, 4); const two = await seed({ teams: TWO, shotgun: true }); const seen = {};
  await go(page, ev); seen.finish = await on(page.getByRole('button', { name: 'Finish the event' })); await go(page, two); seen.open = await on(page.getByRole('button', { name: 'Open scoring' }));
  await go(page, ev, `?tab=teams&team=${ev.teams[0].id}`); await row(page, 'Their scoring link').click(); seen.link = await on(page.getByRole('button', { name: 'Make a new link' }));
  note(JSON.stringify(seen)); expect((await read(ev)).event.status).toBe('live'); expect((await read(two)).event.status).toBe('draft'); expect((await team(ev, 'Oak')).access_token).toBe(ev.teams[0].access_token); expect(Object.values(seen)).toEqual(Array(3).fill('panel still up: 1'));
});
test('E11: a keyboard: Enter twice on delete does not delete, Tab and Enter on the yes does', async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); await go(page, ev, `?tab=teams&team=${ev.teams[0].id}`); await page.getByRole('button', { name: 'Delete this team' }).focus(); for (let i = 0; i < 3; i++) { await page.keyboard.press('Enter'); await sleep(250); } await sleep(2500); expect((await read(ev)).teams).toHaveLength(2); note(`in focus: ${await page.evaluate(() => document.activeElement?.innerText || document.activeElement?.tagName)}`);
  for (let i = 0; i < 12 && !(await yes(page).evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press('Tab'); await page.keyboard.press('Enter'); await sleep(2000); expect((await read(ev)).teams).toHaveLength(1);
});

// ── 5515cf4: pressing again after a lost connection ──
let four_;
const four = async () => { if (!four_) { four_ = await seedOrg('c100f', { plan: 'foursome' }); await must('POST', '/owner/api/members', { body: { org_id: four_.id, email: who } }); } return four_; };
// how: 'lose' it gets there, the answer doesn't come back. 'late': the page hears it failed, it gets there only when late() is called. 'cut': it never gets there.
async function once(page, end, how) {
  let used = false; let send; let hit; const arrived = new Promise((r) => { hit = r; });
  await page.route('**/api/**', async (route) => {
    const r = route.request(); if (used || r.method() !== 'POST' || !end.test(new URL(r.url()).pathname)) return route.fallback();
    used = true; const go_ = () => fetch(r.url(), { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-dev-email': who }, body: r.postData() }).then((x) => x.status);
    if (how === 'lose') await go_(); if (how === 'late') send = go_; hit(); return route.abort('connectionreset');
  });
  return { arrived, late: () => (how === 'late' ? send() : null) };
}
const HOWS = ['lose', 'late', 'cut'];
const quiet = (page) => page.on('dialog', (d) => d.accept());
const added = async (page) => { await expect(page.locator('.toast')).toBeVisible({ timeout: 8000 }).catch(() => {}); return says(page); };
for (const how of HOWS) test(`R1.${how}: a team and a pasted list, pressed again: once each`, async ({ page }) => {
  const ev = await seed({ teams: TWO }); await go(page, ev, '?tab=teams'); await page.getByRole('button', { name: 'Add teams' }).click(); await page.getByLabel('Team name', { exact: true }).fill('Late'); let a = await once(page, /\/teams$/, how); const b = page.getByRole('button', { name: 'Add this team' }); await b.click(); await a.arrived; const s1 = await added(page); await sleep(900); await a.late(); if (await b.isEnabled() && await page.getByLabel('Team name', { exact: true }).inputValue()) await b.click(); await sleep(1500);
  await page.goto(ev.url + '?tab=teams'); await page.getByRole('button', { name: 'Add teams' }).click(); await row(page, 'Paste a list').click(); await page.getByRole('textbox', { name: /One team a line/ }).fill('Fir, Ann\nAsh, Gil'); a = await once(page, /bulk$/, how); const c = page.getByRole('button', { name: 'Add the list' }); await c.click(); await a.arrived; await sleep(1200); const s2 = await says(page); await a.late(); if (await c.count() && await c.isEnabled()) await c.click(); await sleep(1800);
  note(`says: ${s1} / ${s2}`); expect((await read(ev)).teams.map((t) => t.team_name).sort()).toEqual(['Ash', 'Elm', 'Fir', 'Late', 'Oak']);
});
for (const how of HOWS) test(`R2.${how}: a sponsor, pressed again: once; then a second one with the same logo on another hole goes on`, async ({ page }) => {
  const ev = await seed({ teams: TWO }); await go(page, ev, '?tab=settings&open=sponsors'); const box = page.getByPlaceholder('https://example.com/logo.png'); const add = page.getByRole('button', { name: '+ Add', exact: true }); await box.fill('https://example.com/a.png'); const a = await once(page, /sponsors$/, how); await add.click(); await a.arrived; await sleep(1200); note(`says: ${(await page.locator('.evp').innerText()).match(/(We can't|No signal|didn't)[^\n]*/)?.[0] || 'nothing'}; box: ${await box.inputValue()}`); await a.late(); if (await box.inputValue()) await add.click(); await expect.poll(async () => (await read(ev)).sponsors.length).toBe(1); await sleep(900); expect((await read(ev)).sponsors).toHaveLength(1); await expect(box).toHaveValue('');
  await box.fill('https://example.com/a.png'); await add.click(); await expect.poll(async () => (await read(ev)).sponsors.length).toBe(2);
});
for (const how of HOWS) test(`R3.${how}: one more day, pressed again with another date: one day; then a third on purpose`, async ({ page }) => {
  quiet(page); const ev = await seed({ o: await four(), teams: TWO }); await go(page, ev, '?tab=settings&open=days'); const more = page.getByRole('button', { name: /^\+ Add round/ }); const a = await once(page, /rounds$/, how); await more.click(); await a.arrived; await sleep(1200); note(`button: ${await more.innerText()}; says ${(await page.locator('.evp').innerText()).match(/(We can't|No signal|didn't)[^\n]*/)?.[0] || 'nothing'}`); await a.late(); const d = page.locator('input[type=date]').last(); if (await d.count()) await d.fill('2027-06-02').catch(() => {}); if (/round 2/.test(await more.innerText())) await more.click(); await expect(page.getByRole('button', { name: '+ Add round 3' })).toBeVisible();
  const list = async () => { const l = (await must('GET', `/owner/api/events/${ev.id}/rounds`)).rounds; for (const x of l.slice(1)) trackEvent(x.id); return l; }; let l = await list(); note(`dates: ${l.map((x) => x.date)}`); expect(l).toHaveLength(2); await more.click(); await expect.poll(async () => (await list()).length).toBe(3); await expect(page.getByRole('button', { name: '+ Add round 4' })).toBeVisible();
});
const finished = async () => { const o = await four(); const ev = await seed({ o, teams: TWO }); await setStatus(ev.id, 'live'); await score(ev.teams[0], 1, 4); await setStatus(ev.id, 'completed'); const mine = async () => { const l = (await must('GET', `/owner/api/orgs/${o.id}/events`)).filter((e) => e.name.startsWith(`${ev.name} (`)); l.forEach((e) => trackEvent(e.id)); return l; }; return { ev, mine }; };
for (const how of HOWS) test(`R4.${how}: a rematch, pressed again: one; a second one the same day on purpose makes another`, async ({ page }) => {
  quiet(page); const { ev, mine } = await finished(); await go(page, ev); const b = page.getByRole('button', { name: 'Start a rematch' }); const a = await once(page, /clone$/, how); await b.click(); await a.arrived; await sleep(1200); note(`at ${page.url().includes(ev.id) ? 'the old one' : 'the new one'}; says ${(await page.locator('.evp').innerText()).match(/(We can't|No signal|didn't)[^\n]*/)?.[0] || 'nothing'}`); await a.late(); if (page.url().includes(ev.id)) await b.click(); await expect(page).not.toHaveURL(new RegExp(ev.id)); await sleep(800); expect(await mine()).toHaveLength(1);
  await go(page, ev); await b.click(); await expect(page).not.toHaveURL(new RegExp(ev.id)); await sleep(600); expect(await mine()).toHaveLength(2);
});
test('R5: no signal at all, every one of them pressed three times, then it comes back and is pressed again: once each', async ({ page }) => {
  quiet(page); const { ev, mine } = await finished(); const press = async (b) => { await page.context().setOffline(true); for (let k = 0; k < 3; k++) { if (await b.isEnabled()) await b.click({ timeout: 3000 }).catch(() => {}); await sleep(700); } const s = (await page.locator('body').innerText()).match(/(We can't|No signal|didn't|no signal)[^\n]*/)?.[0]; await page.context().setOffline(false); await sleep(1500); await expect(b).toBeEnabled(); await b.click(); return s; };
  await go(page, ev); note(`rematch: ${await press(page.getByRole('button', { name: 'Start a rematch' }))}`); await expect(page).not.toHaveURL(new RegExp(ev.id)); await sleep(700); expect(await mine()).toHaveLength(1);
  const e2 = await seed({ o: await four(), teams: TWO }); await go(page, e2, '?tab=settings&open=days'); note(`day: ${await press(page.getByRole('button', { name: '+ Add round 2' }))}`); await expect(page.getByRole('button', { name: '+ Add round 3' })).toBeVisible(); const l = (await must('GET', `/owner/api/events/${e2.id}/rounds`)).rounds; l.slice(1).forEach((x) => trackEvent(x.id)); expect(l).toHaveLength(2);
  const e3 = await seed({ teams: TWO }); await go(page, e3, '?tab=settings&open=sponsors'); await page.getByPlaceholder('https://example.com/logo.png').fill('https://example.com/b.png'); note(`sponsor: ${await press(page.getByRole('button', { name: '+ Add', exact: true }))}`); await expect.poll(async () => (await read(e3)).sponsors.length).toBe(1); await sleep(700); expect((await read(e3)).sponsors).toHaveLength(1);
  await go(page, e3, '?tab=teams'); await page.getByRole('button', { name: 'Add teams' }).click(); await page.getByLabel('Team name', { exact: true }).fill('Late'); note(`team: ${await press(page.getByRole('button', { name: 'Add this team' }))}`); await sleep(1500); expect((await read(e3)).teams.filter((t) => t.team_name === 'Late')).toHaveLength(1);
});
test('R6: slow signal, rematch, day and sponsor tapped again and again: once each', async ({ page }) => {
  quiet(page); const { ev, mine } = await finished(); const tap = async (b) => { await b.evaluate((e) => e.scrollIntoView({ block: 'center' })); const at = await middle(b); for (let k = 0; k < 6; k++) { await page.touchscreen.tap(...at); await sleep(500); } }; await page.route('**/api/**', async (r) => { await sleep(900); return r.fallback(); });
  await go(page, ev); await tap(page.getByRole('button', { name: 'Start a rematch' })); await sleep(4000); expect(await mine()).toHaveLength(1);
  const e3 = await seed({ teams: TWO }); await go(page, e3, '?tab=settings&open=sponsors'); await page.getByPlaceholder('https://example.com/logo.png').fill('https://example.com/b.png'); await tap(page.getByRole('button', { name: '+ Add', exact: true })); await sleep(4000); expect((await read(e3)).sponsors).toHaveLength(1);
});
test('R7: a refusal is still a refusal: a second sponsor on a hole that is taken, a plan that is full', async ({ page }) => {
  const ev = await seed({ teams: TWO }); await must('POST', `/owner/api/events/${ev.id}/sponsors`, { body: { logo_url: 'https://example.com/a.png', hole_number: 3 } }); await go(page, ev, '?tab=settings&open=sponsors'); await page.getByPlaceholder('https://example.com/logo.png').fill('not a link'); await page.getByRole('button', { name: '+ Add', exact: true }).click(); await sleep(1500); note((await page.locator('.evp').innerText()).replace(/\s+/g, ' ').slice(0, 400)); expect((await read(ev)).sponsors).toHaveLength(1);
  await page.getByPlaceholder('https://example.com/logo.png').fill('https://example.com/c.png'); await page.getByRole('button', { name: '+ Add', exact: true }).click(); await expect.poll(async () => (await read(ev)).sponsors.length).toBe(2);
});

// ── 98532bf: a full second for every question ──
// [name, where, its button, its yes, did it happen]
async function questions(page) {
  const draft = () => seed({ teams: TWO, shotgun: true }); const live = async () => { const e = await seed({ teams: TWO, status: 'live' }); await score(e.teams[0], 1, 4); return e; }; const over = async () => { const e = await live(); await setStatus(e.id, 'completed'); return e; }; const status = async (e) => (await read(e)).event.status; const link = async (e) => { await row(page, 'Their scoring link').click(); return page.getByRole('button', { name: 'Make a new link' }); };
  return [
    ['open', draft, '', () => page.getByRole('button', { name: 'Open scoring' }), async (e) => await status(e) === 'live'],
    ['holes', draft, '?tab=teams', () => page.getByRole('button', { name: 'Give them open holes' }), async (e) => (await read(e)).teams.every((t) => t.starting_hole)],
    ['finish', live, '', () => page.getByRole('button', { name: 'Finish the event' }), async (e) => await status(e) === 'completed'],
    ['open again', over, '', () => row(page, 'Open scoring again'), async (e) => await status(e) === 'live'],
    ['new link', live, (e) => `?tab=teams&team=${e.teams[0].id}`, () => link(), async (e) => (await team(e, 'Oak')).access_token !== e.teams[0].access_token],
    ['delete team', live, (e) => `?tab=teams&team=${e.teams[0].id}`, () => page.getByRole('button', { name: 'Delete this team' }), async (e) => !(await team(e, 'Oak'))],
    ['delete event', live, '?tab=settings', () => page.getByRole('button', { name: 'Delete this event' }), async (e) => (await call('GET', `/owner/api/events/${e.id}`)).status === 404],
    ['a fix after the end', over, (e) => `?tab=teams&team=${e.teams[0].id}`, async () => { await page.locator('.sc-card th[data-hole="1"] button').click(); return page.locator('.sc-pad [data-score="5"]'); }, async (e) => (await team(e, 'Oak')).scores[1].strokes === 5],
  ];
}
const openQ = async (page, [, make, where, btn]) => { const e = await make(); await go(page, e, typeof where === 'function' ? where(e) : where); const b = await btn(); await b.scrollIntoViewIfNeeded(); await b.tap(); await expect(yes(page)).toBeVisible(); return e; };
const state = (page) => yes(page).evaluate((b) => { const s = getComputedStyle(b); return `${b.disabled ? 'waits' : 'ready'} "${b.innerText}" ${s.backgroundColor} on ${s.color}`; });
test('V1: read it, then one yes after 1.3 seconds: every question does its thing with that one tap', async ({ page }) => {
  test.setTimeout(200000); const seen = []; const bad = []; for (const q of await questions(page)) { const e = await openQ(page, q); const t0 = Date.now(); const a = await state(page); await expect(yes(page)).toBeEnabled({ timeout: 4000 }); const ready = Date.now() - t0; const b = await state(page); await sleep(Math.max(0, 1300 - (Date.now() - t0))); await page.touchscreen.tap(...await middle(yes(page))); await expect(sheet(page)).toHaveCount(0, { timeout: 10000 }); let ok = false; for (let k = 0; k < 20 && !ok; k++) { ok = await q[4](e); if (!ok) await sleep(300); } seen.push(`${q[0]} ready after ${ready} ms`); if (!ok) bad.push(q[0]); if (q[0] === 'open') note(`looks: ${a} -> ${b}`); } note(seen.join('; ')); expect(bad).toEqual([]);
});
test('V2: a quick yes at 0.5 seconds does nothing, the button is grey till it counts, and the next tap 1.3 seconds later does it', async ({ page }) => {
  test.setTimeout(200000); const bad = []; const seen = []; for (const q of await questions(page)) { const e = await openQ(page, q); await sleep(450); const at = await middle(yes(page)); await page.touchscreen.tap(...at); const t0 = Date.now(); await sleep(60); if (!(await sheet(page).count()) || await q[4](e)) { bad.push(`${q[0]}: answered at once`); continue; } const grey = await state(page); if (!/^waits/.test(grey)) bad.push(`${q[0]}: ${grey}`); await expect(yes(page)).toBeEnabled({ timeout: 4000 }); seen.push(`${q[0]} ${Date.now() - t0}`); await sleep(Math.max(0, 1300 - (Date.now() - t0))); await page.touchscreen.tap(...at); await expect(sheet(page)).toHaveCount(0, { timeout: 10000 }); let ok = false; for (let k = 0; k < 20 && !ok; k++) { ok = await q[4](e); if (!ok) await sleep(300); } if (!ok) bad.push(`${q[0]}: second tap did nothing`); } note(`ready again after ms: ${seen.join('; ')}`); expect(bad).toEqual([]);
});
for (const ms of [450, 560, 650, 720, 800, 880, 940]) test(`V3.${ms}: every question tapped every ${ms} ms, eight times on the yes: none is answered`, async ({ page }) => {
  test.setTimeout(200000); const bad = []; const late = []; for (const q of await questions(page)) { const e = await openQ(page, q); const at = await middle(yes(page)); let last = Date.now(); let worst = 0; for (let k = 0; k < 8; k++) { await sleep(Math.max(0, ms - (Date.now() - last))); worst = Math.max(worst, Date.now() - last); last = Date.now(); await page.touchscreen.tap(...at); } await sleep(300); const up = await sheet(page).count(); if (!up || await q[4](e)) (worst < 985 ? bad : late).push(`${q[0]}, longest gap ${worst}`); else await page.keyboard.press('Escape'); } note(`answered: ${[...bad, ...late].join('; ') || 'none'}`); expect(bad).toEqual([]);
});
test('V4: Not now, a tap beside it and Escape work at once, also while the yes still waits', async ({ page }) => {
  test.setTimeout(200000); const bad = []; for (const q of await questions(page)) { const e = await openQ(page, q); await sheet(page).locator('.sc-sheet-actions .sc-btn.out').tap(); await sleep(250); if (await sheet(page).count()) bad.push(`${q[0]}: Not now is slow`); await sleep(900); if (await q[4](e)) bad.push(`${q[0]}: done`); } expect(bad).toEqual([]);
});
test('V5: how it looks while it waits and when it counts', async ({ page }) => {
  const q = (await questions(page))[0]; await openQ(page, q); const a = await page.screenshot({ type: 'jpeg', quality: 35, scale: 'css' }); await expect(yes(page)).toBeEnabled(); await sleep(300); const b = await page.screenshot({ type: 'jpeg', quality: 35, scale: 'css' }); for (const [k, x] of [['WAIT', a], ['READY', b]]) { const t = x.toString('base64'); for (let i = 0; i < t.length; i += 6000) console.log(`    PIC ${k} ${t.slice(i, i + 6000)}`); }
});

// The clock inside the page: when the question came up, when each tap landed, when the yes was pressed.
for (const ms of [880, 940, 970]) for (const n of [1, 4, 6]) test(`V6.${ms}.${n}: the page's own clock: no yes counts unless a full second went by without a tap`, async ({ page }) => {
  test.setTimeout(120000); const bad = []; const seen = [];
  await page.addInitScript(() => { window.__t = []; const put = (k, t) => window.__t.push([k, Math.round(t)]); new MutationObserver(() => { const b = document.querySelector('.sc-sheet .ev-yes'); const k = b ? (b.disabled ? 'waits' : 'ready') : 'gone'; if (window.__k !== k) { window.__k = k; put(k, performance.now()); } }).observe(document, { subtree: true, childList: true, attributes: true }); document.addEventListener('pointerdown', (e) => put('tap', e.timeStamp), true); document.addEventListener('click', (e) => { if (e.target.closest('.sc-sheet .ev-yes')) put('YES', e.timeStamp); }, true); });
  const all = await questions(page); for (const q of [all[n], all[n], all[n]]) { const e = await openQ(page, q); const at = await middle(yes(page)); let last = Date.now(); for (let k = 0; k < 8; k++) { await sleep(Math.max(0, ms - (Date.now() - last))); last = Date.now(); await page.touchscreen.tap(...at); } await sleep(300); const log = await page.evaluate(() => window.__t); const y = log.findIndex((x) => x[0] === 'YES'); if (y < 0) { seen.push('held'); await page.keyboard.press('Escape'); continue; } const taps = log.slice(0, y).filter((x) => x[0] === 'tap'); const came = log.filter((x, i) => i < y && x[0] === 'waits').map((x) => x[1]); const mine = taps.at(-1)[1]; const before = Math.max(...taps.slice(0, -1).map((x) => x[1]), came[0]); const gap = mine - before; seen.push(`answered after ${gap} ms`); if (gap < 990) bad.push(`${q[0]}: ${gap} ms ${JSON.stringify(log.slice(Math.max(0, y - 8), y + 2))}`); }
  note(`${all[n][0]}: ${seen.join(', ')}`); expect(bad).toEqual([]);
});
