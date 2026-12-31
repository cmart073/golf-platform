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
    const errs = watchErrors(page, [/Refused to load the image/i, /net::ERR_/i]);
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

// ── Before the day ──
test('E1 a new event: the list says what is left, teams come from a pasted list, a bad line is pointed at', async ({ page }) => {
  const ev = await seed({ shotgun: true });
  await go(page, ev);
  await expect(page.getByRole('heading', { name: '1 of 3 ready' })).toBeVisible();
  await expect(row(page, 'Teams')).toContainText('None yet');
  await row(page, 'Teams').click();
  await expect(page.getByRole('heading', { name: 'No teams yet' })).toBeVisible();
  await row(page, 'Paste a list').click();
  await page.getByRole('textbox', { name: /One team a line/ }).fill('Oak, Ann, Ben, 1\n, Cal, Dee\nElm, Eve, Fay');
  await page.getByRole('button', { name: 'Add the list' }).click();
  await expect(page.getByRole('alert')).toContainText('Line 2 has players but no team name.');
  expect((await read(ev)).teams, 'nothing goes in before the list is right').toHaveLength(0);
  await page.getByRole('button', { name: 'Add the 2 good teams' }).click();
  await expect(page.getByRole('heading', { name: '2 teams' })).toBeVisible();
  const saved = (await read(ev)).teams;
  expect(saved.map((t) => [t.team_name, t.players, t.starting_hole])).toEqual([['Oak', ['Ann', 'Ben'], 1], ['Elm', ['Eve', 'Fay'], null]]);
});

test('E2 starting holes: the list, the share tab and Open scoring all say who has none; one tap gives open ones', async ({ page }) => {
  const ev = await seed({ shotgun: true, teams: [{ ...TWO[0], starting_hole: 1 }, TWO[1], { team_name: 'Fir', players: ['x', 'y'] }] });
  await go(page, ev);
  await expect(row(page, 'Starting holes')).toContainText('2 teams have no hole. Their signs would say Hole 1.');
  await tab(page, 'Share').click();
  await expect(page.locator('.ev-warn')).toContainText('Set 2 starting holes before you print');
  await expect(page.locator('.ev-warn')).toContainText('Elm and Fir would say Hole 1');
  await page.getByRole('link', { name: 'Set the holes' }).click();
  await expect(page.getByRole('heading', { name: 'Need something (2)' })).toBeVisible();
  await page.getByRole('button', { name: 'Give them open holes' }).click();
  await expect(sheet(page)).toContainText('Give 2 teams a starting hole?');
  expect((await team(ev, 'Elm')).starting_hole, 'nothing before the yes').toBe(null);
  await sheet(page).getByRole('button', { name: 'Set them' }).click();
  await expect(page.getByText('2 starting holes set')).toBeVisible();
  expect((await read(ev)).teams.map((t) => t.starting_hole)).toEqual([1, 2, 3]);
  await tab(page, 'Overview').click();
  await expect(page.getByRole('heading', { name: 'Ready to go' })).toBeVisible();
});

test('E3 Open scoring says what it does and what is missing, and only opens on yes', async ({ page }) => {
  const ev = await seed({ shotgun: true, teams: TWO });
  await go(page, ev);
  await page.getByRole('button', { name: 'Open scoring' }).click();
  await expect(sheet(page)).toContainText('All 2 teams can enter scores');
  await expect(sheet(page)).toContainText('2 teams have no starting hole.');
  await sheet(page).getByRole('button', { name: 'Not yet' }).click(); await sleep(300);
  expect((await read(ev)).event.status).toBe('draft');
  await page.getByRole('button', { name: 'Open scoring' }).click();
  await sheet(page).getByRole('button', { name: 'Open it now' }).click();
  await expect(page.getByRole('heading', { name: '0 of 2 teams are scoring' })).toBeVisible();
  expect((await read(ev)).event.status).toBe('live');
});

// ── On the day ──
test('E4 during play: who has no score, their sign, a message, the board, and a careful finish', async ({ page }) => {
  const ev = await seed({ teams: [...TWO, { team_name: 'Fir', players: ['x', 'y'] }], status: 'live' });
  await score(ev.teams[0], 1, 3); await allIn(ev.teams[1], 5);
  await go(page, ev);
  await expect(page.getByRole('heading', { name: '2 of 3 teams are scoring' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'No score yet (1)' })).toBeVisible();
  await row(page, 'Fir').click();
  await expect(sheet(page)).toContainText('Scan to enter your scores');
  await sheet(page).getByRole('button', { name: 'Copy their link' }).click();
  await expect.poll(() => clip(page)).toContain(`/score/${ev.teams[2].access_token}`);
  await sheet(page).getByRole('button', { name: 'Close' }).click();
  await expect(row(page, '1. Oak')).toContainText('-1', { timeout: 15000 });

  await page.getByRole('textbox', { name: 'Announcement text' }).fill('Lunch at the turn');
  await page.getByRole('button', { name: 'Post' }).click();
  await expect.poll(async () => (await read(ev)).event.announcement).toBe('Lunch at the turn');
  await page.getByRole('button', { name: 'Clear' }).click();
  await expect.poll(async () => (await read(ev)).event.announcement || '').toBe('');

  await row(page, 'The leaderboard is showing').click();
  await expect(row(page, 'The leaderboard is hidden')).toBeVisible();
  expect((await read(ev)).event.leaderboard_visible).toBe(0);
  await row(page, 'The leaderboard is hidden').click();
  await expect(row(page, 'The leaderboard is showing')).toBeVisible();

  await page.getByRole('button', { name: 'Finish the event' }).click();
  await expect(sheet(page)).toContainText('2 teams are still out');
  await expect(sheet(page)).toContainText('Oak'); await expect(sheet(page)).toContainText('1 of 18 holes in');
  await sheet(page).getByRole('button', { name: 'Wait for them' }).click();
  expect((await read(ev)).event.status).toBe('live');
  await page.getByRole('button', { name: 'Finish the event' }).click();
  await sheet(page).getByRole('button', { name: 'Finish anyway' }).click();
  await expect(page.getByText('Pass it on')).toBeVisible();
  expect((await read(ev)).event.status).toBe('completed');
});

test('E5 no signal at the table: the last picture stays, and says when it is from', async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' });
  await go(page, ev);
  await page.context().setOffline(true);
  await expect(page.getByText('You have no signal')).toBeVisible({ timeout: 25000 });
  await expect(row(page, 'Oak')).toBeVisible();
  await page.context().setOffline(false);
  await expect(page.getByText('You have no signal')).toHaveCount(0, { timeout: 25000 });
});

test('E5b a sign-in that ran out still opens the sign-in again; bad signal never reloads the page', async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' });
  await go(page, ev);
  let loads = 0; page.on('request', (r) => { if (r.isNavigationRequest() && r.frame() === page.mainFrame()) loads += 1; });
  await page.route('**/manage/api/**', (r) => r.abort());
  await expect(page.getByText('You have no signal')).toBeVisible({ timeout: 25000 });
  await sleep(1000); expect(loads, 'no reload without signal').toBe(0);
  await page.unroute('**/manage/api/**');
  // Cloudflare Access answers a call without a session with a redirect to its own address.
  await page.route('**/manage/api/**', (r) => r.fulfill({ status: 302, headers: { location: 'http://127.0.0.1:9/sign-in' } }));
  await expect.poll(() => loads, { timeout: 25000 }).toBe(1);
});

// ── Afterwards ──
test('E6 afterwards: the winner, the links and files, a late fix that asks, and open again', async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' });
  await allIn(ev.teams[0], 4); await allIn(ev.teams[1], 5); await setStatus(ev.id, 'completed');
  await go(page, ev);
  await expect(page.getByRole('heading', { name: 'Oak wins' })).toBeVisible({ timeout: 15000 });
  await row(page, 'Results page').click();
  await expect.poll(() => clip(page)).toContain(`/e/${ev.slug}/results`);
  const file = page.waitForEvent('download'); await row(page, 'Spreadsheet of scores').click();
  expect((await file).suggestedFilename()).toMatch(/\.csv$/);
  await row(page, 'Fix a score').click(); await row(page, 'Elm').click();
  await page.locator('.sc-card th[data-hole="2"] button').click();
  await page.locator('.sc-pad button[data-score="3"]').click();
  await expect(sheet(page)).toContainText('Change Elm, hole 2: 5 to 3?');
  await sheet(page).getByRole('button', { name: 'Not now' }).click();
  expect((await team(ev, 'Elm')).scores[2].strokes).toBe(5);
  await page.locator('.sc-pad button[data-score="3"]').click();
  await sheet(page).getByRole('button', { name: 'Change it' }).click();
  await expect(page.getByText('Hole 2 is now 3')).toBeVisible();
  expect((await team(ev, 'Elm')).scores[2]).toMatchObject({ strokes: 3, updated_by: 'admin' });
  await tab(page, 'Overview').click();
  await row(page, 'Open scoring again').click(); await sheet(page).getByRole('button', { name: 'Open it again' }).click();
  await expect.poll(async () => (await read(ev)).event.status).toBe('live');
});

test('E7 afterwards: a rematch opens the new event, clean', async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); await score(ev.teams[0], 1, 4); await setStatus(ev.id, 'completed');
  await go(page, ev);
  await page.getByRole('button', { name: 'Start a rematch' }).click();
  await expect(page).not.toHaveURL(new RegExp(ev.id), { timeout: 15000 });
  trackEvent(page.url().match(/event\/([^?]+)/)[1]);
  await expect(page.getByRole('button', { name: 'Open scoring' })).toBeVisible();
  await expect(row(page, 'Teams')).toContainText('2 teams, 4 players');
});

// ── A team, inside ──
test('E8 everything about a team: name, players, hole, handicap, link, score, card, delete', async ({ page }) => {
  const ev = await seed({ shotgun: true, teams: TWO, status: 'live' }); const old = ev.teams[0].access_token;
  await go(page, ev, `?tab=teams&team=${ev.teams[0].id}`);
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await row(page, 'Team name').click(); await page.getByLabel('Team name', { exact: true }).fill('Big Oak'); await save.click();
  await expect(page.getByRole('heading', { name: 'Big Oak' })).toBeVisible();
  await row(page, 'Players').click(); await page.getByLabel('Players, with commas between').fill('Ann, Ben, Kim'); await save.click();
  await expect(row(page, 'Players')).toContainText('Ann, Ben, Kim');
  await row(page, 'Starting hole').click(); await page.getByRole('button', { name: 'Start on hole 7' }).click();
  await expect(row(page, 'Starting hole')).toContainText('Hole 7');
  await row(page, 'Team handicap').click(); await page.getByLabel('Strokes', { exact: true }).fill('5'); await save.click();
  await expect(row(page, 'Team handicap')).toContainText('5 strokes');
  expect(await team(ev, 'Big Oak')).toMatchObject({ players: ['Ann', 'Ben', 'Kim'], starting_hole: 7, handicap_strokes: 5 });

  await page.locator('.sc-card th[data-hole="4"] button').click();
  await page.locator('.sc-pad button[data-score="6"]').click();
  await expect(page.getByText('Hole 4 is now 6')).toBeVisible();
  expect((await team(ev, 'Big Oak')).scores[4].strokes).toBe(6);

  await row(page, 'Their scoring link').click();
  await page.getByRole('button', { name: 'Copy the link' }).click();
  await expect.poll(() => clip(page)).toContain(`/score/${old}`);
  await page.getByRole('button', { name: 'Make a new link' }).click();
  await sheet(page).getByRole('button', { name: 'Make a new link' }).click();
  await expect(page.getByText('New link made')).toBeVisible();
  expect((await call('GET', `/api/score/${old}/context`)).status, 'the old one stops').toBe(404);

  const now = await team(ev, 'Big Oak'); for (let h = 1; h <= 18; h++) await score(now, h, 4);
  await must('POST', `/api/score/${now.access_token}/submit`, { body: {} });
  await page.reload();
  await page.getByRole('button', { name: 'Open their card again' }).click();
  await expect.poll(async () => (await team(ev, 'Big Oak')).locked_at).toBe(null);

  await page.getByRole('button', { name: 'Delete this team' }).click();
  await expect(sheet(page)).toContainText('Delete Big Oak?'); await expect(sheet(page)).toContainText('18 hole scores go with them');
  await sheet(page).getByRole('button', { name: 'Not now' }).click(); expect(await team(ev, 'Big Oak')).toBeTruthy();
  await page.getByRole('button', { name: 'Delete this team' }).click();
  await sheet(page).getByRole('button', { name: 'Delete Big Oak' }).click();
  await expect(page.getByRole('heading', { name: '1 team', exact: true })).toBeVisible();
  expect(await team(ev, 'Big Oak')).toBeFalsy();
});

test('E9 add one team, find a team by a player, and send a names link', async ({ page }) => {
  const ev = await seed({ size: 2, teams: ['A', 'B', 'C', 'D', 'E', 'F'].map((x) => ({ team_name: `Team ${x}`, players: [`${x}1`, `${x}2`] })) });
  await go(page, ev, '?tab=teams');
  await page.getByRole('button', { name: 'Add teams' }).click();
  await page.getByLabel('Team name', { exact: true }).fill('Late');
  await page.getByRole('button', { name: 'Add this team' }).click();
  await expect(page.getByText('Late added')).toBeVisible();
  await sheet(page).getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('heading', { name: '7 teams' })).toBeVisible();
  await expect(row(page, 'Late')).toContainText('No names');
  await page.getByPlaceholder('Find a team or a player').fill('d2');
  await expect(page.locator('.ev-row')).toHaveCount(1); await expect(row(page, 'Team D')).toBeVisible();
  await page.getByRole('button', { name: 'Roster link', exact: true }).click();
  await expect.poll(async () => !!(await team(ev, 'Late')).roster_token).toBe(true);
});

// ── Share ──
test('E10 share: all scoring links, the board, the TV, the website code and the signs', async ({ page }) => {
  const ev = await seed({ teams: TWO });
  await go(page, ev, '?tab=share');
  await row(page, 'All scoring links').click();
  await expect.poll(() => clip(page)).toMatch(new RegExp(`^Oak: https?://.+/score/${ev.teams[0].access_token}\nElm: https?://.+/score/${ev.teams[1].access_token}$`));
  await row(page, 'Leaderboard link').click();
  await expect.poll(() => clip(page)).toMatch(new RegExp(`/e/${ev.slug}/leaderboard$`));
  await expect(row(page, 'TV board')).toHaveAttribute('href', new RegExp(`/e/${ev.slug}/tv$`));
  await row(page, 'On your own website').click();
  await expect(page.getByLabel('Embed code')).toHaveValue(/iframe/);
  await page.getByRole('link', { name: 'Print the signs' }).click();
  await expect(page.getByText('QR signs and cards')).toBeVisible();
  await page.goBack(); await expect(page.getByRole('heading', { name: 'Share and print' })).toBeVisible();
});

test('E11 one scorer for the group: players, the scorer link and groups', async ({ page }) => {
  const ev = await seed({ o: foursome, single: true, size: 1, games: ['stroke_play', 'skins'], teams: ['Ann', 'Ben', 'Cal', 'Dee'].map((x) => ({ team_name: x, players: [x] })) });
  await go(page, ev);
  await expect(tab(page, 'Players')).toBeVisible(); await expect(row(page, 'Players')).toContainText('4 players');
  await tab(page, 'Share').click();
  await row(page, 'Scorer link').click();
  await page.getByRole('button', { name: 'Copy the link' }).click();
  await expect.poll(() => clip(page)).toContain(`/match/${ev.scorer_token}`);
  await page.getByRole('button', { name: 'Make a new link' }).click(); await sheet(page).getByRole('button', { name: 'Make a new link' }).click();
  await expect.poll(async () => (await read(ev)).event.scorer_token).not.toBe(ev.scorer_token);
  await tab(page, 'Players').click();
  await page.getByLabel('Players per group').selectOption('2');
  await page.getByRole('button', { name: 'Split into groups' }).click();
  await expect(page.getByText('Groups ready.')).toBeVisible();
  expect((await must('GET', `/owner/api/events/${ev.id}/play-groups`)).groups).toHaveLength(2);
});

// ── Settings ──
test('E12 settings: each line shows what it is set to, and changing it is saved', async ({ page }) => {
  const ev = await seed({ teams: TWO });
  await go(page, ev, '?tab=settings');
  await expect(row(page, 'Course and pars')).toContainText('Par 71, 18 holes');
  await row(page, 'Name and date').click();
  await page.getByLabel('Event name').fill(`${ev.name} spring`); await page.getByLabel('Date', { exact: true }).fill('2027-05-15');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.ev-top')).toContainText('May 15, 2027');
  await row(page, 'Course and pars').click();
  await page.getByLabel('Hole 1 par').selectOption('5');
  await expect(row(page, 'Course and pars')).toContainText('Par 72');
  await page.getByTitle('Hole 1 tee').selectOption('red');
  await row(page, 'Start').click(); await page.getByLabel('Tee time').fill('09:00');
  await page.locator('.dayof-time').getByRole('button', { name: 'Save' }).click();
  await expect(row(page, 'Start')).toContainText('9:00');
  await row(page, 'Names').click(); await page.getByRole('button', { name: 'First name and last initial' }).click();
  await expect(row(page, 'Names')).toContainText('First name and last initial');
  await row(page, 'Games and scoring').click();
  await page.getByRole('checkbox', { name: '🏆 Skins', exact: true }).check();
  await page.getByRole('button', { name: 'Save Game Settings' }).click();
  await expect(row(page, 'Games and scoring')).toContainText('Skins');
  const { event, holes } = await read(ev);
  expect(event).toMatchObject({ name: `${ev.name} spring`, date: '2027-05-15', start_time: '09:00', name_display: 'short' });
  expect(JSON.parse(event.enabled_games_json)).toEqual(expect.arrayContaining(['stroke_play', 'skins']));
  expect([holes[0].par, holes[0].tee]).toEqual([5, 'red']);
  await row(page, 'Sponsors').click();
  await page.getByPlaceholder('https://example.com/logo.png').fill('https://example.com/zz.png'); await page.getByPlaceholder('Acme Hardware').fill('Oak Street Hardware');
  await page.getByRole('button', { name: '+ Add', exact: true }).click();
  await expect(row(page, 'Sponsors')).toContainText('Oak Street Hardware');
  await row(page, 'Rules players see').click(); await expect(page.getByText('Rules for this event')).toBeVisible();
  page.once('dialog', (d) => d.accept());
  await row(page, 'More days').click(); await page.getByRole('button', { name: '+ Add round 2' }).click();
  await expect(page.getByText('Round 2', { exact: true })).toBeVisible();
  trackEvent((await must('GET', `/owner/api/events/${ev.id}/rounds`)).rounds[1].id);
  await row(page, 'Who changed what').click(); await expect(page).toHaveURL(/\/audit$/);
});

test('E13 during play, a par or a game asks first, and says how many scores it moves', async ({ page }) => {
  const ev = await seed({ teams: TWO, status: 'live' }); await score(ev.teams[0], 1, 4);
  await go(page, ev, '?tab=settings');
  await expect(page.getByText('Play is on')).toBeVisible();
  await row(page, 'Course and pars').click();
  await page.getByLabel('Hole 1 par').selectOption('5');
  await expect(sheet(page)).toContainText('Make hole 1 a par 5?'); await expect(sheet(page)).toContainText('1 team has a score there');
  await sheet(page).getByRole('button', { name: 'Not now' }).click(); await sleep(300);
  expect((await read(ev)).holes[0].par).toBe(4);
  await page.getByLabel('Hole 1 par').selectOption('5'); await sheet(page).getByRole('button', { name: 'Make it par 5' }).click();
  await expect.poll(async () => (await read(ev)).holes[0].par).toBe(5);
  await row(page, 'Games and scoring').click();
  await page.getByRole('checkbox', { name: '🏆 Skins', exact: true }).check();
  await sleep(16000); // the page refreshes itself every 15 seconds during play
  await expect(page.getByRole('checkbox', { name: '🏆 Skins', exact: true }), 'a refresh does not undo it').toBeChecked();
  await page.getByRole('button', { name: 'Save Game Settings' }).click();
  await expect(sheet(page)).toContainText('1 hole score is in');
  await sheet(page).getByRole('button', { name: 'Save the change' }).click();
  await expect.poll(async () => JSON.parse((await read(ev)).event.enabled_games_json)).toContain('skins');
});

test('E14 delete an event: says what goes with it, only on yes', async ({ page }) => {
  const ev = await seed({ teams: TWO });
  await go(page, ev, '?tab=settings');
  await page.getByRole('button', { name: 'Delete this event' }).click();
  await expect(sheet(page)).toContainText('2 teams and 0 hole scores go with it');
  await sheet(page).getByRole('button', { name: 'Not now' }).click();
  expect((await call('GET', `/owner/api/events/${ev.id}`)).status).toBe(200);
  await page.getByRole('button', { name: 'Delete this event' }).click();
  await sheet(page).getByRole('button', { name: 'Delete it for good' }).click();
  await expect(page).toHaveURL(new RegExp(`/manage/org/${org.id}$`));
  expect((await call('GET', `/owner/api/events/${ev.id}`)).status).toBe(404);
});

test('E15 a group plan without sponsors or signs for holes says so, and offers no owner words', async ({ page }) => {
  const ev = await seed({ o: foursome, teams: TWO });
  await go(page, ev, '?tab=settings');
  await row(page, 'Sponsors').click();
  await expect(page.getByText('Sponsor logos come with the Outing plan')).toBeVisible();
  for (const t of ['Overview', 'Teams', 'Share', 'Settings']) {
    await tab(page, t).click();
    expect(await page.locator('.evp').innerText()).not.toMatch(/\badmin\b|\bowner\b|Jeff Martin/i);
  }
});

test('E16 each tab fits a phone and a computer: nothing sideways, everything a thumb hits is big enough', async ({ page }) => {
  const ev = await seed({ shotgun: true, teams: [{ team_name: 'A team with quite a long name for one line', players: ['Bartholomew Featherstonehaugh', 'Ben'] }, TWO[1]], status: 'live' });
  for (const width of [360, 412, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const q of ['', '?tab=teams', `?tab=teams&team=${ev.teams[0].id}`, '?tab=share', '?tab=settings', '?tab=settings&open=holes', '?tab=settings&open=games']) {
      await go(page, ev, q);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${width} ${q}`).toBeLessThanOrEqual(0);
      const small = await page.evaluate(() => [...document.querySelectorAll('.ev-tabs a, .ev-row, .evp .sc-btn, .ev-back, .ev-delete')].filter((b) => b.getClientRects().length)
        .map((b) => [b.innerText.slice(0, 30), Math.round(b.getBoundingClientRect().height)]).filter(([, h]) => h < 48));
      expect(small, `${width} ${q}`).toEqual([]);
    }
  }
});

async function shot(page, name, full = false) {
  await sleep(500);
  const b = (await page.screenshot({ type: 'jpeg', quality: 50, scale: 'css', fullPage: full })).toString('base64');
  for (let i = 0; i < b.length; i += 6000) console.log(`SHOT ${name} ${i / 6000} ${b.slice(i, i + 6000)}`);
}
test('LOOK', async ({ page }) => {
  test.setTimeout(150000);
  const names = ['Magnolia', 'Cypress', 'Redbud', 'Hickory', 'Elm', 'Spruce', 'Walnut', 'Juniper'];
  const ev = await seed({ shotgun: true, size: 4, games: ['stroke_play', 'skins'], teams: names.map((x, i) => ({ team_name: x, players: i === 2 ? [] : ['Mike', 'Dave', 'Tom', 'Joe'], ...(i < 5 ? { starting_hole: i + 1 } : {}) })) });
  const all = async (k, wide) => { for (const [q, m] of [['', 'over'], ['?tab=teams', 'teams'], ['?tab=share', 'share'], ['?tab=settings', 'set']]) { await go(page, ev, q); await sleep(900); await shot(page, `${k}-${m}`, wide); } };
  await all('a'); await page.getByRole('button', { name: 'x' }).count();
  await go(page, ev, '?tab=settings&open=games'); await shot(page, 'a-games', true);
  await setStatus(ev.id, 'live'); for (const [i, t] of ev.teams.slice(0, 6).entries()) for (let h = 1; h <= 3 + i; h++) await score(t, h, 3 + ((h + i) % 3));
  await go(page, ev); await sleep(1500); await shot(page, 'b-live', true);
  await go(page, ev, `?tab=teams&team=${ev.teams[0].id}`); await page.locator('.sc-card th[data-hole="2"] button').click(); await shot(page, 'b-team', true);
  await page.setViewportSize({ width: 1280, height: 860 }); await all('w', false);
  await setStatus(ev.id, 'completed'); await page.setViewportSize({ width: 412, height: 839 }); await go(page, ev); await sleep(6500); await page.reload(); await sleep(1500); await shot(page, 'c-done', true);
});
