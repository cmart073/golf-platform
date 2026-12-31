// FL-100 release check, by a Test Guy who did not build it: an organizer on
// the day, phone in one hand, bad signal at the table. What counts is what the
// server saved and what the page says. (Scorecard faults are FL-93's.)
import { test as base, expect } from '@playwright/test';
import { RUN, HOLES, checkServer, call, seedOrg, must, setStatus, siteHeader, trackEvent, cleanup } from './helpers.mjs';

// true: write failures to the log, stay green. For a first look only.
const LOOKING = false;
// ── Found on bd49f89 (Dec 31, 2026) ── [case, complaint, what]
// Take a line out when its fix lands: the run goes red if one starts passing
// or fails in another way. Never add one to get green.
const FOUND = [
  [/^D1\./, /toBe/, 'a double tap on Finish the event finishes it, teams still out'],
  [/^D2$/, /toBe/, 'a double tap on Open scoring opens it'],
  [/^D3$/, /nothing deleted without an answer/, 'a double tap on Delete this team can delete it'],
  [/^D4$/, /toEqual/, 'a double tap on a hole to fix changes the score: the buttons slide in under the thumb'],
  [/^D5$/, /toBe/, 'a double tap on Make a new link can stop the printed sign'],
  [/^S1$/, /toBe/, 'a second fix while the first is on its way loses to the first'],
  [/^S2$/, /toBe/, 'putting the old score back while the fix is on its way is ignored'],
  [/^S4$/, /the screen/, 'an older refresh lands on top of a newer one'],
  [/^R9$/, /toBe/, "an older refresh of another event takes over the page"],
  [/^T1$/, /the line that did not go in/, 'the bad line is gone after the good ones go in'],
  [/^T[34]$/, /toHaveLength/, "the answer got lost: it says it didn't go through, and a second try doubles the teams"],
  [/^G1$/, /toBe/, 'the overview warns about a game that was ticked but not saved'],
];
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
  await sleep(500); await page.getByRole('button', { name: 'Add this team' }).click(); await sleep(1500); expect((await read(ev)).teams.filter((t) => t.team_name === 'Late')).toHaveLength(1);
});
test('T4: a list pasted, the answer is lost, tap again: no doubles', async ({ page }) => {
  const ev = await seed({ teams: TWO }); await go(page, ev, '?tab=teams'); await page.getByRole('button', { name: 'Add teams' }).click(); await row(page, 'Paste a list').click(); await page.getByRole('textbox', { name: /One team a line/ }).fill('Fir, Ann, Ben\nAsh, Gil, Hal');
  await air(page, (r) => r.method() === 'POST' && /bulk/.test(r.url()), 'lose', true); await page.getByRole('button', { name: 'Add the list' }).click(); note(`says: ${await says(page)}`);
  await sleep(500); await page.getByRole('button', { name: 'Add the list' }).click(); await sleep(1500); expect((await read(ev)).teams).toHaveLength(4);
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
