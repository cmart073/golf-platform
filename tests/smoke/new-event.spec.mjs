// FL-103: a new event in three questions, used as an organizer uses it, at
// phone size. Results are what the server saved.
import { test as base, expect } from '@playwright/test';
import { RUN, HOLES, checkServer, seedOrg, must, siteHeader, trackEvent, cleanup, watchErrors } from './helpers.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let who; let n = 0;
const test = base.extend({
  page: async ({ page }, use) => {
    await siteHeader(page, 'x-dev-email', who);
    // Never ask the course databases on the internet from a test.
    await page.route(/\/manage\/api\/courses\/(scorecard|catalog|search)\?/, (r) => r.fulfill({ json: { found: false, configured: true, candidates: [], results: [] } }));
    const errs = watchErrors(page, [/Refused to load the image/i, /net::ERR_/i, /127\.0\.0\.1:9\/sign-in/]);
    await use(page);
    errs.check();
  },
});
test.beforeAll(async () => { await checkServer(); who = `zz-smoke-new-${test.info().workerIndex}-${RUN}@example.com`; });
test.afterAll(cleanup);

// Someone who runs one organization, with one saved course (par 71).
async function start(page, { plan, holes = 18 } = {}) {
  n += 1; const tag = `new${test.info().workerIndex}x${n}`;
  const org = await seedOrg(tag, { plan }); await must('POST', '/owner/api/members', { body: { org_id: org.id, email: who } });
  const course = `Willow ${tag} ${RUN}`;
  await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name: course, city: 'Springfield', state: 'IL', holes, pars: Object.fromEntries(HOLES.slice(0, holes).map((h) => [h.hole_number, h.hole_number === 2 ? 3 : 4])), force_new: true } });
  await page.goto(`/manage/wizard?org=${org.id}`); await expect(heading(page, 'What kind of day is it?')).toBeVisible({ timeout: 15000 });
  return { org, course };
}
const heading = (page, name) => page.getByRole('heading', { name });
const row = (page, name) => page.locator('.ev-row').filter({ has: page.locator('b', { hasText: new RegExp(`^${name}$`) }) });
const next = (page) => page.getByRole('button', { name: /^Next/ }).click();
const pick = (page, group, name) => page.getByRole('group', { name: group, exact: true }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
const make = (page) => page.getByRole('button', { name: 'Make the event' }).click();
const events = async (org) => { const l = await must('GET', `/owner/api/orgs/${org.id}/events`); l.forEach((e) => trackEvent(e.id)); return l; };
async function where(page, course, { name = 'Riverbend Scramble', time } = {}) {
  await next(page); await expect(heading(page, 'Where and when?')).toBeVisible();
  await page.getByLabel('Name of the event').fill(name);
  await page.getByLabel('Course', { exact: true }).fill(course.slice(0, 12)); await row(page, course).click(); await expect(page.getByText('Par 71, 18 holes')).toBeVisible();
  if (time) await page.getByLabel(/time$/).fill(time);
}
// What the server has for the event this page landed on.
async function landed(page) {
  await expect(page).toHaveURL(/\/manage\/event\/[^/?]+$/, { timeout: 15000 }); const id = /event\/([^/?]+)/.exec(page.url())[1]; trackEvent(id);
  await expect(page.locator('.evp h1')).toBeVisible({ timeout: 15000 });
  return must('GET', `/owner/api/events/${id}`);
}
const names = (d) => d.teams.map((t) => t.team_name).sort();

test('N1 a scramble in three answers: the rest is set, the list goes in, and nothing is open', async ({ page }) => {
  const { org, course } = await start(page);
  await expect(row(page, 'Scramble')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Teams of 4, shotgun start, each team scores on its own phone. No handicaps.')).toBeVisible();
  await where(page, course, { time: '09:00' }); await page.getByLabel('Date').fill('2027-05-15'); await next(page);
  await page.getByLabel('One team a line').fill('Magnolia: Mike, Dave, Tom, Joe\nCypress: Cal, Dee, Ray, Lou\nRedbud\nHickory, Ann, Ben');
  await expect(page.getByText('4 teams, 10 players')).toBeVisible(); await expect(page.getByText('Redbud has no names yet.')).toBeVisible();
  await make(page);
  const d = await landed(page); const e = d.event;
  expect([e.name, e.date, e.start_time, e.status, e.format_preset, e.start_type, e.team_size, e.holes, e.slug]).toEqual(['Riverbend Scramble', '2027-05-15', '09:00', 'draft', 'charity_scramble', 'shotgun', 4, 18, 'riverbend-scramble']);
  expect(d.teams.find((t) => t.team_name === 'Magnolia').players).toEqual(['Mike', 'Dave', 'Tom', 'Joe']); expect(names(d)).toEqual(['Cypress', 'Hickory', 'Magnolia', 'Redbud']);
  expect(new Set(d.teams.map((t) => t.starting_hole)).size, 'each its own hole').toBe(4); expect(d.holes.find((h) => h.hole_number === 2).par).toBe(3);
  await expect(page.locator('.ev-top')).toContainText('Not open yet'); expect(await events(org)).toHaveLength(1);
});

test('N2 something missing is said where it is, and one fix is enough', async ({ page }) => {
  const { course } = await start(page); await next(page); await next(page);
  await expect(page.getByText('Give it a name people will know.')).toBeVisible(); await expect(page.getByText('Pick the course, so the pars are right.')).toBeVisible(); await expect(page.getByLabel('Name of the event')).toBeFocused();
  await page.getByLabel('Name of the event').fill('Fall Day'); await expect(page.getByText('Give it a name people will know.')).toHaveCount(0);
  await page.getByLabel('Course', { exact: true }).fill(course.slice(0, 12)); await row(page, course).click(); await expect(page.getByText('Pick the course')).toHaveCount(0);
  await next(page); await expect(heading(page, "Who's playing?")).toBeVisible();
  await page.getByLabel('One team a line').fill('Oak: Ann\n: Ben, Cal'); await make(page); await expect(page.getByRole('alert')).toContainText('Line 2 has players but no team name.');
  await page.getByLabel('One team a line').fill('Oak: Ann\nOak: Ben, Cal'); await expect(page.getByRole('alert')).toContainText('share a name');
  await page.getByLabel('One team a line').fill('Oak: Ann\nElm: Ben, Cal'); await make(page); expect(names(await landed(page))).toEqual(['Elm', 'Oak']);
});

test('N2b a skins game is played for skins: no main game is added, and one can be (FL-108)', async ({ page }) => {
  const { course } = await start(page, { plan: 'crew' });
  await row(page, 'Skins game').click(); await page.getByRole('button', { name: 'Change any of it' }).click();
  const main = page.getByRole('group', { name: 'Main game', exact: true });
  await expect(main.getByRole('button', { name: /^Only side games/ })).toHaveAttribute('aria-pressed', 'true');
  await pick(page, 'Main game', 'Stroke play'); await expect(page.getByText('Games: Stroke play and Skins.')).toBeVisible();
  await pick(page, 'Main game', 'Only side games'); await expect(page.getByText('Games: Skins.')).toBeVisible();
  await where(page, course, { name: 'Skins Sunday' }); await next(page); await pick(page, "Who's playing", 'Later'); await make(page);
  expect(JSON.parse((await landed(page)).event.enabled_games_json)).toEqual(['skins']);
});

test('N3 the teams can come later', async ({ page }) => {
  const { course } = await start(page); await where(page, course); await next(page);
  await pick(page, "Who's playing", 'Later'); await expect(page.getByText('No teams yet')).toBeVisible(); await make(page);
  const d = await landed(page); expect(d.teams).toHaveLength(0); expect(d.event.start_time).toBeNull();
});

test('N4 "Change any of it": team size, start, handicaps and a side game', async ({ page }) => {
  const { course } = await start(page); await row(page, 'Best ball').click(); await expect(page.getByText(/^Teams of 2, the best score on each hole counts/)).toBeVisible();
  await page.getByRole('button', { name: 'Change any of it' }).click(); await pick(page, 'Players on a team', '4'); await pick(page, 'Scores that count on each hole', 'The best 2'); await pick(page, 'How it starts', 'Shotgun');
  await pick(page, 'Side games', 'Wolf'); await expect(page.getByRole('button', { name: 'One phone for all ✓' })).toBeVisible(); await expect(page.getByRole('button', { name: 'Each team' })).toBeDisabled();
  await pick(page, 'Side games', 'Wolf'); await pick(page, 'Who keeps score', 'Each team'); await pick(page, 'Side games', 'Skins'); await pick(page, 'Handicaps', 'Yes');
  await expect(page.getByText('Teams of 4, the best 2 scores on each hole count, shotgun start, each team scores on its own phone. Games: Stroke play and Skins. With handicaps.')).toBeVisible();
  await where(page, course); await next(page); await page.getByLabel('One team a line').fill('Oak: Ann, Ben, Cy, Di, 6\nElm: Ed, Flo, Gus, Hal, 9'); await make(page);
  const d = await landed(page); const e = d.event; expect([e.team_size, e.balls_counted, e.start_type, e.use_handicaps, JSON.parse(e.enabled_games_json).sort()]).toEqual([4, 2, 'shotgun', 1, ['skins', 'stroke_play']]);
  expect(d.teams.map((t) => t.handicap_strokes).sort()).toEqual([6, 9]);
});

test('N5 everyone for themselves: tee times need the first one, players typed in with handicaps', async ({ page }) => {
  const { course } = await start(page); await row(page, 'Everyone for themselves').click(); await where(page, course, { name: 'Club Day' }); await next(page);
  await expect(page.getByText('Tee times need the first one, like 8:00 AM.')).toBeVisible(); await page.getByLabel('First tee time').fill('08:00'); await page.getByLabel('Then one group every').selectOption('8'); await next(page);
  await pick(page, "Who's playing", 'Type them in'); await page.getByLabel('Player 1').fill('Ana'); await page.getByLabel('Handicap').fill('12'); await page.getByRole('button', { name: 'Add another player' }).click();
  await page.getByLabel('Player 2').fill('Ben'); await page.getByRole('button', { name: 'Add another player' }).click(); await expect(page.getByText('2 players', { exact: true })).toBeVisible(); await make(page);
  const d = await landed(page); expect(d.event.team_size).toBe(1); expect(d.teams.map((t) => [t.team_name, t.handicap_strokes, t.tee_time]).sort()).toEqual([['Ana', 12, '08:00'], ['Ben', 0, '08:08']]);
});

test('N6 a golf group gets its own kinds of day, and hears what its plan does not have', async ({ page }) => {
  const { course } = await start(page, { plan: 'crew' });
  await expect(row(page, 'Match with friends')).toHaveAttribute('aria-pressed', 'true'); await row(page, 'More formats').click();
  await row(page, 'Scramble').click(); await expect(page.getByRole('alert')).toContainText(/outing/i); await expect(row(page, 'Match with friends')).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Change any of it' }).click(); await expect(page.getByRole('button', { name: 'Shotgun' })).toBeDisabled(); await expect(page.getByRole('group', { name: 'Players on a team' }).getByRole('button', { name: '4' })).toBeDisabled();
  await where(page, course, { name: 'Saturday Game' }); await next(page);
  await pick(page, "Who's playing", 'Paste a list'); await page.getByLabel('One player a line').fill(Array.from({ length: 17 }, (_, i) => `P${i + 1}`).join('\n')); await make(page); await expect(page.getByRole('alert').filter({ hasText: '17 players' })).toContainText('up to 16');
  await page.getByLabel('One player a line').fill('Mike\nDave\nTom\nJoe'); await make(page); const d = await landed(page); expect(d.event.scoring_mode).toBe('single'); expect(names(d)).toEqual(['Dave', 'Joe', 'Mike', 'Tom']);
});

test("N7 the phone's Back goes one question back, a reload keeps the answers, and a made event isn't made again", async ({ page }) => {
  const { org, course } = await start(page); await where(page, course, { time: '10:30' }); await next(page); await page.getByLabel('One team a line').fill('Oak: Ann');
  await page.goBack(); await expect(heading(page, 'Where and when?')).toBeVisible(); await expect(page.getByLabel('Name of the event')).toHaveValue('Riverbend Scramble');
  await page.reload(); await expect(page.getByLabel('Start time')).toHaveValue('10:30'); await expect(page.getByText('Par 71, 18 holes')).toBeVisible(); await next(page); await page.reload(); await expect(page.getByLabel('One team a line')).toHaveValue('Oak: Ann');
  await page.getByRole('link', { name: 'Back one question' }).click(); await expect(heading(page, 'Where and when?')).toBeVisible(); await next(page); await make(page); await landed(page);
  await page.goBack(); await expect(heading(page, 'What kind of day is it?')).toBeVisible(); await next(page); await expect(page.getByLabel('Name of the event')).toHaveValue(''); expect(await events(org)).toHaveLength(1);
});

test('N8 the answer gets lost, or there is no signal: one event, with its teams once', async ({ page }) => {
  const { org, course } = await start(page); await where(page, course); await next(page); await page.getByLabel('One team a line').fill('Oak: Ann\nElm: Ben');
  // No signal at all.
  await page.route('**/manage/api/**', (r) => r.abort()); await make(page); await expect(page.getByRole('alert')).toContainText('No signal'); expect(await events(org)).toHaveLength(0);
  // It gets there, the answer doesn't, and neither does the look.
  await page.unroute('**/manage/api/**'); let dead = false;
  const eat = async (r) => { if (dead) return r.abort(); if (r.request().method() === 'POST') { dead = true; await r.fetch({ headers: { ...r.request().headers(), 'x-dev-email': who } }); return r.abort(); } return r.fallback(); };
  await page.route('**/manage/api/**', eat); await make(page); await expect(page.getByRole('alert')).toContainText("We can't tell if that went in"); expect(await events(org)).toHaveLength(1);
  // Again: it finds the event. The teams' answer gets lost the same way.
  dead = false; await make(page); await expect(page.getByRole('alert')).toContainText("Riverbend Scramble is made, but the teams aren't in yet.");
  await page.unroute('**/manage/api/**', eat); await page.getByRole('button', { name: 'Add the teams again' }).click();
  const d = await landed(page); expect(names(d)).toEqual(['Elm', 'Oak']); expect(await events(org)).toHaveLength(1);
});

test('N9 a double tap answers one question, and makes one event', async ({ page }) => {
  const { org, course } = await start(page);
  const twice = async (name) => { const b = await page.getByRole('button', { name }).boundingBox(); const at = [b.x + b.width / 2, b.y + b.height / 2]; await page.touchscreen.tap(...at); await sleep(180); await page.touchscreen.tap(...at); };
  await twice(/^Next/); await sleep(600); await expect(heading(page, 'Where and when?')).toBeVisible(); await expect(page.getByText('Give it a name people will know.')).toHaveCount(0);
  await page.goBack(); await where(page, course); await twice(/^Next/); await sleep(600); await expect(heading(page, "Who's playing?")).toBeVisible(); expect(await events(org)).toHaveLength(0);
  await page.getByLabel('One team a line').fill('Oak: Ann'); await twice('Make the event'); await landed(page); await sleep(500); expect(await events(org)).toHaveLength(1);
});

test("N10 a course we don't have: added by hand, with its pars, nine holes", async ({ page }) => {
  await start(page); await next(page); await page.getByLabel('Name of the event').fill('Nine and Dine'); const name = `Elm Hollow ${RUN}${n}`;
  await pick(page, 'Holes', '9 holes'); await page.getByLabel('Course', { exact: true }).fill(name); await row(page, `Look for "${name}" everywhere`).click(); await expect(page.getByText('No course by that name.')).toBeVisible();
  await row(page, `Add "${name}" myself`).click(); await expect(page.getByText("We don't have the pars for this course")).toBeVisible(); await next(page); await expect(page.getByRole('alert').first()).toContainText('Every hole is par 4');
  await expect(page.getByRole('button', { name: 'It really is all par 4s' })).toBeVisible(); await page.getByLabel('Hole 3 par').selectOption('3'); await page.getByLabel('Hole 5 par').selectOption('5'); await page.getByRole('button', { name: 'Add the hole handicaps' }).click(); for (let h = 1; h <= 9; h++) await page.getByLabel(`Hole ${h} handicap`).fill(String(10 - h)); await expect(page.getByText('Par 36, 9 holes')).toBeVisible(); await next(page); await pick(page, "Who's playing", 'Later'); await make(page);
  const d = await landed(page); expect(d.holes.map((h) => h.par)).toEqual([4, 4, 3, 4, 5, 4, 4, 4, 4]); expect(d.holes.map((h) => h.hcp_index)).toEqual([9, 8, 7, 6, 5, 4, 3, 2, 1]);
});

test("N11 last year's name again: made, with an address of its own", async ({ page }) => {
  const { org, course } = await start(page); await where(page, course); await next(page); await pick(page, "Who's playing", 'Later'); await make(page); await landed(page);
  await page.goto(`/manage/wizard?org=${org.id}`); await expect(heading(page, 'What kind of day is it?')).toBeVisible(); await where(page, course); await next(page); await pick(page, "Who's playing", 'Later'); await make(page);
  expect((await landed(page)).event.slug).toBe('riverbend-scramble-2'); expect(await events(org)).toHaveLength(2);
});

test('N12 a nine-hole course sets nine holes, another course is one tap, and every format has its rules', async ({ page }) => {
  const { course } = await start(page, { holes: 9 }); await page.getByRole('button', { name: /How it's played/ }).click(); await expect(page.locator('.guide-body')).toBeVisible(); await next(page);
  await page.getByLabel('Course', { exact: true }).fill(course.slice(0, 12)); await row(page, course).click(); await expect(page.getByText('Par 35, 9 holes')).toBeVisible(); await expect(page.getByRole('button', { name: '18 holes' })).toBeDisabled();
  await page.getByRole('button', { name: 'See the pars' }).click(); await expect(page.getByLabel('Hole 2 par')).toHaveValue('3'); await page.getByRole('button', { name: /Change it$/ }).click(); await expect(page.getByLabel('Course', { exact: true })).toHaveValue('');
});

test('N13 a small phone: nothing sticks out, and every button is big enough for a thumb', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 }); const { course } = await start(page);
  const fits = async (what) => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth), what).toBeLessThanOrEqual(320);
    const small = await page.locator('.ne button:visible, .ne .ev-row:visible, .ne input:visible:not([type=checkbox]):not([type=file]), .ne select:visible').evaluateAll((l) => l.map((e) => [e.textContent.slice(0, 30) || e.getAttribute('aria-label') || e.name, Math.round(e.getBoundingClientRect().height)]).filter(([, h]) => h < 40)); expect(small, what).toEqual([]);
  };
  await fits('1'); await page.getByRole('button', { name: 'Change any of it' }).click(); await fits('1, changing'); await page.getByRole('button', { name: 'Done changing' }).click(); await where(page, course); await fits('2'); await page.getByRole('button', { name: 'See the pars' }).click(); await fits('2, pars'); await next(page); await expect(heading(page, "Who's playing?")).toBeVisible(); await fits('3'); await pick(page, "Who's playing", 'Type them in'); await fits('3, typed');
});

test('N14 Next tapped again and again on slow signal never makes the event, and an empty list is asked about', async ({ page }) => {
  const { org, course } = await start(page); await where(page, course); await page.getByRole('button', { name: 'See the pars' }).click(); await page.getByLabel('Hole 1 par').selectOption('5'); // so Next has something to save
  await page.route('**/manage/api/courses/**', async (r) => { if (r.request().method() === 'PATCH') await sleep(1200); return r.fallback(); });
  const b = await page.getByRole('button', { name: /^Next/ }).boundingBox(); for (let i = 0; i < 7; i++) { await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); await sleep(850); }
  await expect(heading(page, "Who's playing?")).toBeVisible(); expect(await events(org)).toHaveLength(0);
  await make(page); await expect(page.getByRole('alert')).toContainText('Add the teams, or pick Later.'); expect(await events(org)).toHaveLength(0);
  // With a list from before it is one tap away: still not by tapping Next.
  await page.getByLabel('One team a line').fill('Oak: Ann'); await page.goBack(); await expect(heading(page, 'Where and when?')).toBeVisible(); const see = page.getByRole('button', { name: 'See the pars' }); if (await see.isVisible()) await see.click(); await page.getByLabel('Hole 1 par').selectOption('4');
  for (let i = 0; i < 7; i++) { await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); await sleep(850); } await expect(heading(page, "Who's playing?")).toBeVisible(); expect(await events(org)).toHaveLength(0);
  // Tapping Make again and again after typing does make it, once.
  await page.getByLabel('One team a line').fill('Oak: Ann\nElm: Ben'); for (let i = 0; i < 3; i++) { await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); await sleep(700); }
  await expect(page).toHaveURL(/\/manage\/event\//, { timeout: 15000 }); await sleep(800); const all = await events(org); expect(all).toHaveLength(1); expect((await must('GET', `/owner/api/events/${all[0].id}`)).teams).toHaveLength(2); // a tap too many only opens a tab there
});

test('N15 back at the first question a reload keeps everything', async ({ page }) => {
  const { course } = await start(page); await expect(page).toHaveURL(/step=1/); await where(page, course); await page.goBack(); await expect(heading(page, 'What kind of day is it?')).toBeVisible(); await page.reload(); await next(page);
  await expect(page.getByLabel('Name of the event')).toHaveValue('Riverbend Scramble'); await expect(row(page, course)).toBeVisible();
  await page.goto(page.url().replace(/&?step=\d/, '')); await next(page); await expect(page.getByLabel('Name of the event'), 'a fresh start is empty').toHaveValue('');
});

test('N16 the course picked with no signal: said so, and it comes by itself once it is back', async ({ page }) => {
  const { course } = await start(page); await next(page); await page.getByLabel('Name of the event').fill('Outing'); await page.getByLabel('Course', { exact: true }).fill(course.slice(0, 12)); await expect(row(page, course)).toBeVisible();
  await page.context().setOffline(true); await row(page, course).click(); await expect(page.getByText("The scorecard didn't come through")).toBeVisible(); await expect(page.getByText('No signal. Try again in a moment.')).toBeVisible();
  await page.context().setOffline(false); await expect(page.getByText('Par 71, 18 holes')).toBeVisible();
});

test('N17 teams that are only numbers all go in; a team list for single players is asked about', async ({ page }) => {
  const { course } = await start(page); await where(page, course); await next(page); await page.getByLabel('One team a line').fill('Team 1: Ann, Ben\nTeam 2: Cal, Dee'); await expect(page.getByText('2 teams, 4 players')).toBeVisible();
  await page.goBack(); await page.goBack(); await row(page, 'Everyone for themselves').click(); await next(page); await page.getByLabel(/time$/).fill('08:00'); await next(page); await make(page);
  await expect(page.getByRole('alert')).toContainText('Line 1 has more than one name'); await page.goBack(); await page.goBack(); await row(page, 'Scramble').click(); await next(page); await next(page); await make(page);
  const d = await landed(page); expect(names(d)).toEqual(['Team 1', 'Team 2']); expect(d.teams.find((t) => t.team_name === 'Team 1').players).toEqual(['Ann', 'Ben']);
});

test('N18 the first press gets there after the page looked: pressing again makes no second event; changed answers are told', async ({ page }) => {
  // The page hears that it failed; late() lets it arrive.
  const slow = async () => { let go; let used = false; await page.route('**/manage/api/orgs/*/events', async (r) => { const q = r.request(); if (used || q.method() !== 'POST') return r.fallback(); used = true; go = async () => { const x = await fetch(q.url(), { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-dev-email': who }, body: q.postData() }); expect(x.ok).toBe(true); }; return r.abort('connectionreset'); }); return () => go(); };
  const said = page.getByRole('alert'); let { org, course } = await start(page); await where(page, course); await next(page); await page.getByLabel('One team a line').fill('Oak: Ann\nElm: Ben');
  let late = await slow(); await make(page); await expect(said).toContainText("It won't be made twice"); await late(); await make(page);
  let d = await landed(page); expect(names(d)).toEqual(['Elm', 'Oak']); expect(await events(org)).toHaveLength(1);
  ({ org, course } = await start(page)); await where(page, course, { name: 'Spring Day' }); await next(page); await page.getByLabel('One team a line').fill('Oak: Ann'); late = await slow(); await make(page); await expect(said).toContainText("We can't tell"); await late();
  await page.goBack(); await page.getByLabel('Name of the event').fill('Autumn Day'); await next(page); await make(page); await expect(said).toContainText('Spring Day is made'); await expect(said).toContainText('Your first press got through after all');
  await page.getByRole('button', { name: 'Add the teams again' }).click(); d = await landed(page); expect(d.event.name).toBe('Spring Day'); expect(names(d)).toEqual(['Oak']); expect(await events(org)).toHaveLength(1);
});

test('N19 a nine-hole course picked by mistake, then an 18-hole one: 18 holes again; nine picked on purpose stays', async ({ page }) => {
  const { org, course } = await start(page); const short = `Alder ${RUN}${n}`; await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name: short, holes: 9, pars: Object.fromEntries(HOLES.slice(0, 9).map((h) => [h.hole_number, 4])), force_new: true } });
  await page.reload(); await next(page); await page.getByLabel('Name of the event').fill('Outing'); const box = page.getByLabel('Course', { exact: true }); const nine = page.getByRole('button', { name: /^9 holes/ }); const all = page.getByRole('button', { name: /^18 holes/ });
  const to = async (name) => { await box.fill(name.slice(0, 12)); await row(page, name).click(); }; const change = () => page.getByRole('button', { name: /Change it$/ }).click();
  await to(short); await expect(nine).toHaveAttribute('aria-pressed', 'true'); await expect(all).toBeDisabled(); await change(); await to(course); await expect(page.getByText('Par 71, 18 holes')).toBeVisible(); await expect(all).toHaveAttribute('aria-pressed', 'true');
  await nine.click(); await change(); await to(course); await expect(nine).toHaveAttribute('aria-pressed', 'true'); await expect(page.getByText('9 holes').first()).toBeVisible();
  await all.click(); await next(page); await pick(page, "Who's playing", 'Later'); await make(page); expect((await landed(page)).event.holes).toBe(18);
});
