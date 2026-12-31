// FL-101 release check, by a Test Guy who did not build it: the way in, the
// group's own page and the next round, as a returning group, a first-time
// visitor and an organizer use them on a phone with bad signal.
import { test as base, expect } from '@playwright/test';
import { RUN, HOLES, testIp, checkServer, call, seedOrg, must, setStatus, siteHeader, trackEvent, cleanup, onHole } from './helpers.mjs';
import { startRelay } from './weak-signal.mjs';

// true: write failures to the log, stay green. For a first look only.
const LOOKING = false;
// [case, complaint, what]. Take a line out when its fix lands, never add one.
const FOUND = [[/^S15$/, /Start the next round/, 'a round started by mistake keeps the main button and cannot be ended']];
const foundFor = (title) => FOUND.find((f) => f[0].test(title.split(':')[0]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const note = (s) => console.log(`    RESULT ${test.info().title.split(':')[0]}: ${s}`);
const test = base.extend({
  page: async ({ page }, use, info) => {
    const found = foundFor(info.title); if (found && !LOOKING) info.fail(true, found[2]);
    page.setDefaultTimeout(12000); await siteHeader(page, 'CF-Connecting-IP', testIp());
    const broke = []; page.on('pageerror', (e) => broke.push(e.message)); page.on('dialog', (d) => { console.log(`    RESULT ${info.title.split(':')[0]}: browser asks: ${d.message().slice(0, 120)}`); d.accept(); });
    await use(page); if (broke.length) note(`page errors: ${broke.join(' | ')}`);
    const id = info.title.split(':')[0]; const failed = info.errors.length > 0;
    if (failed && LOOKING) { for (const e of info.errors) console.log(`    WHY ${id} ${String(e.message).replace(/\u001b\[\d+m/g, '').replace(/\s+/g, ' ').slice(0, 700)}`); info.expectedStatus = info.status === 'timedOut' ? 'timedOut' : 'failed'; }
    if (found && failed && !LOOKING && !info.errors.some((e) => found[1].test(String(e.message)))) info.expectedStatus = 'passed';
    console.log(`    CASE ${id} ${failed ? 'FAIL' : 'PASS'}${found ? ` (found: ${found[2]})` : ''}`);
  },
});
test.beforeAll(checkServer);
test.afterAll(cleanup);
let n = 0; const FOUR = ['Mike', 'Dave', 'Tom', 'Joe'];
async function group(plan, rounds = [], { holes = 9 } = {}) {
  n += 1; const tag = `c101w${test.info().workerIndex}x${n}`; const org = await seedOrg(tag, { plan }); const made = [];
  const course = await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name: `Pine ${tag} ${RUN}`, holes: HOLES.slice(0, holes), pars: HOLES.slice(0, holes).map((h) => h.par), force_new: true } });
  for (const [i, r] of rounds.entries()) {
    const ev = await must('POST', `/owner/api/orgs/${org.id}/events`, { body: { name: r.name || `zz-smoke ${tag} ${i}`, slug: `zz-smoke-${tag}-${i}-${RUN}`, holes, course_id: course.id || course.course?.id, enabled_games: r.games || ['stroke_play'], scoring_mode: 'single', team_size: 1, ...(r.date ? { date: r.date } : {}) } });
    trackEvent(ev.id); const teams = [];
    for (const p of r.players || []) teams.push(await must('POST', `/owner/api/events/${ev.id}/teams`, { body: { team_name: p, players: [p], ...(r.strokes ? { handicap_strokes: r.strokes[p] || 0 } : {}) } }));
    if (r.status !== 'draft') await setStatus(ev.id, 'live');
    if (r.scores) for (let h = 1; h <= (r.upTo || holes); h++) await must('POST', `/api/score/match/${ev.scorer_token}/hole`, { body: { hole_number: h, scores: teams.map((t, k) => ({ team_id: t.id, strokes: r.scores[k] })) } });
    if (r.status && r.status !== 'draft') await setStatus(ev.id, r.status);
    made.push({ ...ev, teams });
  }
  const last = made.at(-1); const code = last && (await must('POST', `/api/score/match/${last.scorer_token}/group-code`, { body: {}, headers: { 'CF-Connecting-IP': testIp() } })).group_code;
  return { org, rounds: made, last, code, course };
}
const context = (t) => must('GET', `/api/score/match/${t}/context`);
const tokenOf = (page) => /\/match\/([^/?#]+)/.exec(page.url())?.[1];
const pick = (page, name) => page.getByRole('group', { name: "Who's here" }).getByRole('button', { name: new RegExp(`^${name}( ✓)?$`) });
const game = (page, name) => page.getByRole('group', { name: 'Game' }).getByRole('button', { name: new RegExp(`^${name}( ✓)?$`) });
const row = (page, name) => page.locator('.ev-row').filter({ has: page.locator('b', { hasText: new RegExp(`^${name}$`) }) });
const signIn = async (page, code) => { await page.goto('/login'); await page.getByLabel('Your group code').fill(code); await page.getByRole('button', { name: 'Find my rounds' }).click(); };
const start = (page) => page.getByRole('button', { name: /^Start (our round|with)/ });
const newRound = async (page) => { await expect.poll(() => tokenOf(page), { timeout: 15000 }).toBeTruthy(); const c = await context(tokenOf(page)); trackEvent(c.event.id); return c; };
const gamesOf = (c) => JSON.parse(c.event.enabled_games_json || JSON.stringify(c.event.enabled_games)).sort();
const words = async (page) => (await page.locator('.evp').innerText().catch(() => page.locator('body').innerText())).replace(/\s+/g, ' ');
const roundsOf = async (g) => { const all = await must('GET', `/owner/api/orgs/${g.org.id}/events`); const l = all.events || all; l.forEach((e) => trackEvent(e.id)); return l; };
const middle = async (loc) => { const b = await loc.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
const DONE = { players: FOUR, scores: [4, 5, 5, 5], status: 'completed' };

// ── The way in ──
test('L1: a code as people type it: capitals, spaces for dashes, a full stop, from a text', async ({ page }) => {
  const g = await group('crew', [DONE]);
  for (const typed of [g.code.toUpperCase(), g.code.replace(/-/g, ' '), ` ${g.code}  `, `${g.code}.`]) { await signIn(page, typed); await expect(page, `typed as "${typed}"`).toHaveURL(new RegExp(`/group/${g.last.scorer_token}`)); await page.evaluate(() => localStorage.clear()); }
});
test("L2: the group page's own address, copied from the phone and pasted at the door, opens the group", async ({ page }) => {
  const g = await group('crew', [DONE]); await page.goto('/login'); await page.getByLabel('Your group code').fill(`https://fairwayslive.com/group/${g.last.scorer_token}`); await page.getByRole('button', { name: 'Find my rounds' }).click(); await sleep(1500);
  note(`${page.url().replace(/^.*\/\/[^/]+/, '')}: ${(await words(page)).slice(0, 260)}`); await expect(page).toHaveURL(/\/group\//);
});
test('L3: a scorecard link of the group, of a four, and of one team, pasted', async ({ page }) => {
  const EIGHT = [...FOUR, 'Ann', 'Bea', 'Cal', 'Dee']; const g = await group('league', [{ players: EIGHT, scores: EIGHT.map(() => 5), upTo: 2 }]); await must('POST', `/owner/api/events/${g.last.id}/play-groups`, { body: { auto: true, size: 4, sort: 'entry' } }).catch((e) => note(e.message)); const pg = (await must('GET', `/owner/api/events/${g.last.id}/play-groups`)).groups || [];
  const go = async (path) => { await page.goto('/login'); await page.getByLabel('Your group code').fill(`https://fairwayslive.com${path}`); await page.getByRole('button', { name: 'Find my rounds' }).click(); await expect(page).toHaveURL(new RegExp(`${path}$`)); await sleep(1500); };
  await go(`/match/${g.last.scorer_token}`); note(`main: hole ${await page.locator('.sc-hole').first().getAttribute('data-hole').catch(() => 'none')}`); await expect(page.getByRole('link', { name: "Your group's page" })).toBeVisible();
  expect(pg.length).toBe(2); for (const x of pg) x.scorer_token ||= /match\/(\w+)/.exec(x.scorer_url || '')?.[1]; note(`four's link: ${Object.keys(pg[0])}`); await go(`/match/${pg[0].scorer_token}`); await expect(page.locator('.sc-entry')).toBeVisible(); await expect(page.getByRole('link', { name: "Your group's page" })).toHaveCount(0); await page.goto(`/group/${pg[0].scorer_token}`); await sleep(1200); const t = await words(page); note(`a four's link at /group: ${t.slice(0, 200)}`); expect(t).not.toContain('Mike');
  await go(`/score/${g.last.teams[0].access_token}`); note(`a player's own link: ${(await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 200)}`); await page.goto(`/group/${g.last.teams[0].access_token}`); await sleep(1200); const u = await words(page); note(`a team's link at /group: ${u.slice(0, 160)}`); expect(u).not.toContain('Group code ');
});
test('L4: no signal at the door: says so, keeps the code, works once it is back', async ({ page }) => {
  const g = await group('crew', [DONE]); await page.goto('/login'); await page.context().setOffline(true); await page.getByLabel('Your group code').fill(g.code); await page.getByRole('button', { name: 'Find my rounds' }).click(); await expect(page.getByRole('alert')).toContainText('No signal'); expect(await page.getByLabel('Your group code').inputValue()).toBe(g.code); await page.context().setOffline(false); await page.getByRole('button', { name: 'Find my rounds' }).click(); await expect(page.getByRole('heading', { name: 'Mike won' })).toBeVisible();
});
test('L5: been here before: Keep scoring, Group page and Leaderboard, also with no signal, and another group after it', async ({ browser }) => {
  const air = await startRelay(); const phone = await browser.newContext({ baseURL: air.url, viewport: { width: 412, height: 839 }, hasTouch: true }); const page = await phone.newPage(); const g = await group('crew', [{ players: FOUR, scores: [4, 5, 5, 5], upTo: 3 }]); const h = await group('crew', [DONE]);
  await signIn(page, g.code); await expect(page.getByRole('region', { name: 'On now' })).toBeVisible(); await page.getByRole('link', { name: 'Keep scoring' }).click(); await expect(onHole(page, 4)).toBeVisible({ timeout: 15000 }); await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 20000 }).toBe(true); await page.goto(`/group/${g.last.scorer_token}`); await expect(page.getByRole('region', { name: 'On now' })).toBeVisible(); await sleep(800);
  await page.goto('/login'); await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible(); await phone.setOffline(true); await page.getByRole('link', { name: 'Group page' }).click(); await expect(page.getByText('This is the copy on your phone.')).toBeVisible(); await page.getByRole('link', { name: 'Keep scoring' }).click(); await expect(onHole(page, 4)).toBeVisible({ timeout: 15000 });
  await page.locator('.sc-entry .sc-pad').first().locator('[data-score="5"]').click(); await sleep(500); await page.getByRole('link', { name: "Your group's page" }).click(); await expect(page.getByText('This is the copy on your phone.')).toBeVisible(); await phone.setOffline(false); await sleep(300);
  await expect.poll(async () => (await context(g.last.scorer_token)).teams.filter((t) => t.scores?.[4] === 5).length, { timeout: 45000 }).toBe(1); await expect(page.getByText('This is the copy on your phone.')).toHaveCount(0, { timeout: 35000 });
  await signIn(page, h.code); await expect(page.getByRole('heading', { name: 'Mike won' })).toBeVisible(); await expect(row(page, 'Group code')).toContainText(h.code); await page.goto(`/group/${g.last.scorer_token}`); await expect(page.getByRole('region', { name: 'On now' })).toBeVisible(); expect(await words(page), "the other group's code is not shown here").not.toContain(h.code); await phone.close(); await air.close();
});
test('L6: a wrong code, then the right one; ten tries is enough', async ({ page }) => {
  const g = await group('crew', [DONE]); await page.goto('/login'); const box = page.getByLabel('Your group code'); const b = page.getByRole('button', { name: 'Find my rounds' }); await box.fill('maple-birdie-river-12'); await b.click(); await expect(page.getByRole('alert')).toBeVisible(); note(await page.getByRole('alert').innerText()); await box.fill(g.code); await expect(page.getByRole('alert')).toHaveCount(0); await b.click(); await expect(page.getByRole('heading', { name: 'Mike won' })).toBeVisible();
});
test('L7: slow signal at the door, tapped again and again: opens the group and presses nothing on it', async ({ page }) => {
  const seen = []; for (const [plan, r, ms] of [['group_free', { players: ['Mike', 'Dave'], scores: [4, 5], upTo: 2 }, 900], ['crew', DONE, 900], ['crew', { players: FOUR, scores: [4, 5, 5, 5], upTo: 2 }, 1500]]) {
    const g = await group(plan, [r]); await page.unrouteAll(); await siteHeader(page, 'CF-Connecting-IP', testIp()); await page.goto('/login'); await page.evaluate(() => localStorage.clear()); await page.reload(); await page.route('**/api/**', async (x) => { await sleep(ms); return x.fallback(); });
    await page.getByLabel('Your group code').fill(g.code); const [x, y] = await middle(page.getByRole('button', { name: 'Find my rounds' })); for (let k = 0; k < 6; k++) { seen.push(await page.evaluate(([a, b]) => { const e = document.elementFromPoint(a, b)?.closest('button, a'); return e ? e.innerText.replace(/\s+/g, ' ').slice(0, 30) : '-'; }, [x, y])); await page.touchscreen.tap(x, y); await sleep(600); }
    await sleep(2500); seen.push(`| ${page.url().replace(/^.*\/\/[^/]+/, '').replace(g.last.scorer_token, 'x')} |`); const still = await call('POST', '/api/public/group-login', { body: { code: g.code }, headers: { 'CF-Connecting-IP': testIp() } }); expect(still.status, 'the code still works').toBe(200); expect(await roundsOf(g), 'no new round').toHaveLength(1);
  } note(seen.join(' > '));
});

// ── The next round ──
test('S1: a name typed but not added yet, then Start: that player is on the card, or the page says so', async ({ page }) => {
  const g = await group('crew', [DONE]); await page.goto(`/group/${g.last.scorer_token}/start`); await page.getByRole('button', { name: '+ Add a name' }).click(); await page.getByLabel('Name', { exact: true }).fill('Sam'); await start(page).click(); await sleep(2500);
  if (!tokenOf(page)) { note(`stays: ${(await page.getByRole('alert').innerText().catch(() => 'no words'))}`); expect(await page.getByRole('alert').count(), 'says why').toBeGreaterThan(0); return; } const c = await newRound(page); note(c.teams.map((t) => t.team_name).join(', ')); expect(c.teams.map((t) => t.team_name)).toContain('Sam');
});
test('S2: started with the wrong game, back, another game with the same four: the round has that game', async ({ page }) => {
  const g = await group('crew', [DONE]); await page.goto(`/group/${g.last.scorer_token}/start`); await start(page).click(); const one = await newRound(page); await page.getByRole('link', { name: "Your group's page" }).click(); await row(page, 'Start another round').click(); await expect(game(page, 'Skins')).toBeVisible(); await game(page, 'Skins').click(); await start(page).click(); await sleep(2500);
  const c = await newRound(page); note(`first ${gamesOf(one)}, then ${gamesOf(c)}, same round: ${c.event.id === one.event.id}, page: ${(await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 150)}`); expect(gamesOf(c)).toEqual(['skins', 'stroke_play']);
});
test('S3: the same with another course, and with nine holes', async ({ page }) => {
  const g = await group('crew', [DONE], { holes: 18 }); await page.goto(`/group/${g.last.scorer_token}/start`); await start(page).click(); const one = await newRound(page); await page.goto(`/group/${g.last.scorer_token}/start`); await row(page, 'Course, holes and strokes').click(); await page.getByRole('button', { name: /^9 holes/ }).click(); await start(page).click(); await sleep(2500); const c = await newRound(page); note(`first ${one.holes.length}, then ${c.holes.length} holes`); expect(c.holes).toHaveLength(9);
});
test("S4: last week's round was never finished: it can still be found and finished after the new one starts", async ({ page }) => {
  const g = await group('crew', [{ players: FOUR, scores: [4, 5, 5, 5], name: 'zz-smoke last week' }]); await signIn(page, g.code); await expect(page.getByRole('region', { name: /^On now/ })).toBeVisible(); await row(page, 'Start another round').click(); await game(page, 'Skins').click(); await start(page).click(); await newRound(page); const t2 = tokenOf(page); await page.goto(`/group/${t2}`); await expect(page.getByRole('region', { name: /^On now/ })).toHaveCount(2); note((await words(page)).slice(0, 400)); const l = await page.getByRole('link', { name: /^Keep scoring/ }).evaluateAll((a) => a.map((x) => x.getAttribute('href'))); expect(l).toEqual([`/match/${t2}`, `/match/${g.last.scorer_token}`]);
});
test('S5: slow signal, Start tapped again and again: one round, nothing pressed or scored on its card', async ({ page }) => {
  for (const ms of [500, 1300]) { const g = await group('crew', [DONE]); await page.unrouteAll(); await siteHeader(page, 'CF-Connecting-IP', testIp()); await page.goto(`/group/${g.last.scorer_token}/start`); await expect(start(page)).toBeEnabled(); await page.route('**/api/**', async (x) => { await sleep(ms); return x.fallback(); }); const [x, y] = await middle(start(page)); const seen = [];
    for (let k = 0; k < 7; k++) { seen.push(await page.evaluate(([a, b]) => { const e = document.elementFromPoint(a, b)?.closest('button, a'); return e ? (e.getAttribute('aria-label') || e.innerText).replace(/\s+/g, ' ').slice(0, 30) : '-'; }, [x, y])); await page.touchscreen.tap(x, y); await sleep(620); } await sleep(ms * 3 + 500); note(`${ms} ms: ${seen.join(' > ')} | ${page.url().replace(/^.*\/\/[^/]+\/(\w+).*$/, '$1')}`); const l = await roundsOf(g); expect(l).toHaveLength(2); const c = await context(l.find((e) => e.id !== g.last.id).scorer_token || tokenOf(page)); expect(c.event.status).toBe('live'); expect(c.teams.every((t) => !Object.keys(t.scores || {}).length)).toBe(true); expect(c.presses || []).toHaveLength(0); }
});
test('S6: the phone goes Back after starting: no form to start it all again by accident', async ({ page }) => {
  const g = await group('crew', [DONE]); await signIn(page, g.code); await page.getByRole('link', { name: 'Start the next round' }).click(); await start(page).click(); await newRound(page); await expect(onHole(page, 1)).toBeVisible({ timeout: 15000 }); await page.goBack(); await expect(page.getByRole('region', { name: 'On now' })).toBeVisible(); await page.getByRole('link', { name: 'Keep scoring' }).click(); await expect(onHole(page, 1)).toBeVisible({ timeout: 15000 }); expect(await roundsOf(g)).toHaveLength(2);
});
test('S7: names people have: accents, a comma, an ampersand, 40 letters, the same first name', async ({ page }) => {
  const g = await group('crew', [DONE]); await page.goto(`/group/${g.last.scorer_token}/start`); await page.getByRole('button', { name: '+ Add a name' }).click(); const add = ['José Núñez', "Pat O'Neil, Jr.", 'Sam & Max', 'Bartholomew Featherstonehaugh-Cholmondele', 'mike', 'Mike B']; for (const x of add) { await page.getByLabel('Name', { exact: true }).fill(x); await page.keyboard.press('Enter'); } for (const x of ['Dave', 'Tom', 'Joe']) await pick(page, x).click(); await start(page).click(); await sleep(1500); const w = await page.getByRole('alert').innerText().catch(() => ''); if (w) note(`says: ${w}`); const c = await newRound(page); note(JSON.stringify(c.teams.map((t) => [t.team_name, t.players]))); expect(c.teams.map((t) => t.team_name)).toHaveLength(6);
});
test('S8: regulars who were away last week are there to tap, not ticked; one taken off stays off after the page looks again', async ({ page }) => {
  const g = await group('crew', [{ ...DONE, players: ['Mike', 'Dave', 'Zed', 'Joe'] }, DONE]); await page.goto(`/group/${g.last.scorer_token}/start`); await expect(pick(page, 'Zed')).toHaveAttribute('aria-pressed', 'false'); await expect(pick(page, 'Tom')).toHaveAttribute('aria-pressed', 'true'); await pick(page, 'Tom').click(); await pick(page, 'Zed').click(); await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await sleep(1500); await expect(pick(page, 'Tom')).toHaveAttribute('aria-pressed', 'false'); await expect(pick(page, 'Zed')).toHaveAttribute('aria-pressed', 'true'); await start(page).click(); expect((await newRound(page)).teams.map((t) => t.team_name).sort()).toEqual(['Dave', 'Joe', 'Mike', 'Zed']);
});
test('S9: strokes come along from last time, can be changed, and silly ones are refused in words', async ({ page }) => {
  const g = await group('crew', [{ ...DONE, strokes: { Dave: 5 } }]); await page.goto(`/group/${g.last.scorer_token}/start`); await expect(row(page, 'Course, holes and strokes')).toContainText('1 player with strokes'); await row(page, 'Course, holes and strokes').click(); await expect(page.getByLabel('Dave strokes')).toHaveValue('5'); await page.getByLabel('Dave strokes').fill(''); await page.getByLabel('Tom strokes').fill('99'); await start(page).click(); await expect(page.getByRole('alert')).toBeVisible(); note(await page.getByRole('alert').innerText()); await page.getByLabel('Tom strokes').fill('7'); await start(page).click(); const c = await newRound(page); expect(Object.fromEntries(c.teams.map((t) => [t.team_name, t.handicap_strokes]))).toEqual({ Mike: 0, Dave: 0, Tom: 7, Joe: 0 });
});
test('S10: games that do not fit the number of players say so; every game on the list can start with four', async ({ page }) => {
  test.setTimeout(300000);
  const g = await group('crew', [DONE]); const said = [];
  await page.goto(`/group/${g.last.scorer_token}/start`); await page.getByRole('button', { name: 'More games' }).click(); for (const x of ['Tom', 'Joe']) await pick(page, x).click(); await game(page, 'Wolf').click(); await start(page).click(); await sleep(1200); said.push(`Wolf with 2: ${await page.getByRole('alert').innerText().catch(() => 'started')}`); expect(tokenOf(page)).toBeFalsy();
  for (const x of ['Match play', 'Nassau', 'Wolf', 'Stableford', 'Net skins', 'Nine points', 'Bingo Bango Bongo']) { const h = await group('crew', [DONE]); await page.goto(`/group/${h.last.scorer_token}/start`); await page.getByRole('button', { name: 'More games' }).click(); await game(page, x).click(); if (x === 'Nine points') await pick(page, 'Joe').click(); await start(page).click(); await sleep(1500); const w = await page.getByRole('alert').innerText().catch(() => ''); if (w) { said.push(`${x}: ${w}`); continue; } const c = await newRound(page); said.push(`${x}: ${gamesOf(c)}`); await expect(onHole(page, 1)).toBeVisible({ timeout: 15000 }); } note(said.join('; ')); expect(said.filter((s) => /: [A-Z]/.test(s) && !/^Wolf with 2/.test(s))).toEqual([]);
});
test('S11: more players than the plan has: says so before Start; a Foursome group of four can', async ({ page }) => {
  const g = await group('foursome', [DONE]); await page.goto(`/group/${g.last.scorer_token}/start`); await page.getByRole('button', { name: '+ Add a name' }).click(); await page.getByLabel('Name', { exact: true }).fill('Fifth'); await page.keyboard.press('Enter'); await expect(start(page)).toBeDisabled(); note((await page.locator('.ev-err').first().innerText())); await pick(page, 'Joe').click(); await start(page).click(); expect((await newRound(page)).teams).toHaveLength(4);
});
test('S12: nine players: groups shown are the groups made, each link scores only its own', async ({ page }) => {
  const NINE = ['Ann', 'Bea', 'Cal', 'Dee', 'Eve', 'Fay', 'Gus', 'Hal', 'Ian']; const g = await group('league', [{ players: NINE, scores: NINE.map(() => 5), status: 'completed' }]); await page.goto(`/group/${g.last.scorer_token}/start`); await expect(page.locator('.gh-line').first()).toBeVisible(); const shown = await page.locator('.gh-line').allInnerTexts(); await start(page).click(); const c = await newRound(page); const { groups } = await must('GET', `/owner/api/events/${c.event.id}/play-groups`); const by = Object.fromEntries(c.teams.map((t) => [t.id, t.team_name])); const got = groups.map((x) => (x.team_ids || x.teams.map((t) => t.id)).map((i) => by[i]).sort().join(', ')); note(`shown ${shown.join(' | ')}; made ${got.join(' | ')}`); expect(got.sort()).toEqual(shown.map((s) => s.split(', ').sort().join(', ')).sort());
});
test('S13: a code with no round yet: first round with a course typed and no course typed, a reload half way, Back', async ({ page }) => {
  const g = await group('crew', [{ players: ['Old'], status: 'completed' }]); await must('POST', `/owner/api/events/${g.last.id}/status`, { body: { status: 'draft' } }); await must('DELETE', `/owner/api/events/${g.last.id}`); await signIn(page, g.code); await expect(page.getByRole('heading', { name: 'Your first round' })).toBeVisible(); await page.getByRole('button', { name: '+ Add a name' }).click(); await page.getByLabel('Name', { exact: true }).fill('Mike'); await page.keyboard.press('Enter'); await page.reload(); await sleep(800); note(`after a reload: ${(await words(page)).slice(0, 120)}`); if (!(await page.getByRole('heading', { name: 'Your first round' }).count())) await signIn(page, g.code);
  if (!(await page.getByLabel('Name', { exact: true }).count())) await page.getByRole('button', { name: '+ Add a name' }).click(); for (const x of ['Mike', 'Dave']) { await page.getByLabel('Name', { exact: true }).fill(x); await page.keyboard.press('Enter'); } await start(page).click(); const c = await newRound(page); expect(c.teams).toHaveLength(2); await expect(onHole(page, 1)).toBeVisible({ timeout: 15000 }); await page.getByRole('link', { name: "Your group's page" }).click(); await expect(page.getByRole('region', { name: 'On now' })).toBeVisible(); await expect(row(page, 'Group code')).toContainText(g.code);
});
test('S14: two phones start at the same moment, and one a little later: one round for the same four', async ({ page }) => {
  const g = await group('crew', [DONE]); const body = { players: FOUR.map((name) => ({ name })), games: ['stroke_play'] }; const go = () => call('POST', `/api/score/match/${g.last.scorer_token}/group`, { body, headers: { 'CF-Connecting-IP': testIp() } }); const r = await Promise.all([go(), go()]); await sleep(500); r.push(await go()); note(r.map((x) => `${x.status} ${x.data?.existing ? 'same' : 'new'}`).join(', ')); expect(await roundsOf(g)).toHaveLength(2); await page.goto('/login');
});

test('S15: the wrong round put right, played and finished: next week the wrong one is not what the group is sent to', async ({ page }) => {
  const g = await group('crew', [DONE]); await page.goto(`/group/${g.last.scorer_token}/start`); await start(page).click(); await newRound(page); const wrong = tokenOf(page); await page.goto(`/group/${wrong}/start`); await game(page, 'Skins').click(); await start(page).click(); await expect.poll(() => tokenOf(page)).not.toBe(wrong); const c = await newRound(page); const right = tokenOf(page);
  for (let h = 1; h <= 9; h++) await must('POST', `/api/score/match/${right}/hole`, { body: { hole_number: h, scores: c.teams.map((t, i) => ({ team_id: t.id, strokes: 4 + i })) } }); await page.reload(); await page.getByRole('button', { name: 'Finish', exact: true }).click(); await expect(page.getByText('scores are final')).toBeVisible({ timeout: 20000 });
  await page.getByRole('link', { name: "Your group's page" }).click(); await sleep(1200); note(`right after: ${(await words(page)).slice(0, 330)} | big button: ${await page.locator('.ev-dock').innerText().catch(() => 'none')}`); await page.evaluate(() => localStorage.clear()); await signIn(page, g.code); await sleep(1500); const big = page.locator('.ev-dock a'); note(`with the code: ${page.url().includes(wrong) ? 'the wrong round' : page.url().includes(right) ? 'the right one' : 'another'} | big button: ${await big.innerText().catch(() => 'none')} to ${(await big.getAttribute('href').catch(() => '') || '').replace(wrong, 'WRONG').replace(right, 'RIGHT')}`);
  await page.goto(`/match/${wrong}`); await sleep(1200); note(`the wrong card, finish it: ${await page.getByRole('button', { name: /^Finish/ }).evaluateAll((b) => b.map((x) => `${x.innerText}${x.disabled ? ' (off)' : ''}`))}`);
  await signIn(page, g.code); await expect(page.locator('.ev-dock')).toContainText('Start the next round');
});
test('S16: a name in the box that is there already, in other letters; one too many for the plan; only a space', async ({ page }) => {
  const g = await group('foursome', [{ ...DONE, players: ['Mike', 'Dave', 'Zed', 'Joe'] }, { ...DONE, players: ['Mike', 'Dave', 'Joe'], scores: [4, 5, 5] }]); await page.goto(`/group/${g.last.scorer_token}/start`); await page.getByRole('button', { name: '+ Add a name' }).click(); const box = page.getByLabel('Name', { exact: true }); await box.fill('  ZED '); await start(page).click(); expect((await newRound(page)).teams.map((t) => t.team_name).sort()).toEqual(['Dave', 'Joe', 'Mike', 'Zed']);
  const f = await group('foursome', [DONE]); await page.goto(`/group/${f.last.scorer_token}/start`); await page.getByRole('button', { name: '+ Add a name' }).click(); await box.fill('Fifth'); await start(page).click(); await sleep(1200); note(`one too many: ${(await words(page)).match(/Your Foursome plan[^.]*\.[^.]*\./)?.[0]} / ${await page.getByRole('alert').innerText().catch(() => '-')}`); expect(tokenOf(page)).toBeFalsy(); await expect(start(page)).toBeDisabled(); await pick(page, 'Fifth').click(); await box.fill('   '); await start(page).click(); expect((await newRound(page)).teams).toHaveLength(4);
});
test('S17: a fifth typed and Start tapped again and again on slow signal: one round with five', async ({ page }) => {
  const g = await group('crew', [DONE]); await page.goto(`/group/${g.last.scorer_token}/start`); await page.getByRole('button', { name: '+ Add a name' }).click(); await page.getByLabel('Name', { exact: true }).fill('Sam'); await page.route('**/api/**', async (x) => { await sleep(1200); return x.fallback(); }); const [x, y] = await middle(start(page)); for (let k = 0; k < 7; k++) { await page.touchscreen.tap(x, y); await sleep(620); } await sleep(4000); const l = await roundsOf(g); expect(l).toHaveLength(2); await expect.poll(() => tokenOf(page)).toBeTruthy(); const c = await context(tokenOf(page)); expect(c.teams).toHaveLength(5); expect(c.teams.every((t) => !Object.keys(t.scores || {}).length)).toBe(true);
});
test('S18: put right within three minutes: one stroke more, one name less, ties: each is its own round; the same again is the same round', async ({ page }) => {
  const g = await group('crew', [DONE]); const go = (b) => must('POST', `/api/score/match/${g.last.scorer_token}/group`, { body: { players: FOUR.map((name) => ({ name })), games: ['stroke_play', 'skins'], ...b }, headers: { 'CF-Connecting-IP': testIp() } }); const u = []; for (const b of [{}, {}, { players: FOUR.map((name) => ({ name, strokes: name === 'Tom' ? 2 : 0 })) }, { players: ['Mike', 'Dave', 'Tom'].map((name) => ({ name })) }, { skins_carryover: false }, { skins_carryover: false }]) u.push((await go(b)).scorer_url); note(u.map((x) => u.indexOf(x)).join(' ')); expect(u.map((x) => u.indexOf(x))).toEqual([0, 0, 2, 3, 4, 4]); await roundsOf(g); await page.goto('/login');
});

// ── The group's page ──
test('G1: an organizer ends every link when a round is done: the code still gets the group to its next round, on two phones at once too', async ({ page, browser }) => {
  const g = await group('league', [{ players: FOUR, scores: [4, 5, 5, 5] }]); await call('PATCH', `/owner/api/events/${g.last.id}`, { body: { token_policy: 'on_complete' } }); await setStatus(g.last.id, 'completed'); await sleep(1100); const two = await browser.newPage(); await siteHeader(two, 'CF-Connecting-IP', testIp());
  for (const p of [page, two]) { await signIn(p, g.code); await p.getByRole('link', { name: 'Start the next round' }).click(); await expect(p.getByRole('heading', { name: 'New round' })).toBeVisible(); } note((await words(page)).slice(0, 200)); await Promise.all([start(page).click(), start(two).click()]); const c = await newRound(page); const d = await newRound(two); note(`same round: ${c.event.id === d.event.id}`); expect(await roundsOf(g)).toHaveLength(2); expect(c.teams).toHaveLength(4);
  await page.getByRole('link', { name: "Your group's page" }).click(); await expect(page.getByRole('region', { name: 'On now' })).toBeVisible(); await expect(row(page, 'Group code')).toContainText(g.code); await page.goto(`/group/${g.last.scorer_token}`); await sleep(1000); note(`the old link: ${(await words(page)).slice(0, 160)}`); await two.close();
});
test('G2: finishing on the card: the group page shows who won, the season fills in, and the next round is one tap', async ({ page }) => {
  const g = await group('league', [{ players: FOUR, scores: [4, 5, 5, 5] }]); await signIn(page, g.code); await page.getByRole('link', { name: 'Keep scoring' }).click(); await page.getByRole('button', { name: 'Finish', exact: true }).click(); await expect(page.getByText('scores are final')).toBeVisible({ timeout: 20000 }); await page.getByRole('link', { name: "Your group's page" }).click(); await expect(page.getByRole('heading', { name: 'Mike won' })).toBeVisible(); await expect(row(page, 'Season table')).toContainText('Mike'); await page.locator('.ev-row').filter({ hasText: 'Mike won' }).first().click(); await expect(page.getByText('Mike').first()).toBeVisible(); await page.goBack(); await expect(page.getByRole('link', { name: 'Start the next round' })).toBeVisible();
});
test('G3: a new code on a second phone: asks, Not now keeps the old one, yes makes one that works', async ({ page }) => {
  for (const plan of ['group_free', 'crew']) { const g = await group(plan, [{ players: ['Mike', 'Dave'], scores: [4, 5], upTo: 2 }]); await page.goto(`/group/${g.last.scorer_token}`); const works = async (code) => (await call('POST', '/api/public/group-login', { body: { code }, headers: { 'CF-Connecting-IP': testIp() } })).status; const yes = page.locator('.ev-yes');
    const [x, y] = await middle(row(page, 'Group code')); for (let i = 0; i < 4; i++) { await page.touchscreen.tap(x, y); await sleep(600); } await sleep(700); expect(await works(g.code), 'tapped again and again').toBe(200); if (!(await yes.count())) await row(page, 'Group code').click(); await page.getByRole('button', { name: 'Not now' }).click(); expect(await works(g.code)).toBe(200);
    await sleep(600); await row(page, 'Group code').click(); await expect(yes).toBeEnabled({ timeout: 4000 }); await yes.click(); await expect(row(page, 'Group code')).toContainText('Send'); const made = (await row(page, 'Group code').innerText()).match(/[a-z]+(?:-[a-z]+)+-\d+/)[0]; expect([await works(g.code), await works(made)]).toEqual([404, 200]); await page.reload(); await expect(row(page, 'Group code')).toContainText(made); }
});
test('G4: a trip: day 1 done, day 2 waiting: the code leads to day 2, which starts from its card', async ({ page }) => {
  const g = await group('trip', [DONE]); const r = await must('POST', `/api/score/match/${g.last.scorer_token}/round`, { body: { action: 'next_day' }, headers: { 'CF-Connecting-IP': testIp() } }); const day2 = /match\/(\w+)/.exec(r.scorer_url)[1]; const id = (await context(day2)).event.id; trackEvent(id); await setStatus(id, 'draft');
  await signIn(page, g.code); await expect(page.getByRole('region', { name: 'Up next' })).toBeVisible(); note((await words(page)).slice(0, 260)); await page.getByRole('link', { name: 'Open the scorecard' }).click(); await page.getByRole('button', { name: 'Start the round' }).click(); await expect(onHole(page, 1)).toBeVisible({ timeout: 15000 }); await page.getByRole('link', { name: "Your group's page" }).click(); await expect(page.getByText('Day 2 is on')).toBeVisible();
});
test('G5: a round the organizer set up ahead: its card starts it; afterwards other names and another game from the card', async ({ page }) => {
  const g = await group('league', [DONE, { players: FOUR, status: 'draft' }]); await signIn(page, g.code); await expect(page.getByRole('region', { name: 'Up next' })).toBeVisible(); note((await words(page)).slice(0, 300)); await page.getByRole('link', { name: 'Open the scorecard' }).click(); await page.getByRole('button', { name: 'Start the round' }).click(); await expect(onHole(page, 1)).toBeVisible({ timeout: 15000 }); expect(await roundsOf(g)).toHaveLength(2);
  for (const t of g.last.teams) await must('POST', `/api/score/match/${g.last.scorer_token}/hole`, { body: { hole_number: 1, scores: [{ team_id: t.id, strokes: 4 }] } }); await setStatus(g.last.id, 'completed'); await page.reload(); await page.getByRole('link', { name: /Pick who's here/ }).click(); await pick(page, 'Joe').click(); await start(page).click(); expect((await newRound(page)).teams).toHaveLength(3); expect(await roundsOf(g)).toHaveLength(3);
});
test('G6: season page: who holds the link gets the way on, a stranger does not', async ({ page, browser }) => {
  const g = await group('league', [DONE]); await page.goto(`/group/${g.last.scorer_token}`); await row(page, 'Season table').click(); await expect(page.getByRole('link', { name: 'Start the next round' })).toBeVisible(); const s = await browser.newPage(); await s.goto(page.url()); await expect(s.getByText('Mike').first()).toBeVisible(); await expect(s.getByRole('link', { name: 'Start the next round' })).toHaveCount(0); expect(await s.content()).not.toContain(g.last.scorer_token); await s.close();
});
test('G7: many rounds: five shown, the rest on a tap; a hidden and a tied round read well', async ({ page }) => {
  const g = await group('league', Array.from({ length: 7 }, (_, i) => ({ players: FOUR, scores: i % 2 ? [4, 4, 5, 5] : [4, 5, 5, 5], status: 'completed' })), { holes: 9 }); await page.goto(`/group/${g.last.scorer_token}`); await expect(page.getByText('2 more rounds')).toBeVisible(); await page.getByText('2 more rounds').click(); await expect(page.getByText('2 more rounds')).toHaveCount(0); const t = await words(page); note(t.slice(0, 420)); expect(t).toMatch(/Mike and Dave tied|Dave and Mike tied/);
});
test('G8: a link that is wrong, an outing that is not a group, and a group page with its server in trouble', async ({ page }) => {
  await page.goto('/group/abcdefghijklmnopqrstuvwxyz123456'); await expect(page.getByRole('link', { name: 'Use our group code' })).toBeVisible(); note((await words(page)).slice(0, 160)); const o = await group(undefined, [{ players: FOUR }]).catch((e) => { note(e.message.slice(0, 100)); return null; }); if (o) { await page.goto(`/group/${o.last.scorer_token}`); await sleep(1000); note((await words(page)).slice(0, 160)); }
  const g = await group('crew', [DONE]); await page.route('**/api/score/match/*/group', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Something broke"}' })); await page.goto(`/group/${g.last.scorer_token}`); await sleep(1500); const t = await words(page); note(`server trouble: ${t.slice(0, 200)}`); expect(t, 'a server fault is not a wrong link').not.toMatch(/doesn't open a group/);
});
test('G9: Send the code: what goes into the group chat works for a friend on another phone', async ({ page, browser }) => {
  const g = await group('crew', [DONE]); await page.context().grantPermissions(['clipboard-read', 'clipboard-write']); await page.addInitScript(() => { Object.defineProperty(navigator, 'share', { value: undefined }); }); await signIn(page, g.code); await row(page, 'Group code').click(); await expect(page.locator('.toast')).toBeVisible(); const text = await page.evaluate(() => navigator.clipboard.readText()); note(text); const f = await browser.newPage(); await siteHeader(f, 'CF-Connecting-IP', testIp()); await f.goto(text.match(/https?:\/\/\S+/)[0].replace(/\.$/, '')); await f.getByLabel('Your group code').fill(g.code); await f.getByRole('button', { name: 'Find my rounds' }).click(); await expect(f.getByRole('heading', { name: 'Mike won' })).toBeVisible(); await f.close();
});
test('V1: first-time visitor: every link and button at the door goes somewhere real', async ({ page }) => {
  await page.goto('/login'); const l = await page.locator('.evp a, header a, footer a').evaluateAll((a) => [...new Set(a.map((x) => x.getAttribute('href')))]); const bad = []; for (const h of l) { if (/^(mailto|https?:)/.test(h) || h === '/manage') continue; const p = h.split('#'); const r = await call('GET', p[0] || '/'); if (r.status !== 200) bad.push(`${h} ${r.status}`); else if (p[1]) { await page.goto(h); await sleep(700); if (!(await page.locator(`#${p[1]}`).count())) bad.push(`${h}: no such place`); } } note(l.join(' ')); expect(bad).toEqual([]);
});
test('V2: a Free round that is done: the way to a new one opens the start form', async ({ page }) => {
  const g = await group('group_free', [{ players: ['Mike', 'Dave'], scores: [4, 5], status: 'completed' }]); await signIn(page, g.code); await expect(page.getByRole('heading', { name: 'Mike won' })).toBeVisible(); await page.getByRole('link', { name: 'Start a new free round' }).click(); await sleep(1500); note(`${page.url().replace(/^.*\/\/[^/]+/, '')}: ${(await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 200)}`); await expect(page.locator('input:visible').first()).toBeVisible();
});
