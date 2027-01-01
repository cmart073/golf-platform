// FL-101: how a player gets in, the group's own page, and starting the next
// round, used on a phone the way a group does. Results are what the server
// saved and what the page says.
import { test as base, expect } from '@playwright/test';
import { RUN, HOLES, testIp, checkServer, call, seedOrg, must, setStatus, siteHeader, trackEvent, cleanup, watchErrors, onHole } from './helpers.mjs';
import { startRelay } from './weak-signal.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const test = base.extend({
  page: async ({ page }, use) => {
    await siteHeader(page, 'CF-Connecting-IP', testIp());
    const errs = watchErrors(page, [/net::ERR_/i]);
    await use(page);
    errs.check();
  },
});
test.beforeAll(checkServer);
test.afterAll(cleanup);

let n = 0;
const FOUR = ['Mike', 'Dave', 'Tom', 'Joe'];
// A group with rounds. rounds: [{ players, games, status, scores: [per player] }], oldest first.
async function group(plan, rounds = [], { holes = 9 } = {}) {
  n += 1; const tag = `door${test.info().workerIndex}x${n}`;
  const org = await seedOrg(tag, { plan }); const made = [];
  const course = await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name: `Pine ${tag} ${RUN}`, holes: HOLES.slice(0, holes), pars: HOLES.slice(0, holes).map((h) => h.par), force_new: true } });
  for (const [i, r] of rounds.entries()) {
    const ev = await must('POST', `/owner/api/orgs/${org.id}/events`, { body: { name: `zz-smoke ${tag} ${i}`, slug: `zz-smoke-${tag}-${i}-${RUN}`, holes, course_id: course.id || course.course?.id, enabled_games: r.games || ['stroke_play'], scoring_mode: 'single', team_size: 1 } });
    trackEvent(ev.id); const teams = [];
    for (const p of r.players) teams.push(await must('POST', `/owner/api/events/${ev.id}/teams`, { body: { team_name: p, players: [p] } }));
    await setStatus(ev.id, 'live');
    if (r.scores) for (let h = 1; h <= (r.upTo || holes); h++) await must('POST', `/api/score/match/${ev.scorer_token}/hole`, { body: { hole_number: h, scores: teams.map((t, k) => ({ team_id: t.id, strokes: r.scores[k] })) } });
    if (r.status) await setStatus(ev.id, r.status);
    made.push({ ...ev, teams });
  }
  const last = made.at(-1);
  const code = last && (await must('POST', `/api/score/match/${last.scorer_token}/group-code`, { body: {}, headers: { 'CF-Connecting-IP': testIp() } })).group_code;
  return { org, rounds: made, last, code, course_id: course.id || course.course?.id };
}
const context = (token) => must('GET', `/api/score/match/${token}/context`);
const tokenOf = (page) => /\/match\/([^/?#]+)/.exec(page.url())?.[1];
const pick = (page, name) => page.getByRole('group', { name: "Who's here" }).getByRole('button', { name: new RegExp(`^${name}( ✓)?$`) });
const row = (page, name) => page.locator('.ev-row').filter({ has: page.locator('b', { hasText: new RegExp(`^${name}$`) }) });
const signIn = async (page, code) => { await page.goto('/login'); await page.getByLabel('Your group code').fill(code); await page.getByRole('button', { name: 'Find my rounds' }).click(); };
const newRound = async (page) => { await expect.poll(() => tokenOf(page), { timeout: 15000 }).toBeTruthy(); const c = await context(tokenOf(page)); trackEvent(c.event.id); return c; };

test('H1 the door: a code opens the group with the round on now first; a wrong one says so; organizers have their own button', async ({ page }) => {
  const g = await group('crew', [{ players: FOUR, scores: [4, 5, 5, 5], status: 'completed' }, { players: FOUR, scores: [5, 4, 5, 5], upTo: 3 }]);
  await page.goto('/login');
  await expect(page.getByRole('link', { name: 'Organizer sign-in' })).toHaveAttribute('href', '/manage');
  await page.getByRole('button', { name: 'Find my rounds' }).click(); await expect(page.getByRole('alert')).toContainText('Type your group code');
  await page.getByLabel('Your group code').fill('maple-birdie-river-10'); await page.getByRole('button', { name: 'Find my rounds' }).click(); await expect(page.getByRole('alert')).toContainText(/code/i);
  await page.getByLabel('Your group code').fill(` ${g.code.toUpperCase()} `); await page.getByRole('button', { name: 'Find my rounds' }).click();
  await expect(page).toHaveURL(new RegExp(`/group/${g.last.scorer_token}`));
  await expect(page.getByRole('region', { name: 'On now' })).toContainText('3 of 9 holes'); await expect(page.getByRole('region', { name: 'On now' })).toContainText('Dave leads at even');
  await expect(page.getByText('Mike won')).toBeVisible(); await expect(row(page, 'Group code')).toContainText(g.code);
  await page.getByRole('link', { name: 'Keep scoring' }).click(); await expect(onHole(page, 4)).toBeVisible({ timeout: 15000 });
  await page.getByRole('link', { name: "Your group's page" }).click(); await expect(page.getByRole('region', { name: 'On now' })).toBeVisible();
  await page.goto('/login'); await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible(); await expect(page.getByRole('link', { name: 'Keep scoring' })).toHaveAttribute('href', `/match/${g.last.scorer_token}`);
});

test('H2 the next round: last week is picked already, one stays home, one is new, another game', async ({ page }) => {
  const g = await group('crew', [{ players: FOUR, games: ['stroke_play', 'skins'], scores: [4, 5, 5, 5], status: 'completed' }]);
  await signIn(page, g.code); await expect(page.getByRole('heading', { name: 'Mike won' })).toBeVisible(); await page.getByRole('link', { name: 'Start the next round' }).click();
  for (const p of FOUR) await expect(pick(page, p)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('group', { name: 'Game' }).getByRole('button', { name: 'Skins ✓' })).toBeVisible();
  await pick(page, 'Joe').click(); await page.getByRole('button', { name: '+ Add a name' }).click(); await page.getByLabel('Name', { exact: true }).fill('Sam'); await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(pick(page, 'Sam')).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Match play', exact: true }).click(); await page.getByRole('button', { name: 'Skins ✓' }).click();
  await page.getByRole('button', { name: 'Start our round' }).click();
  const c = await newRound(page); const token = tokenOf(page); expect(c.teams.map((t) => t.team_name).sort()).toEqual(['Dave', 'Mike', 'Sam', 'Tom']); expect(c.event.status).toBe('live'); expect(c.holes).toHaveLength(9);
  expect(JSON.parse(c.event.enabled_games_json || JSON.stringify(c.event.enabled_games))).toEqual(['match_play']);
  await expect(onHole(page, 1)).toBeVisible({ timeout: 15000 });
  await page.goto(`/group/${g.last.scorer_token}`); await expect(page.getByRole('region', { name: 'On now' }), 'the old link leads to the new round too').toBeVisible(); expect(await page.getByRole('link', { name: 'Keep scoring' }).getAttribute('href')).toBe(`/match/${token}`);
});

test('H3 a double tap on Start makes one round, and so does a lost answer', async ({ page }) => {
  const g = await group('crew', [{ players: FOUR, scores: [4, 5, 5, 5], status: 'completed' }]); await page.goto(`/group/${g.last.scorer_token}/start`);
  let lost = true; await page.route('**/api/score/match/*/group', async (r) => { if (!lost || r.request().method() !== 'POST') return r.fallback(); lost = false; await r.fetch(); return r.abort('connectionreset'); });
  const go = page.getByRole('button', { name: 'Start our round' }); await go.click(); await expect(page.getByRole('alert')).toContainText("won't make two rounds"); await sleep(600); await go.dblclick().catch(() => {});
  const c = await newRound(page); const all = await must('GET', `/owner/api/orgs/${g.org.id}/events`); expect((all.events || all).filter((e) => e.id !== g.last.id).map((e) => e.id)).toEqual([c.event.id]);
});

test('H4 eight players: two fours, each with a link, or one card if you say so', async ({ page }) => {
  const EIGHT = [...FOUR, 'Ann', 'Bea', 'Cal', 'Dee']; const g = await group('league', [{ players: EIGHT, scores: [4, 5, 5, 5, 5, 5, 5, 5], status: 'completed' }]);
  await page.goto(`/group/${g.last.scorer_token}/start`); await expect(page.getByText('Two groups of four')).toBeVisible(); await page.getByRole('button', { name: 'Use one card instead' }).click(); await expect(page.getByText('One phone keeps score for all 8.')).toBeVisible();
  await page.getByRole('button', { name: 'Split into fours' }).click(); await page.getByRole('button', { name: 'Start with 8' }).click();
  const c = await newRound(page); const { groups } = await must('GET', `/owner/api/events/${c.event.id}/play-groups`); expect(groups.map((x) => x.team_ids?.length ?? x.teams?.length)).toEqual([4, 4]);
});

test('H5b a new group with only a code, 2 v 2: partners who switch are there to pick, and the round has them', async ({ page }) => {
  const g = await group('crew', [{ players: ['Old'], status: 'completed' }]); await must('POST', `/owner/api/events/${g.last.id}/status`, { body: { status: 'draft' } }); await must('DELETE', `/owner/api/events/${g.last.id}`);
  await signIn(page, g.code); await page.getByRole('button', { name: '+ Add a name' }).click();
  for (const p of ['Mike', 'Dave', 'Tom', 'Joe']) { await page.getByLabel('Name', { exact: true }).fill(p); await page.keyboard.press('Enter'); }
  await page.getByRole('button', { name: 'Match play', exact: true }).click(); await page.getByRole('group', { name: 'Who plays whom' }).getByRole('button', { name: '2 v 2, switch every 6' }).click(); await expect(page.getByTestId('sides-pick')).not.toContainText('comes with Foursome');
  await page.getByRole('group', { name: 'Who starts together' }).getByRole('button', { name: 'Mike & Tom v Dave & Joe' }).click();
  await page.getByRole('button', { name: 'Start our round' }).click(); const c = await newRound(page); expect(c.bet_config.partners.sides).toHaveLength(3); await expect(page.locator('.sc-side')).toHaveText(['Mike & Tom', 'Dave & Joe']);
});

test('H5 a new group with only a code: adds the names and plays', async ({ page }) => {
  const g = await group('crew', [{ players: ['Old'], status: 'completed' }]); await must('POST', `/owner/api/events/${g.last.id}/status`, { body: { status: 'draft' } }); await must('DELETE', `/owner/api/events/${g.last.id}`);
  await signIn(page, g.code); await expect(page.getByRole('heading', { name: 'Your first round' })).toBeVisible();
  await page.getByRole('button', { name: '+ Add a name' }).click();
  for (const p of ['Mike', 'Dave', 'mike']) { await page.getByLabel('Name', { exact: true }).fill(p); await page.keyboard.press('Enter'); }
  await expect(page.getByRole('group', { name: "Who's here" }).getByRole('button', { name: /✓/ })).toHaveCount(2);
  await page.getByRole('button', { name: 'Start our round' }).click(); const c = await newRound(page); expect(c.teams.map((t) => t.team_name).sort()).toEqual(['Dave', 'Mike']); expect(c.holes).toHaveLength(18);
  await signIn(page, g.code); await expect(page.getByRole('region', { name: 'On now' })).toBeVisible();
});

test('H6 another course with its pars, nine holes, and strokes', async ({ page }) => {
  const g = await group('crew', [{ players: FOUR, scores: [4, 5, 5, 5], status: 'completed' }]); await page.goto(`/group/${g.last.scorer_token}/start`);
  await row(page, 'Course, holes and strokes').click(); await page.getByRole('button', { name: 'Another course' }).click(); await page.getByRole('button', { name: 'Start our round' }).click(); await expect(page.getByRole('alert')).toContainText('Add the course name.');
  await page.getByLabel('Course name').fill('Elm Hollow'); await page.getByRole('button', { name: /^9 holes/ }).click(); await page.getByLabel('Hole 1 par').selectOption('5'); await page.getByLabel('Dave strokes').fill('3'); await page.getByRole('button', { name: 'Start our round' }).click();
  const c = await newRound(page); expect(c.holes).toHaveLength(9); expect(c.holes[0].par).toBe(5); expect(c.teams.find((t) => t.team_name === 'Dave').handicap_strokes).toBe(3);
});

test('H7 no signal: the group page opens from the phone and says so; a start says so and works once it is back', async ({ browser }) => {
  // Through the same stand-in as the scorecard's offline tests: the site's rule
  // to use https only keeps a plain local address from saving its copy.
  const air = await startRelay(); const phone = await browser.newContext({ baseURL: air.url }); const page = await phone.newPage();
  const g = await group('crew', [{ players: FOUR, scores: [4, 5, 5, 5], status: 'completed' }]); await page.goto(`/group/${g.last.scorer_token}`); await expect(page.getByRole('heading', { name: 'Mike won' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 20000 }).toBe(true); await page.reload(); await expect(page.getByRole('heading', { name: 'Mike won' })).toBeVisible(); await sleep(800);
  await phone.setOffline(true); await page.reload(); await expect(page.getByRole('heading', { name: 'Mike won' })).toBeVisible({ timeout: 15000 }); await expect(page.getByText('This is the copy on your phone.')).toBeVisible();
  await page.getByRole('link', { name: 'Start the next round' }).click(); await page.getByRole('button', { name: 'Start our round' }).click(); await expect(page.getByRole('alert')).toContainText('No signal');
  await phone.setOffline(false); await sleep(600); await page.getByRole('button', { name: 'Start our round' }).click(); await newRound(page); await phone.close(); await air.close();
});

test('H8 a Free group and a trip have no next round here, and say what there is', async ({ page }) => {
  const f = await group('group_free', [{ players: ['Mike', 'Dave'], scores: [4, 5], upTo: 2 }]); await page.goto(`/group/${f.last.scorer_token}`); await expect(page.getByRole('region', { name: 'On now' })).toBeVisible();
  await expect(row(page, 'Start another round')).toHaveCount(0); await row(page, 'Keep this group').click(); await expect(page.getByRole('dialog', { name: /^Upgrade/ })).toBeVisible();
  await page.goto(`/group/${f.last.scorer_token}/start`); await expect(page).toHaveURL(new RegExp(`/group/${f.last.scorer_token}$`));
  const t = await group('trip', [{ players: FOUR, scores: [4, 5, 5, 5], status: 'completed' }]); await page.goto(`/group/${t.last.scorer_token}`); await expect(page.getByRole('heading', { name: 'Days played' })).toBeVisible(); await expect(page.getByRole('link', { name: 'Open the last day' })).toHaveAttribute('href', `/match/${t.last.scorer_token}`);
});

test('H9 the season page: names at zero before the first round, and the way to the next one', async ({ page }) => {
  const g = await group('league', [{ players: FOUR }]); await page.goto(`/group/${g.last.scorer_token}`); await row(page, 'Season table').click();
  await expect(page.locator('.ss-waiting')).toContainText('Mike'); await page.getByRole('link', { name: 'Play the first round' }).click(); await expect(page.getByRole('heading', { name: "Who's here?" })).toBeVisible();
});

test('H10 fits a phone: nothing sideways, a thumb can hit it all, also at 320 wide', async ({ page }) => {
  const g = await group('league', [{ players: ['Bartholomew Featherstonehaugh', ...FOUR.slice(1)], scores: [4, 5, 5, 5], status: 'completed' }, { players: ['Bartholomew Featherstonehaugh', ...FOUR.slice(1)], scores: [4, 5, 5, 5], upTo: 2 }]); const bad = [];
  for (const width of [412, 320]) for (const path of ['/login', `/group/${g.last.scorer_token}`, `/group/${g.last.scorer_token}/start`]) {
    await page.setViewportSize({ width, height: 740 }); await page.goto(path); await expect(page.locator('.ev-body')).toBeVisible(); if (/start/.test(path)) await row(page, 'Course, holes and strokes').click();
    await sleep(300);
    bad.push(...await page.evaluate((at) => { const out = []; if (document.documentElement.scrollWidth > document.documentElement.clientWidth) out.push(`${at} sideways`); for (const b of document.querySelectorAll('.evp button, .evp a.sc-btn, .evp .ev-row')) { const r = b.getBoundingClientRect(); if (r.width && (r.height < 44 || r.width < 44) && !b.classList.contains('gh-text')) out.push(`${at} small: ${b.innerText.slice(0, 30)} ${Math.round(r.width)}x${Math.round(r.height)}`); } return out; }, `${width} ${path.replace(g.last.scorer_token, 'x')}`));
  }
  expect(bad).toEqual([]);
});

test('H11 a double tap on the way in only opens the card: no score, no other hole', async ({ page }) => {
  const g = await group('crew', [{ players: FOUR, scores: [4, 5, 5, 5], upTo: 3 }]);
  const twice = async (thing) => { const b = await thing.boundingBox(); const at = [b.x + b.width / 2, b.y + b.height / 2]; await page.touchscreen.tap(...at); await sleep(200); await page.touchscreen.tap(...at); await sleep(700); };
  const same = async (what) => { await expect(onHole(page, 4), what).toBeVisible({ timeout: 15000 }); expect((await context(g.last.scorer_token)).teams.map((t) => Object.keys(t.scores || {}).length), what).toEqual([3, 3, 3, 3]); };
  await signIn(page, g.code); await twice(page.getByRole('link', { name: 'Keep scoring' })); await same('from the group page');
  await page.goto('/login'); await twice(page.getByRole('link', { name: 'Keep scoring' })); await same('from the door');
  await page.goto(`/group/${g.last.scorer_token}`); await expect(page.getByRole('region', { name: 'On now' })).toBeVisible();
});

test('H12 two rounds on at once: each card is there, and Keep scoring stays with the one you came from', async ({ page }) => {
  const g = await group('crew', [{ players: ['Mike', 'Dave'], scores: [4, 5], upTo: 2 }, { players: ['Tom', 'Joe'], scores: [5, 4], upTo: 5, games: ['stroke_play', 'skins'] }]); const [a, b] = g.rounds;
  const box = (who) => page.getByRole('region', { name: `On now: ${who}` });
  await page.goto(`/match/${a.scorer_token}`); await expect(onHole(page, 3)).toBeVisible({ timeout: 15000 }); await page.getByRole('link', { name: "Your group's page" }).click();
  await expect(page.getByRole('region', { name: /^On now/ })).toHaveCount(2); await expect(page.getByRole('region', { name: /^On now/ }).first()).toContainText('Dave and Mike'); await expect(box('Dave and Mike')).toContainText('2 of 9 holes'); await expect(box('Joe and Tom')).toContainText('5 of 9 holes'); await expect(box('Joe and Tom')).toContainText('Skins');
  await page.getByRole('link', { name: 'Keep scoring' }).first().click(); await expect(page).toHaveURL(new RegExp(`/match/${a.scorer_token}`)); await expect(onHole(page, 3)).toBeVisible({ timeout: 15000 });
  // In with the code, then the other card: the door remembers the one picked.
  await signIn(page, g.code); await box('Dave and Mike').getByRole('link').click(); await expect(page).toHaveURL(new RegExp(`/match/${a.scorer_token}`)); await expect(onHole(page, 3)).toBeVisible({ timeout: 15000 });
  await page.goto('/login'); await expect(page.getByRole('link', { name: 'Keep scoring' })).toHaveAttribute('href', `/match/${a.scorer_token}`); expect(b.scorer_token).not.toBe(a.scorer_token);
  for (const width of [412, 320]) { await page.setViewportSize({ width, height: 740 }); await page.goto(`/group/${a.scorer_token}`); await expect(box('Dave and Mike')).toBeVisible(); expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `${width}`).toBe(true); }
});

test('H13 an organizer who uses team links: the code says to ask them, and starts nothing', async ({ page }) => {
  const g = await group('crew', [{ players: ['Mike', 'Dave'] }]); const { event } = await must('GET', `/owner/api/events/${g.last.id}`);
  const ev = await must('POST', `/owner/api/orgs/${g.org.id}/events`, { body: { name: 'zz-smoke team links', slug: `zz-smoke-teamlinks-${test.info().workerIndex}-${RUN}`, holes: 9, course_id: event.course_id, enabled_games: ['stroke_play'], scoring_mode: 'distributed', team_size: 2 } }); trackEvent(ev.id); expect(ev.scorer_token).toBeFalsy();
  await must('DELETE', `/owner/api/events/${g.last.id}`); await signIn(page, g.code);
  await expect(page.getByRole('status')).toContainText('Ask your organizer'); await expect(page).toHaveURL(/\/login$/);
});

test('H14 a name typed but not added still plays; a fifth is shown first', async ({ page }) => {
  const g = await group('crew', [{ players: ['Mike', 'Dave'], scores: [4, 5], status: 'completed' }]); const box = page.getByLabel('Name', { exact: true }); const add = page.getByRole('button', { name: '+ Add a name' });
  await page.goto(`/group/${g.last.scorer_token}/start`); await add.click(); await box.fill(' Sam '); await page.getByRole('button', { name: 'Start our round' }).click();
  expect((await newRound(page)).teams.map((t) => t.team_name).sort()).toEqual(['Dave', 'Mike', 'Sam']);
  const f = await group('crew', [{ players: FOUR, scores: [4, 5, 5, 5], status: 'completed' }]); await page.goto(`/group/${f.last.scorer_token}/start`); await add.click(); await box.fill('Sam'); await page.getByRole('button', { name: 'Start our round' }).click();
  await expect(page.getByRole('alert')).toContainText('Sam is on the list now'); await expect(pick(page, 'Sam')).toHaveAttribute('aria-pressed', 'true'); await sleep(600); await page.getByRole('button', { name: 'Start with 5' }).click(); expect((await newRound(page)).teams).toHaveLength(5);
});

test('H15 the wrong game put right is a new round, and both are there to pick from', async ({ page }) => {
  const g = await group('crew', [{ players: FOUR, scores: [4, 5, 5, 5], status: 'completed' }]); await page.goto(`/group/${g.last.scorer_token}/start`); await page.getByRole('button', { name: 'Start our round' }).click(); await newRound(page); const wrong = tokenOf(page);
  await page.goto(`/group/${wrong}`); await row(page, 'Start another round').click(); await page.getByRole('button', { name: 'Skins', exact: true }).click(); await page.getByRole('button', { name: 'Start our round' }).click(); await expect(page).not.toHaveURL(/\/start/); const c = await newRound(page); expect(tokenOf(page)).not.toBe(wrong);
  expect(JSON.parse(c.event.enabled_games_json || JSON.stringify(c.event.enabled_games)).sort()).toEqual(['skins', 'stroke_play']);
  await page.goto(`/group/${tokenOf(page)}`); await expect(page.getByRole('region', { name: /^On now/ })).toHaveCount(2); await expect(page.getByRole('region', { name: /^On now/ }).first()).toContainText('Skins');
});

test('H16 the organizer ended the links: the code still starts the next round with the same names', async ({ page }) => {
  const g = await group('crew', [{ players: FOUR, scores: [4, 5, 5, 5] }]); await must('PATCH', `/owner/api/events/${g.last.id}`, { body: { token_policy: 'on_complete' } }); await setStatus(g.last.id, 'completed'); await sleep(1100);
  await signIn(page, g.code); await expect(page.getByRole('status')).toContainText('ended the links'); await page.getByRole('link', { name: 'Start the next round' }).click(); await expect(page.getByRole('heading', { name: 'New round' })).toBeVisible();
  for (const p of FOUR) await expect(pick(page, p)).toHaveAttribute('aria-pressed', 'true'); await page.getByRole('button', { name: 'Start our round' }).click(); expect((await newRound(page)).teams).toHaveLength(4);
  await page.goto(`/group/${g.last.scorer_token}`); await expect(page.getByRole('link', { name: 'Use our group code' })).toBeVisible();
});

test("H17 trouble on our side is not a wrong link; the group page's own address works at the door; a new code asks first", async ({ page }) => {
  const g = await group('group_free', [{ players: ['Mike', 'Dave'], scores: [4, 5], upTo: 2 }]); let down = true; await page.route('**/api/score/match/*/group', (r) => (down ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Trouble"}' }) : r.fallback()));
  await signIn(page, `https://fairwayslive.com/group/${g.last.scorer_token}`); await expect(page.getByRole('heading', { name: 'Something went wrong on our side' })).toBeVisible(); await expect(page.getByText("doesn't open a group")).toHaveCount(0);
  down = false; await page.getByRole('button', { name: 'Try again' }).click(); await expect(page.getByRole('region', { name: 'On now' })).toBeVisible();
  await row(page, 'Group code').click(); await expect(page.getByRole('dialog')).toContainText('that one stops working'); await page.getByRole('button', { name: 'Not now' }).click();
  expect((await must('POST', '/api/public/group-login', { body: { code: g.code }, headers: { 'CF-Connecting-IP': testIp() } })).scorer_url, 'the code the others have still works').toBe(`/match/${g.last.scorer_token}`);
});

test('H18 the code typed on the not found page goes the same ways', async ({ page }) => {
  const lost = async (code) => { await page.goto('/no-such-page'); await page.getByLabel('Have a group code?').fill(code); await page.getByRole('button', { name: 'Go to our round' }).click(); };
  const g = await group('crew', [{ players: ['Mike', 'Dave'], scores: [4, 5], upTo: 2 }]); await lost(g.code); await expect(page).toHaveURL(new RegExp(`/group/${g.last.scorer_token}$`)); await expect(page.getByRole('region', { name: 'On now' })).toBeVisible();
  await must('DELETE', `/owner/api/events/${g.last.id}`); await lost(g.code); await expect(page.getByRole('heading', { name: 'Your first round' })).toBeVisible();
  await page.getByRole('button', { name: '+ Add a name' }).click(); for (const p of ['Ann', 'Ben']) { await page.getByLabel('Name', { exact: true }).fill(p); await page.keyboard.press('Enter'); } await page.getByRole('button', { name: 'Start our round' }).click(); expect((await newRound(page)).teams).toHaveLength(2);
});

test('H19 a round started by mistake can be taken off the page; one with a score, or a score waiting on this phone, can not', async ({ page }) => {
  const g = await group('crew', [{ players: FOUR, scores: [4, 5, 5, 5], status: 'completed' }]); const off = page.getByRole('button', { name: 'Started by mistake? Take it off' }); const yes = page.getByRole('button', { name: 'Take it off', exact: true });
  await signIn(page, g.code); await page.getByRole('link', { name: 'Start the next round' }).click(); await page.getByRole('button', { name: 'Wolf', exact: true }).click(); await page.getByRole('button', { name: 'Start our round' }).click(); await newRound(page); const wrong = tokenOf(page);
  await page.goto(`/group/${wrong}`); await expect(page.getByRole('region', { name: 'On now' })).toBeVisible(); await off.click(); await expect(page.getByRole('dialog')).toContainText('Nobody has a score on it'); await page.getByRole('button', { name: 'Keep it' }).click(); await expect(page.getByRole('region', { name: 'On now' })).toBeVisible();
  // The answer gets lost on the way: the page goes by what the server has.
  await page.route('**/round', async (r) => { await r.fetch(); await r.abort('connectionreset'); }); await off.click(); await yes.click(); await expect(page.getByText('Round taken off')).toBeVisible({ timeout: 15000 }); await expect(page.getByRole('region', { name: 'On now' })).toHaveCount(0); await page.unroute('**/round');
  expect((await context(wrong)).event.status).toBe('completed'); await expect(page.getByText('Mike won').first()).toBeVisible(); await expect(page.getByRole('link', { name: 'Start the next round' })).toBeVisible();
  await page.goto('/login'); await expect(page.getByRole('link', { name: 'Keep scoring' })).not.toHaveAttribute('href', `/match/${wrong}`);
  await signIn(page, g.code); await expect(page).toHaveURL(new RegExp(`/group/${g.last.scorer_token}`));
  // With a score on it there is nothing to take off, also when the score came in while the question was up.
  await page.getByRole('link', { name: 'Start the next round' }).click(); await page.getByRole('button', { name: 'Start our round' }).click(); const c = await newRound(page); const t = tokenOf(page); await page.goto(`/group/${t}`); await off.click();
  await must('POST', `/api/score/match/${t}/hole`, { body: { hole_number: 1, scores: [{ team_id: c.teams[0].id, strokes: 4 }] } }); await yes.click(); await expect(page.getByText('This round has a score on it')).toBeVisible(); await expect(page.getByRole('dialog')).toHaveCount(0); await expect(page.getByRole('region', { name: 'On now' })).toBeVisible(); await expect(off).toHaveCount(0); expect((await context(t)).event.status).toBe('live');
  // A score that couldn't be sent yet is only on this phone: the round stays.
  const w = await group('crew', [{ players: ['Mike', 'Dave'] }, { players: ['Tom', 'Joe'], scores: [4, 5], upTo: 1 }]); const k = w.rounds[0].scorer_token; await page.route('**/hole', (r) => r.abort('connectionreset'));
  await page.goto(`/match/${k}`); await page.locator('.sc-entry .sc-pad').first().locator('button[data-score="4"]').click(); await expect(page.locator('.sc-note')).toContainText('saved on this phone', { timeout: 15000 });
  await page.goto(`/group/${k}`); await off.click(); await expect(page.getByText('A score for it is still on this phone')).toBeVisible(); await expect(page.getByRole('dialog')).toHaveCount(0); expect((await context(k)).event.status).toBe('live');
});

test('H22 the right round is finished: the code and the big button lead to the next one, and the wrong one can still be opened or taken off', async ({ page }) => {
  const g = await group('crew', [{ players: FOUR, games: ['wolf'] }, { players: FOUR, scores: [4, 5, 5, 5] }]); const wrong = g.rounds[0].scorer_token; await page.goto(`/group/${g.last.scorer_token}`); await expect(page.getByRole('link', { name: /^Keep scoring/ })).toHaveCount(2);
  await setStatus(g.last.id, 'completed'); await signIn(page, g.code); await expect(page).toHaveURL(new RegExp(`/group/${g.last.scorer_token}`)); await expect(page.locator('.ev-dock')).toContainText('Start the next round'); await expect(page.getByText('Mike won').first()).toBeVisible();
  const box = page.getByRole('region', { name: 'Not started yet' }); await expect(box).toContainText('Wolf'); await expect(page.getByRole('region', { name: 'On now' })).toHaveCount(0);
  await box.getByRole('link', { name: 'Open its scorecard' }).click(); await expect(page).toHaveURL(new RegExp(`/match/${wrong}`)); await page.goto(`/group/${wrong}`); await expect(page.locator('.ev-dock')).toContainText('Start the next round');
  await box.getByRole('button', { name: 'Started by mistake? Take it off' }).click(); await page.getByRole('button', { name: 'Take it off', exact: true }).click(); await expect(page.getByText('Round taken off')).toBeVisible({ timeout: 15000 }); await expect(box).toHaveCount(0); expect((await context(wrong)).event.status).toBe('completed');
});

test("H23 best ball: one player's score, no team score yet: nothing offers to take the round off, and the server refuses", async ({ page }) => {
  const g = await group('crew', [{ players: FOUR, scores: [4, 5, 5, 5], status: 'completed' }]); const ev = await must('POST', `/owner/api/orgs/${g.org.id}/events`, { body: { name: 'zz-smoke best ball', slug: `zz-smoke-bb-${test.info().workerIndex}-${n}-${RUN}`, holes: 9, course_id: g.course_id, enabled_games: ['stroke_play'], scoring_mode: 'single', team_size: 4, balls_counted: 2 } }); trackEvent(ev.id);
  const oak = await must('POST', `/owner/api/events/${ev.id}/teams`, { body: { team_name: 'Oak', players: FOUR } }); await setStatus(ev.id, 'live'); const off = page.getByRole('button', { name: 'Started by mistake? Take it off' }); const player = (v) => must('POST', `/api/score/${oak.access_token}/players-hole`, { body: { hole_number: 1, strokes: [v, null, null, null] } });
  await page.goto(`/group/${ev.scorer_token}`); await expect(off).toBeVisible(); await player(4); await off.click(); await page.getByRole('button', { name: 'Take it off', exact: true }).click(); await expect(page.getByText('A player has a score on it')).toBeVisible({ timeout: 15000 }); await expect(off).toHaveCount(0); await expect(page.getByRole('region', { name: 'On now' })).toBeVisible(); expect((await context(ev.scorer_token)).event.status).toBe('live');
  await player(null); await page.reload(); await off.click(); await page.getByRole('button', { name: 'Take it off', exact: true }).click(); await expect(page.getByText('Round taken off')).toBeVisible({ timeout: 15000 });
});

test('H24 a score in the same moment as the round is taken off, sixty times: never a closed round with a score on it', async () => {
  test.setTimeout(120000); const seen = {}; const wait = [0, 2, 4, 6, 8];
  for (let k = 0; k < 6; k++) {
    const g = await group('league', Array.from({ length: 10 }, () => ({ players: ['Mike', 'Dave'] })));
    for (const [i, r] of g.rounds.entries()) {
      const t = r.scorer_token; const ip = { 'CF-Connecting-IP': testIp() }; const first = i % 2; const late = wait[i % 5];
      const off = async () => { if (first) await sleep(late); return call('POST', `/api/score/match/${t}/round`, { body: { action: 'take_off' }, headers: ip }); };
      const put = async () => { if (!first) await sleep(late); return call('POST', `/api/score/match/${t}/hole`, { body: { hole_number: 1, scores: [{ team_id: r.teams[0].id, strokes: 4 }] }, headers: ip }); };
      const [x, y] = await Promise.all([off(), put()]); const c = await context(t); const has = Object.keys(c.teams.find((p) => p.id === r.teams[0].id).scores || {}).length;
      const key = `${c.event.status}${has ? ' with the score' : ''}, off ${x.status}, score ${y.status}`; seen[key] = (seen[key] || 0) + 1;
    }
  }
  console.log(`H24 ${JSON.stringify(seen)}`);
  expect(Object.keys(seen).filter((k) => !['live with the score, off 409, score 200', 'completed, off 200, score 403'].includes(k))).toEqual([]);
});

test('H20 somebody on the card never showed up: the round can still be finished', async ({ page }) => {
  const g = await group('crew', [{ players: FOUR }]); const c = await context(g.last.scorer_token); let asked = ''; page.on('dialog', (d) => { asked = d.message(); d.accept(); });
  for (let h = 1; h <= 9; h++) await must('POST', `/api/score/match/${g.last.scorer_token}/hole`, { body: { hole_number: h, scores: c.teams.filter((t) => t.team_name !== 'Joe').map((t) => ({ team_id: t.id, strokes: 4 })) } });
  await page.goto(`/match/${g.last.scorer_token}`); await page.getByRole('button', { name: 'Finish', exact: true }).click(); await expect.poll(async () => (await context(g.last.scorer_token)).event.status, { timeout: 15000 }).toBe('completed'); expect(asked).toContain("0 of 9 holes have everyone's score");
  await page.goto(`/group/${g.last.scorer_token}`); await expect(page.getByRole('region', { name: 'On now' })).toHaveCount(0); await expect(page.getByText('tied').first()).toBeVisible();
});

test("H21 last week's round never finished says so with its day, and an old one waiting doesn't stop the next", async ({ page }) => {
  const g = await group('crew', [{ players: FOUR, scores: [4, 5, 5, 5], upTo: 3 }]); const old = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10); await must('PATCH', `/owner/api/events/${g.last.id}`, { body: { date: old } });
  await page.goto(`/group/${g.last.scorer_token}`); const box = page.getByRole('region', { name: 'Not finished' }); await expect(box).toBeVisible(); await expect(box).toContainText(String(Number(old.slice(8)))); await expect(box.getByRole('button')).toHaveCount(0); await expect(page.getByRole('link', { name: 'Keep scoring' })).toBeVisible();
  await setStatus(g.last.id, 'draft'); await page.reload(); await expect(page.getByRole('region', { name: 'Up next' })).toBeVisible(); await row(page, 'Start another round').click(); await page.getByRole('button', { name: 'Start our round' }).click(); expect(await newRound(page)).toBeTruthy(); expect(tokenOf(page)).not.toBe(g.last.scorer_token);
});

test('H25 nine holes last time, eighteen this time, on a course with eighteen', async ({ page }) => {
  const g = await group('crew', [{ players: FOUR }], { holes: 18 }); const start = async (holes) => { await row(page, 'Course, holes and strokes').click(); await page.getByRole('button', { name: new RegExp(`^${holes} holes`) }).click(); await page.getByRole('button', { name: 'Start our round' }).click(); return newRound(page); };
  await page.goto(`/group/${g.last.scorer_token}/start`); const nine = await start(9); expect(nine.holes).toHaveLength(9);
  await must('POST', `/api/score/match/${tokenOf(page)}/hole`, { body: { hole_number: 1, scores: nine.teams.map((t) => ({ team_id: t.id, strokes: 4 })) } }); await setStatus(nine.event.id, 'completed'); const was = tokenOf(page);
  await page.goto(`/group/${was}/start`); await expect(row(page, 'Course, holes and strokes')).toContainText('9 holes'); const all = await start(18); expect(tokenOf(page)).not.toBe(was);
  expect(all.holes.map((h) => h.par)).toEqual(HOLES.map((h) => h.par));
});

test('H26 tapping the same spot again and again answers neither a new code nor taking a round off', async ({ page }) => {
  const g = await group('crew', [{ players: FOUR }]); const ask = page.getByRole('dialog'); const seen = [];
  for (const every of [600, 800]) for (const [button, yes] of [[page.getByRole('button', { name: 'Started by mistake? Take it off' }), 'Take it off'], [row(page, 'Group code'), 'Make a code']]) {
    await page.goto(`/group/${g.last.scorer_token}`); await button.click(); const b = await ask.getByRole('button', { name: yes, exact: true }).boundingBox();
    for (let i = 0; i < 5; i++) { const from = Date.now(); await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); await sleep(Math.max(0, every - (Date.now() - from))); }
    if (!(await ask.count())) seen.push(`${yes}, every ${every} ms`);
  }
  expect(seen, 'answered by a tap').toEqual([]); expect((await context(g.last.scorer_token)).event.status).toBe('live');
  expect((await must('POST', '/api/public/group-login', { body: { code: g.code }, headers: { 'CF-Connecting-IP': testIp() } })).scorer_url, 'the old code still works').toBe(`/match/${g.last.scorer_token}`);
});
