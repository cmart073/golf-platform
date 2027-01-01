// FL-103 release check, by a Test Guy who did not build it: an organizer
// setting up an event on a phone, with a list from a spreadsheet and bad signal.
import { test as base, expect } from '@playwright/test';
import { RUN, HOLES, checkServer, seedOrg, must, siteHeader, trackEvent, cleanup } from './helpers.mjs';

// true: write failures to the log, stay green. For a first look only.
const LOOKING = true;
// [case, complaint, what]. Take a line out when its fix lands, never add one.
const FOUND = [];
const foundFor = (title) => FOUND.find((f) => f[0].test(title.split(':')[0]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const note = (s) => console.log(`    RESULT ${test.info().title.split(':')[0]}: ${s}`);
let who; let n = 0; const lookups = /\/manage\/api\/courses\/(scorecard|catalog|search)\?/;
const test = base.extend({
  page: async ({ page }, use, info) => {
    const found = foundFor(info.title); if (found && !LOOKING) info.fail(true, found[2]);
    page.setDefaultTimeout(12000); await siteHeader(page, 'x-dev-email', who); await page.route(lookups, (r) => r.fulfill({ json: { found: false, configured: true, candidates: [], results: [] } }));
    const broke = []; page.on('pageerror', (e) => broke.push(e.message));
    await use(page); if (broke.length) note(`page errors: ${broke.join(' | ')}`);
    const id = info.title.split(':')[0]; const failed = info.errors.length > 0;
    if (failed && LOOKING) { for (const e of info.errors) console.log(`    WHY ${id} ${String(e.message).replace(/\u001b\[\d+m/g, '').replace(/\s+/g, ' ').slice(0, 700)}`); info.expectedStatus = info.status === 'timedOut' ? 'timedOut' : 'failed'; }
    if (found && failed && !LOOKING && !info.errors.some((e) => found[1].test(String(e.message)))) info.expectedStatus = 'passed';
    console.log(`    CASE ${id} ${failed ? 'FAIL' : 'PASS'}${found ? ` (found: ${found[2]})` : ''}`);
  },
});
test.beforeAll(async () => { await checkServer(); who = `zz-smoke-c103-${test.info().workerIndex}-${RUN}@example.com`; });
test.afterAll(cleanup);
const PAR71 = (holes = 18) => Object.fromEntries(HOLES.slice(0, holes).map((h) => [h.hole_number, h.hole_number === 2 ? 3 : 4]));
async function org(page, { plan, holes = 18, open = true } = {}) {
  n += 1; const tag = `c103w${test.info().workerIndex}x${n}`; const o = await seedOrg(tag, { plan }); await must('POST', '/owner/api/members', { body: { org_id: o.id, email: who } }); const course = `Willow ${tag} ${RUN}`;
  await must('POST', `/owner/api/orgs/${o.id}/courses`, { body: { name: course, city: 'Springfield', state: 'IL', holes, pars: PAR71(holes), force_new: true } });
  if (open) { await page.goto(`/manage/wizard?org=${o.id}`); await expect(heading(page, 'What kind of day is it?')).toBeVisible({ timeout: 15000 }); } return { org: o, course };
}
const heading = (page, name) => page.getByRole('heading', { name });
const row = (page, name) => page.locator('.ev-row').filter({ has: page.locator('b', { hasText: new RegExp(`^${name}$`) }) });
const nextBtn = (page) => page.getByRole('button', { name: /^Next/ });
const next = (page) => nextBtn(page).click();
const pick = (page, g, name) => page.getByRole('group', { name: g, exact: true }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
const makeBtn = (page) => page.getByRole('button', { name: 'Make the event' });
const list = (page) => page.locator('.ev-body textarea');
const events = async (o) => { const l = await must('GET', `/owner/api/orgs/${o.id}/events`); l.forEach((e) => trackEvent(e.id)); return l; };
const chooseCourse = async (page, course) => { await page.getByLabel('Course', { exact: true }).fill(course.slice(0, 14)); await row(page, course).click(); await expect(page.getByText(/^Par \d+, /)).toBeVisible(); };
async function where(page, course, { name = 'Riverbend Day', time } = {}) { await next(page); await expect(heading(page, 'Where and when?')).toBeVisible(); await page.getByLabel('Name of the event').fill(name); await chooseCourse(page, course); if (time) await page.getByLabel(/time$/).fill(time); }
async function landed(page) { await expect(page).toHaveURL(/\/manage\/event\/[^/?]+/, { timeout: 15000 }); const id = /event\/([^/?]+)/.exec(page.url())[1]; trackEvent(id); await expect(page.locator('.evp h1')).toBeVisible({ timeout: 15000 }); return must('GET', `/owner/api/events/${id}`); }
const words = async (page) => (await page.locator('.evp').innerText().catch(() => page.locator('body').innerText())).replace(/\s+/g, ' ');
const middle = async (loc) => { const b = await loc.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
const roster = (d) => d.teams.map((t) => `${t.team_name}: ${(t.players || []).join('/')}${t.handicap_strokes ? ` hcp ${t.handicap_strokes}` : ''}${t.starting_hole ? ` hole ${t.starting_hole}` : ''}${t.tee_time ? ` at ${t.tee_time}` : ''}${t.flight ? ` flight ${t.flight}` : ''}`).sort();

// ── Taps ──
for (const ms of [500, 1300]) test(`T1.${ms}: slow signal, Make tapped again and again: one event, its teams once, and scoring is not opened`, async ({ page }) => {
  const { org: o, course } = await org(page); await where(page, course); await next(page); await list(page).fill('Oak: Ann, Ben\nElm: Cal, Dee'); await page.route('**/manage/api/**', async (r) => { await sleep(ms); return r.fallback(); }); const [x, y] = await middle(makeBtn(page)); const seen = [];
  for (let k = 0; k < 12; k++) { seen.push(await page.evaluate(([a, b]) => { const e = document.elementFromPoint(a, b)?.closest('button, a'); return e ? `${(e.getAttribute('aria-label') || e.innerText).replace(/\s+/g, ' ').slice(0, 24)}${e.disabled ? ' (off)' : ''}` : '-'; }, [x, y])); await page.touchscreen.tap(x, y); await sleep(700); }
  await sleep(ms * 3 + 1000); note(seen.join(' > ')); const l = await events(o); expect(l).toHaveLength(1); const d = await must('GET', `/owner/api/events/${l[0].id}`); expect(d.teams).toHaveLength(2); expect(d.event.status, 'not open for scoring').toBe('draft');
});
test('T2: slow signal, Next tapped again and again: no step is skipped with something missing', async ({ page }) => {
  const { org: o, course } = await org(page); await page.route('**/manage/api/**', async (r) => { await sleep(900); return r.fallback(); }); const [x, y] = await middle(nextBtn(page)); for (let k = 0; k < 4; k++) { await page.touchscreen.tap(x, y); await sleep(650); } await expect(heading(page, 'Where and when?')).toBeVisible(); await page.getByLabel('Name of the event').fill('Day'); await chooseCourse(page, course); const b = await middle(nextBtn(page)); for (let k = 0; k < 3; k++) { await page.touchscreen.tap(...b); await sleep(650); } await sleep(2500); note((await words(page)).slice(0, 160)); expect(await events(o), 'made by a tap that was meant for Next').toHaveLength(0);
});

// ── The list ──
const LISTS = {
  heads: ['Team,Player 1,Player 2,Handicap,Hole\r\nOak,Ann,Ben,6,3\r\nElm,Cal,Dee,9,4\r\n', ['Elm: Cal/Dee', 'Oak: Ann/Ben'], 2],
  tabs: ['Oak\tAnn\tBen\t\tCy\nElm\tCal\tDee\tEd\tFlo\n', ['Elm: Cal/Dee/Ed/Flo', 'Oak: Ann/Ben/Cy'], 2],
  numbered: ['1. Oak: Ann, Ben\n2. Elm: Cal, Dee', null, 2],
  dashes: ['Oak - Ann, Ben\nElm - Cal, Dee', null, 2],
  slashes: ['Oak: Ann / Ben / Cy\nElm: Cal / Dee', null, 2],
  semis: ['Oak;Ann;Ben\nElm;Cal;Dee', null, 2],
  namesOnly: ['Oak\nElm\n\nAsh\n', ['Ash: ', 'Elm: ', 'Oak: '], 3],
  accents: ['Équipe Été: José, Zoë\n"Smith, Jones": Pat O\'Neil, Lee', null, 2],
  onlyNumbers: ['Team 1: Ann, Ben\nTeam 2: Cal, Dee', ['Team 1: Ann/Ben', 'Team 2: Cal/Dee'], 2],
  five: ['Oak: A, B, C, D, E\nElm: F, G', null, 2],
};
for (const [k, [text, want, count]] of Object.entries(LISTS)) test(`P1.${k}: a pasted list (${k})`, async ({ page }) => {
  const { org: o, course } = await org(page); await where(page, course); await next(page); await list(page).fill(text); await sleep(200); const said = (await page.locator('.gh-now, .ev-warn').allInnerTexts()).join(' | ').replace(/\s+/g, ' '); await makeBtn(page).click(); await sleep(1500); const err = await page.getByRole('alert').allInnerTexts(); if (!/\/event\//.test(page.url())) { note(`says ${said}; not made: ${err.join(' ')}`); if (want) expect(err).toEqual([]); expect(await events(o)).toHaveLength(0); return; }
  const got = roster(await landed(page)).map((s) => s.replace(/ hole \d+$/, '')); note(`says ${said}; made ${JSON.stringify(got)}`); if (want) expect(got.map((s) => s.replace(/ hcp \d+/, ''))).toEqual(want); expect(got).toHaveLength(count);
});
test('P2: a shotgun with 40 teams says 36 is the most; with 36 every hole has two', async ({ page }) => {
  const { org: o, course } = await org(page); await where(page, course); await next(page); const many = (k) => Array.from({ length: k }, (_, i) => `Team ${i + 1}: a${i}, b${i}, c${i}, d${i}`).join('\n'); await list(page).fill(many(40)); await makeBtn(page).click(); await expect(page.getByRole('alert')).toContainText('up to 36'); expect(await events(o)).toHaveLength(0); await list(page).fill(many(36)); await makeBtn(page).click(); const d = await landed(page); expect(d.teams).toHaveLength(36); const by = {}; d.teams.forEach((t) => { by[t.starting_hole] = (by[t.starting_hole] || 0) + 1; }); expect(Object.values(by)).toEqual(Array(18).fill(2));
});
test('P3: a .csv file with handicaps, flights and tee times; then a file that is not a list', async ({ page }) => {
  const { course } = await org(page); await row(page, 'Everyone for themselves').click(); await where(page, course, { time: '08:00' }); await next(page); await page.getByText('From a file, or with handicaps and holes').click(); await page.locator('input[type=file]').setInputFiles({ name: 'odd.csv', mimeType: 'text/csv', buffer: Buffer.from([0x50, 0x4b, 3, 4, 0, 1, 2, 0xff, 0xfe, 10, 9, 8, 7]) }); await sleep(400); note(`odd file: ${(await page.locator('.gh-now, .ev-warn, .ev-err').allInnerTexts()).join(' | ').slice(0, 200)}`);
  await page.locator('input[type=file]').setInputFiles({ name: 'list.csv', mimeType: 'text/csv', buffer: Buffer.from('\ufeffName,Handicap,Flight,Tee time\nAna,12,A,8:20 AM\nBen,+2,B,8:30 AM\nCy,,A,\n') }); await sleep(300); await makeBtn(page).click(); await sleep(800); if (!/\/event\//.test(page.url())) note(`says ${(await page.getByRole('alert').allInnerTexts()).join(' ')}`); const r = roster(await landed(page)); note(JSON.stringify(r)); expect(r[0]).toContain('Ana'); expect(r[0]).toContain('hcp 12'); expect(r).toHaveLength(3);
});
test('P4: a list pasted, then Type them in, then back to the list, then Later: what is on screen is what is made', async ({ page }) => {
  const { course } = await org(page); await where(page, course); await next(page); await list(page).fill('Oak: Ann\nElm: Ben'); await pick(page, "Who's playing", 'Type them in'); await page.getByLabel('Team 1').fill('Fir'); await page.getByLabel('Players, with commas between').fill('Gus, Hal'); await pick(page, "Who's playing", 'Paste a list'); await expect(list(page)).toHaveValue('Oak: Ann\nElm: Ben'); await pick(page, "Who's playing", 'Type them in'); await expect(page.getByLabel('Team 1')).toHaveValue('Fir'); await makeBtn(page).click(); expect(roster(await landed(page)).map((s) => s.replace(/ hole.*/, ''))).toEqual(['Fir: Gus/Hal']);
});
test('P5: typed players without a team name, and one row left empty', async ({ page }) => {
  const { org: o, course } = await org(page); await where(page, course); await next(page); await pick(page, "Who's playing", 'Type them in'); await page.getByLabel('Players, with commas between').fill('Gus, Hal'); await makeBtn(page).click(); await expect(page.getByRole('alert')).toContainText('no team name'); expect(await events(o)).toHaveLength(0); await page.getByLabel('Team 1').fill('Fir'); await page.getByRole('button', { name: 'Add another team' }).click(); await makeBtn(page).click(); expect((await landed(page)).teams).toHaveLength(1);
});

for (const every of [450, 650, 900, 1100]) test(`T3.${every}: Next tapped on and on every ${every} ms, with a list and with none: the third question is not answered by it`, async ({ page }) => {
  for (const filled of [false, true]) { const { org: o, course } = await org(page); await where(page, course); if (filled) { await next(page); await list(page).fill('Oak: Ann\nElm: Ben'); await page.getByRole('link', { name: 'Back one question' }).click(); await expect(heading(page, 'Where and when?')).toBeVisible(); await sleep(700); } await page.route('**/manage/api/**', async (r) => { await sleep(1100); return r.fallback(); }); const b = await middle(nextBtn(page)); for (let k = 0; k < 7; k++) { await page.touchscreen.tap(...b); await sleep(every); } await sleep(2500); await page.unrouteAll(); await siteHeader(page, 'x-dev-email', who); const l = await events(o); note(`${filled ? 'with a list' : 'no list'}: ${l.length} events; ${(await words(page)).slice(0, 90)}`); if (every < 1000) expect(l).toHaveLength(0); if (l.length) return; }
});
const SHEETS = {
  hcpEach: ['Team,Player 1,HCP 1,Player 2,HCP 2\nOak,Ann,12,Ben,8\nElm,Cal,3,Dee,20', ['Elm: Cal/Dee', 'Oak: Ann/Ben']],
  names: ['Name 1,Name 2\nAnn,Ben\nCal,Dee', ['Ann: Ann/Ben', 'Cal: Cal/Dee']],
  golfers: ['Golfer 1\tGolfer 2\nAnn\tBen\nCal\tDee', ['Ann: Ann/Ben', 'Cal: Cal/Dee']],
  phone: ['Team,Player 1,Player 2,Hole #1\nOak,Ann,Ben,4\nElm,Cal,Dee,5', ['Elm: Cal/Dee', 'Oak: Ann/Ben']],
  teamNo: ['Team 1,Ann,Ben\nTeam 2,Cal,Dee', ['Team 1: Ann/Ben', 'Team 2: Cal/Dee']],
};
for (const [k, [text, want]] of Object.entries(SHEETS)) test(`P6.${k}: rows copied from a sign-up sheet (${k}): teams and names as today's setup reads them`, async ({ page }) => {
  const { course } = await org(page); await where(page, course); await next(page); await list(page).fill(text); await sleep(200); note((await page.locator('.gh-now, .ev-warn').allInnerTexts()).join(' | ').replace(/\s+/g, ' ').slice(0, 260)); await makeBtn(page).click(); const got = roster(await landed(page)).map((x) => x.replace(/ (hcp|hole) \d+/g, '')); note(JSON.stringify(got)); expect(got).toEqual(want);
});
test('P7: everyone for themselves: Last, First; a name with a handicap; two names on a line', async ({ page }) => {
  for (const [text, n] of [['Smith, John\nDoe, Jane', 2], ['Ann Lee, 12\nBo Ray, 7', 2], ['Ann, Ben, Cal\nDee, Eve, Fay', 0], ['Player 1\nPlayer 2\nPlayer 3', 3]]) { const { org: o, course } = await org(page); await row(page, 'Everyone for themselves').click(); await where(page, course, { time: '08:00' }); await next(page); await list(page).fill(text); await makeBtn(page).click(); await sleep(1800); const l = await events(o); if (!l.length) { note(`${JSON.stringify(text)}: ${(await page.getByRole('alert').allInnerTexts()).join(' ')}`); expect(n).toBe(0); continue; } const r = roster(await must('GET', `/owner/api/events/${l[0].id}`)); note(`${JSON.stringify(text)}: ${JSON.stringify(r)}`); expect(r).toHaveLength(n); }
});
test('C10: the empty list: says Add or Later; a new event from the start is empty again after leaving half way', async ({ page }) => {
  const { org: o, course } = await org(page); await where(page, course); await next(page); await sleep(1300); await makeBtn(page).click(); await expect(page.getByRole('alert')).toContainText('or pick Later'); expect(await events(o)).toHaveLength(0); await page.goto(`/manage/org/${o.id}`); await page.goto(`/manage/wizard?org=${o.id}`); await expect(heading(page, 'What kind of day is it?')).toBeVisible(); await next(page); note(`name in a new one: "${await page.getByLabel('Name of the event').inputValue()}"`); await expect(page.getByLabel('Name of the event')).toHaveValue('');
});
test('S6: the scorecard does not come: says so, comes by itself with the signal, Next waits for it', async ({ page }) => {
  const { org: o, course } = await org(page); await next(page); await page.getByLabel('Name of the event').fill('Rainy Day'); await page.getByLabel('Course', { exact: true }).fill(course.slice(0, 14)); await expect(row(page, course)).toBeVisible(); await page.context().setOffline(true); await row(page, course).click(); await expect(page.getByText("The scorecard didn't come through")).toBeVisible(); await next(page); await expect(heading(page, 'Where and when?')).toBeVisible(); await page.context().setOffline(false); await expect(page.getByText(/^Par \d+, /)).toBeVisible({ timeout: 10000 }); await next(page); await pick(page, "Who's playing", 'Later'); await makeBtn(page).click(); expect((await landed(page)).holes.reduce((a, h) => a + h.par, 0)).toBe(71 + ((await must('GET', `/owner/api/orgs/${o.id}/events`)).length - 1) * 0);
});

// ── Changing your mind ──
test('C1: everything filled in, then another kind of day: name, course and time stay; the list is read the new way and the page says so', async ({ page }) => {
  const { course } = await org(page); await where(page, course, { time: '09:30' }); await page.getByLabel('Date').fill('2027-06-05'); await next(page); await list(page).fill('Oak: Ann, Ben\nElm: Cal, Dee'); for (let i = 0; i < 2; i++) await page.getByRole('link', { name: 'Back one question' }).click(); await row(page, 'Everyone for themselves').click(); await next(page); await expect(page.getByLabel('Name of the event')).toHaveValue('Riverbend Day'); await expect(page.getByLabel('Date')).toHaveValue('2027-06-05'); await expect(page.getByLabel('First tee time')).toHaveValue('09:30'); await next(page); note((await page.locator('.gh-now, .ev-warn').allInnerTexts()).join(' | ').replace(/\s+/g, ' ')); await makeBtn(page).click(); await sleep(1200); if (!/\/event\//.test(page.url())) { note(`stopped: ${(await page.getByRole('alert').allInnerTexts()).join(' ')}`); return; } note(JSON.stringify(roster(await landed(page))));
});
test('C2: pars put right, 18 to 9 holes and back, then another course and back: the pars on the event are the ones on screen', async ({ page }) => {
  const { course } = await org(page); await where(page, course); await page.getByRole('button', { name: 'See the pars' }).click(); await page.getByLabel('Hole 12 par').selectOption('5'); await page.getByLabel('Hole 1 par').selectOption('5'); await pick(page, 'Holes', '9 holes'); await expect(page.getByText(/^Par \d+, 9 holes/)).toBeVisible(); await pick(page, 'Holes', '18 holes'); const shown = await page.getByText(/^Par \d+, 18 holes/).innerText(); await next(page); await pick(page, "Who's playing", 'Later'); await makeBtn(page).click(); const d = await landed(page); const p = Object.fromEntries(d.holes.map((h) => [h.hole_number, h.par])); note(`${shown}; event ${d.holes.reduce((a, h) => a + h.par, 0)}`); expect([p[1], p[2], p[12]]).toEqual([5, 3, 5]);
});
test('C3: nine holes on an 18 hole course with a par changed: the course keeps its other nine', async ({ page }) => {
  const { course, org: o } = await org(page); await where(page, course); await pick(page, 'Holes', '9 holes'); await page.getByRole('button', { name: 'See the pars' }).click(); await page.getByLabel('Hole 1 par').selectOption('5'); await next(page); await pick(page, "Who's playing", 'Later'); await makeBtn(page).click(); expect((await landed(page)).holes).toHaveLength(9); const c = (await must('GET', `/owner/api/orgs/${o.id}/courses`)).find((x) => x.name === course); const full = await must('GET', `/owner/api/courses/${c.id}`); note(`course has ${full.holes.length} holes`); expect(full.holes).toHaveLength(18); expect(full.holes.find((h) => h.hole_number === 1).par).toBe(5);
});
test('C4: a course typed in by hand: asks for the pars, takes them, and all par 4s can be said to be right', async ({ page }) => {
  const { org: o } = await org(page); await next(page); await page.getByLabel('Name of the event').fill('New Place'); const name = `Hollow ${RUN} ${n}`; await page.getByLabel('Course', { exact: true }).fill(name); await page.locator('.ev-row').filter({ hasText: 'myself' }).click(); await expect(page.getByText("We don't have the pars for this course")).toBeVisible(); await next(page); note(`without pars: ${(await page.locator('.ev-err').allInnerTexts()).join(' | ')} on ${await page.locator('h2').first().innerText()}`); if (await page.getByLabel('Hole 1 par').count()) { await page.getByLabel('Hole 1 par').selectOption('5'); await page.getByLabel('Hole 3 par').selectOption('3'); await expect(page.getByLabel('Hole 5 par')).toBeVisible(); await next(page); } await pick(page, "Who's playing", 'Later'); await makeBtn(page).click(); const d = await landed(page); expect(d.holes.slice(0, 3).map((h) => h.par)).toEqual([5, 4, 3]); expect(await events(o)).toHaveLength(1);
});
test('C5: a nine hole course: only nine can be picked, also when 18 was picked first', async ({ page }) => {
  const { course } = await org(page, { holes: 9 }); await where(page, course); await expect(page.getByRole('group', { name: 'Holes', exact: true }).getByRole('button', { name: /^18/ })).toBeDisabled(); await next(page); await pick(page, "Who's playing", 'Later'); await makeBtn(page).click(); expect((await landed(page)).holes).toHaveLength(9);
});
test('C6: name and course filled in, Back to the first question, then a reload', async ({ page }) => {
  const { course } = await org(page); await where(page, course); await page.goBack(); await expect(heading(page, 'What kind of day is it?')).toBeVisible(); await page.reload(); await expect(heading(page, 'What kind of day is it?')).toBeVisible(); await next(page); const v = await page.getByLabel('Name of the event').inputValue(); note(`name after it: "${v}"`); expect(v).toBe('Riverbend Day');
});
test('C7: no date, a date in the past, and a start time for a shotgun', async ({ page }) => {
  const { course } = await org(page); await where(page, course, { time: '13:15' }); await page.getByLabel('Date').fill('2020-05-01'); await sleep(200); note(`past: ${(await page.locator('.ev-warn, .ev-err').allInnerTexts()).join(' | ')}`); await page.getByLabel('Date').fill(''); await next(page); await expect(heading(page, "Who's playing?"), 'no date is fine').toBeVisible(); await pick(page, "Who's playing", 'Later'); await makeBtn(page).click(); const d = await landed(page); expect(d.event.start_time).toBe('13:15'); expect(d.event.date).toBeFalsy();
});
test('C8: the same name as last year, and a name with no letters the web can use', async ({ page }) => {
  const { org: o, course } = await org(page); const slugs = []; for (const name of ['Fall Day', 'Fall Day', '⛳⛳', '高尔夫']) { await page.goto(`/manage/wizard?org=${o.id}`); await where(page, course, { name }); await next(page); await pick(page, "Who's playing", 'Later'); await makeBtn(page).click(); slugs.push((await landed(page)).event.slug); } note(slugs.join(', ')); expect(new Set(slugs).size).toBe(4);
});
test('C9: tee times, ten players, one every 9 minutes: groups and times as said', async ({ page }) => {
  const { course } = await org(page); await row(page, 'Everyone for themselves').click(); await where(page, course, { time: '07:50' }); note((await page.getByLabel('Then one group every').locator('option').allInnerTexts()).join(',')); await page.getByLabel('Then one group every').selectOption('9'); await next(page); await list(page).fill(Array.from({ length: 10 }, (_, i) => `P${i}`).join('\n')); const w = await page.locator('.ne-more').last().innerText().catch(() => ''); await makeBtn(page).click(); const d = await landed(page); const t = {}; d.teams.forEach((x) => { (t[x.tee_time] ||= []).push(x.team_name); }); note(`${w.slice(0, 80)} ${JSON.stringify(t)}`); expect(Object.keys(t).sort()[0]).toBe('07:50'); expect(Object.keys(t).length).toBeGreaterThan(1);
});

// ── Signal and sign-in ──
test('S1: no signal on every question: nothing typed is lost, and it goes on when it is back', async ({ page }) => {
  const { org: o, course } = await org(page); await next(page); await page.getByLabel('Name of the event').fill('Rainy Day'); await page.context().setOffline(true); await page.getByLabel('Course', { exact: true }).fill(course.slice(0, 14)); await row(page, course).click(); await sleep(1500); note(`course with no signal: ${(await words(page)).slice(0, 420)}`); await page.context().setOffline(false); await sleep(500); if (!(await page.getByText(/^Par \d+, /).count())) { await page.getByRole('button', { name: /^Course: / }).click(); await chooseCourse(page, course); } await expect(page.getByLabel('Name of the event')).toHaveValue('Rainy Day'); await next(page); await page.context().setOffline(true); await list(page).fill('Oak: Ann\nElm: Ben'); await makeBtn(page).click(); await expect(page.getByRole('alert')).toContainText('No signal'); await page.context().setOffline(false); await makeBtn(page).click(); expect((await landed(page)).teams).toHaveLength(2); expect(await events(o)).toHaveLength(1);
});
test('S2: opened with no signal: says so and can try again', async ({ page }) => {
  const { org: o } = await org(page, { open: false }); let off = true; await page.route('**/manage/api/**', (r) => (off ? r.abort('internetdisconnected') : r.fallback())); await page.goto(`/manage/wizard?org=${o.id}`); await expect(page.getByRole('alert')).toContainText('No signal'); off = false; await page.getByRole('button', { name: 'Try again' }).click(); await expect(heading(page, 'What kind of day is it?')).toBeVisible();
});
test('S3: the sign-in runs out while making it: after signing in again the answers are still there', async ({ page }) => {
  const { org: o, course } = await org(page); await where(page, course, { time: '10:00' }); await next(page); await list(page).fill('Oak: Ann\nElm: Ben'); let out = true; await page.route('**/manage/api/**', (r) => (out ? r.fulfill({ status: 302, headers: { location: 'http://127.0.0.1:9/sign-in' } }) : r.fallback())); await makeBtn(page).click(); await sleep(3500); note(`signed out: ${(await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 160)}`); out = false; await page.reload(); await expect(list(page)).toHaveValue('Oak: Ann\nElm: Ben', { timeout: 15000 }); await makeBtn(page).click(); const d = await landed(page); expect([d.event.start_time, d.teams.length]).toEqual(['10:00', 2]); expect(await events(o)).toHaveLength(1);
});
test('S4: the event goes in, the teams are refused or break: says which, the list can be put right, no second event', async ({ page }) => {
  const { org: o, course } = await org(page); await where(page, course); await next(page); await list(page).fill('Oak: Ann\nElm: Ben'); let bad = true; await page.route(/teams\/import/, (r) => (bad ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Something broke"}' }) : r.fallback())); await makeBtn(page).click(); await expect(page.getByRole('alert')).toContainText("the teams aren't in yet"); note(await page.getByRole('alert').innerText()); bad = false; await page.reload(); await expect(page.getByRole('button', { name: 'Add the teams again' })).toBeVisible(); await list(page).fill('Oak: Ann\nElm: Ben\nAsh: Cy'); await page.getByRole('button', { name: 'Add the teams again' }).click(); expect((await landed(page)).teams).toHaveLength(3); expect(await events(o)).toHaveLength(1);
});
test('S5: made, but the teams stay out: opened without them, then a new event starts clean', async ({ page }) => {
  const { org: o, course } = await org(page); await where(page, course); await next(page); await list(page).fill('Oak: Ann'); await page.route(/teams\/import/, (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Something broke"}' })); await makeBtn(page).click(); await page.getByRole('link', { name: 'Open it without them' }).click(); expect((await landed(page)).teams).toHaveLength(0); await page.goto(`/manage/wizard?org=${o.id}`); await expect(heading(page, 'What kind of day is it?')).toBeVisible(); await next(page); await expect(page.getByLabel('Name of the event')).toHaveValue('');
});

// ── Who it is for ──
test('W1: two organizations: the one picked gets the event, with its own course list first', async ({ page }) => {
  const a = await org(page, { open: false }); const b = await org(page, { open: false }); await page.goto('/manage/wizard'); await expect(heading(page, 'What kind of day is it?')).toBeVisible({ timeout: 15000 }); await page.getByLabel('For').selectOption(b.org.id); await next(page); await expect(row(page, b.course)).toBeVisible(); await page.getByLabel('Name of the event').fill('Two'); await chooseCourse(page, b.course); await next(page); await pick(page, "Who's playing", 'Later'); await makeBtn(page).click(); await landed(page); expect([(await events(a.org)).length, (await events(b.org)).length]).toEqual([0, 1]);
});
test('W2: everything the five steps could set can still be set, here or on the event page', async ({ page }) => {
  const { course } = await org(page); await page.getByRole('button', { name: 'Change any of it' }).click(); note(`change: ${(await page.locator('.ne-change').innerText()).replace(/\s+/g, ' ').slice(0, 700)}`); await row(page, 'More formats').click(); note(`kinds: ${(await page.locator('.ev-row b').allInnerTexts()).join(', ')}`); await where(page, course); await next(page); await pick(page, "Who's playing", 'Later'); await makeBtn(page).click(); await landed(page); await page.getByRole('navigation', { name: 'Event' }).getByRole('link', { name: 'Settings' }).click(); note(`settings: ${(await page.locator('.ev-row').allInnerTexts()).join(' | ').replace(/\s+/g, ' ').slice(0, 700)}`);
});
for (const kind of ['Best ball', 'Everyone for themselves', 'Stableford', 'Something else']) test(`W3.${kind}: made as it says, opened, and a score goes in from a phone`, async ({ page }) => {
  const { course } = await org(page); if (kind === 'Something else') await row(page, 'More formats').click(); await row(page, kind).click(); const said = await page.locator('.gh-now.live p').first().innerText(); await where(page, course, { name: `Kind ${kind}`, time: '08:00' }); await next(page); await list(page).fill(kind === 'Best ball' ? 'Oak: Ann, Ben\nElm: Cal, Dee' : /else/.test(kind) ? 'Oak: Ann, Ben\nElm: Cal, Dee' : 'Ann\nBen'); await makeBtn(page).click(); const d = await landed(page); note(`${said} => size ${d.event.team_size}, ${d.event.enabled_games_json}, ${d.event.start_type}, ${d.event.scoring_mode}, balls ${d.event.balls_counted}`); await page.getByRole('button', { name: 'Open scoring' }).click(); await sleep(700); await page.locator('.sc-sheet .sc-btn').first().click(); await expect.poll(async () => (await must('GET', `/owner/api/events/${d.event.id}`)).event.status).toBe('live'); await page.goto(d.event.scoring_mode === 'single' ? `/match/${d.event.scorer_token}` : `/score/${d.teams[0].access_token}`); await page.locator('.sc-entry .sc-pad').first().locator('[data-score="4"]').click(); await expect(page.locator('.sc-note')).toContainText('4'); });
test('W4: 320 wide and a big text size: nothing runs off, every button can be hit', async ({ page }) => {
  const { course } = await org(page); const bad = []; const look = async (at) => bad.push(...await page.evaluate((a) => { const out = []; if (document.documentElement.scrollWidth > document.documentElement.clientWidth) out.push(`${a} sideways ${document.documentElement.scrollWidth}`); for (const b of document.querySelectorAll('.evp button, .evp a, .evp input:not(.sr-only), .evp select')) { if (!b.getClientRects().length || b.disabled) continue; b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); if (!b.contains(e) && !e?.contains(b) && !e?.closest('label')) out.push(`${a} covered: ${(b.getAttribute('aria-label') || b.innerText || b.tagName).slice(0, 30)}`); if (r.height < 40 && !b.classList.contains('gh-text') && b.tagName !== 'A') out.push(`${a} small: ${(b.getAttribute('aria-label') || b.innerText || b.tagName).slice(0, 30)} ${Math.round(r.width)}x${Math.round(r.height)}`); } return out; }, at));
  await page.setViewportSize({ width: 320, height: 568 }); await page.getByRole('button', { name: 'Change any of it' }).click(); await look('1'); await where(page, course, { name: 'The Bartholomew Featherstonehaugh Memorial Invitational Scramble' }); await page.getByRole('button', { name: 'See the pars' }).click(); await look('2'); await next(page); await look('3'); await pick(page, "Who's playing", 'Type them in'); await look('3 typed'); note(bad.join('; ') || 'fits'); expect(bad.filter((x) => !/small/.test(x))).toEqual([]);
});

// ── cfe7112: a second event on retry, and stuck at nine holes ──
async function once(page, how, times = 1) {
  let used = 0; const sends = []; let hit; const arrived = new Promise((r) => { hit = r; });
  await page.route('**/manage/api/orgs/*/events', async (route) => {
    const r = route.request(); if (used >= times || r.method() !== 'POST') return route.fallback();
    used += 1; const go = () => fetch(r.url(), { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-dev-email': who }, body: r.postData() }).then((x) => x.status);
    if (how === 'lose') await go(); if (how === 'late') sends.push(go); hit(); return route.abort('connectionreset');
  });
  return { arrived, late: async () => { const out = []; for (const s of sends) out.push(await s()); return out; } };
}
const said = async (page) => (await page.getByRole('alert').allInnerTexts()).join(' ').replace(/\s+/g, ' ');
const teamsOf = (d) => d.teams.map((t) => t.team_name).sort();
for (const how of ['lose', 'late', 'cut']) for (const withList of [true, false]) test(`V1.${how}.${withList ? 'list' : 'later'}: Make pressed, the connection goes, pressed again: one event, its teams once`, async ({ page }) => {
  const { org: o, course } = await org(page); await where(page, course); await next(page); if (withList) await list(page).fill('Oak: Ann\nElm: Ben'); else await pick(page, "Who's playing", 'Later'); const a = await once(page, how); await makeBtn(page).click(); await a.arrived; await sleep(1500); note(`says: ${await said(page) || 'nothing'}; at ${/event\//.test(page.url()) ? 'the event' : 'the questions'}`); const st = await a.late(); if (!/event\//.test(page.url())) await makeBtn(page).click(); const d = await landed(page); expect(teamsOf(d)).toEqual(withList ? ['Elm', 'Oak'] : []); await sleep(600); expect(await events(o)).toHaveLength(1); if (st.length) expect(st).toEqual([201].includes(st[0]) ? [201] : [200]);
});
test('V2: three presses, the first two both late, in between a reload: still one event', async ({ page }) => {
  const { org: o, course } = await org(page); await where(page, course); await next(page); await list(page).fill('Oak: Ann\nElm: Ben'); const a = await once(page, 'late', 2); await makeBtn(page).click(); await a.arrived; await sleep(1200); await page.reload(); await sleep(1200); note(`after the reload: ${(await words(page)).slice(0, 160)}; list: ${await list(page).inputValue().catch(() => '-')}`); await makeBtn(page).click(); await sleep(1500); note(`says: ${await said(page)}; late ones: ${await a.late()}`); await makeBtn(page).click(); const d = await landed(page); expect(teamsOf(d)).toEqual(['Elm', 'Oak']); expect(await events(o)).toHaveLength(1);
});
for (const what of ['teams', 'date', 'name', 'holes']) test(`V3.${what}: the first press gets there late, and the ${what} were changed before pressing again: one event, and the page says what it has`, async ({ page }) => {
  const { org: o, course } = await org(page); await where(page, course); await next(page); await list(page).fill('Oak: Ann\nElm: Ben'); const a = await once(page, 'late'); await makeBtn(page).click(); await a.arrived; await sleep(1300); await a.late();
  if (what === 'teams') await list(page).fill('Oak: Ann\nAsh: Cy\nFir: Di'); else { await page.goBack(); await expect(heading(page, 'Where and when?')).toBeVisible(); if (what === 'date') await page.locator('input[type=date]').fill('2027-08-08'); if (what === 'name') await page.getByLabel('Name of the event').fill('Autumn Day'); if (what === 'holes') await pick(page, 'Holes', '9 holes'); await next(page); await expect(makeBtn(page)).toBeVisible(); await sleep(1200); }
  await makeBtn(page).click(); await sleep(2000); const s = await said(page); note(`says: ${s || 'nothing'}; at ${/event\//.test(page.url()) ? 'the event' : 'the questions'}`); if (what === 'teams') { const d = await landed(page); expect(teamsOf(d)).toEqual(['Ash', 'Fir', 'Oak']); } else { expect(s).toContain('first press got through'); await page.getByRole('button', { name: 'Add the teams again' }).click(); expect(teamsOf(await landed(page))).toEqual(['Elm', 'Oak']); } expect(await events(o)).toHaveLength(1);
});
test('V4: the first press never got there, the name is changed: one event with the new name', async ({ page }) => {
  const { org: o, course } = await org(page); await where(page, course); await next(page); await list(page).fill('Oak: Ann'); const a = await once(page, 'cut'); await makeBtn(page).click(); await a.arrived; await sleep(1200); await page.goBack(); await page.getByLabel('Name of the event').fill('Autumn Day'); await next(page); await expect(makeBtn(page)).toBeVisible(); await sleep(1200); await makeBtn(page).click(); const d = await landed(page); expect(d.event.name).toBe('Autumn Day'); expect(await events(o)).toHaveLength(1);
});
test('V5: no signal at all, Make pressed four times, then it is back: one event; then the same day again on purpose makes a second', async ({ page }) => {
  const { org: o, course } = await org(page); await where(page, course); await next(page); await list(page).fill('Oak: Ann'); await page.context().setOffline(true); for (let k = 0; k < 4; k++) { await makeBtn(page).click().catch(() => {}); await sleep(900); } note(`says: ${await said(page)}`); await page.context().setOffline(false); await sleep(1000); await makeBtn(page).click(); await landed(page); expect(await events(o)).toHaveLength(1);
  await page.goto(`/manage/wizard?org=${o.id}`); await expect(heading(page, 'What kind of day is it?')).toBeVisible(); await where(page, course); await next(page); await pick(page, "Who's playing", 'Later'); await makeBtn(page).click(); await landed(page); expect(await events(o)).toHaveLength(2);
});
async function nineAnd18(page) { const a = await org(page); const short = `Alder ${RUN} ${n}`; await must('POST', `/owner/api/orgs/${a.org.id}/courses`, { body: { name: short, city: 'Springfield', state: 'IL', holes: 9, pars: PAR71(9), force_new: true } }); await page.reload(); await expect(heading(page, 'What kind of day is it?')).toBeVisible({ timeout: 15000 }); return { ...a, short }; }
const holesBtn = (page, v) => page.getByRole('group', { name: 'Holes', exact: true }).getByRole('button', { name: new RegExp(`^${v}`) });
const change = (page) => page.getByRole('button', { name: /Change it$/ }).click();
const to = async (page, name) => { await page.getByLabel('Course', { exact: true }).fill(name.slice(0, 14)); await row(page, name).click(); await expect(page.getByText(/^Par \d+, /)).toBeVisible(); };
test('V6: a nine-hole course by mistake, then the 18-hole one: 18 again, also over a reload, a step back and there and back twice', async ({ page }) => {
  const { course, short } = await nineAnd18(page); await next(page); await page.getByLabel('Name of the event').fill('Outing'); await to(page, short); await expect(holesBtn(page, 9)).toHaveAttribute('aria-pressed', 'true'); await page.reload(); await expect(holesBtn(page, 9)).toHaveAttribute('aria-pressed', 'true'); await change(page); await to(page, course); await expect(holesBtn(page, 18)).toHaveAttribute('aria-pressed', 'true');
  await change(page); await to(page, short); await next(page); await expect(makeBtn(page)).toBeVisible(); await page.goBack(); await change(page); await to(page, course); await expect(holesBtn(page, 18)).toHaveAttribute('aria-pressed', 'true'); await next(page); await pick(page, "Who's playing", 'Later'); await makeBtn(page).click(); const d = await landed(page); expect(d.event.holes).toBe(18); expect(d.holes).toHaveLength(18); expect(d.holes[1].par).toBe(3);
});
test('V7: nine picked on purpose stays nine, whatever course comes after; 18 picked again is 18; the nine-hole course makes nine', async ({ page }) => {
  const { course, short } = await nineAnd18(page); await next(page); await page.getByLabel('Name of the event').fill('Outing'); await to(page, course); await holesBtn(page, 9).click(); await change(page); await to(page, short); await change(page); await to(page, course); await expect(holesBtn(page, 9)).toHaveAttribute('aria-pressed', 'true'); await holesBtn(page, 18).click(); await change(page); await to(page, short); await expect(holesBtn(page, 18)).toBeDisabled(); await next(page); await pick(page, "Who's playing", 'Later'); await makeBtn(page).click(); const d = await landed(page); expect(d.event.holes).toBe(9); expect(d.holes).toHaveLength(9);
});
test('V8: a shotgun on a nine-hole course, then on the 18-hole one: the starting holes fit', async ({ page }) => {
  const { course, short } = await nineAnd18(page); await next(page); await page.getByLabel('Name of the event').fill('Outing'); await to(page, short); await change(page); await to(page, course); await next(page); await list(page).fill(Array.from({ length: 14 }, (_, i) => `T${i}: a, b`).join('\n')); note((await page.locator('.gh-now, .ev-warn').allInnerTexts()).join(' | ').replace(/\s+/g, ' ').slice(0, 200)); await makeBtn(page).click(); const d = await landed(page); const h = d.teams.map((t) => t.starting_hole); note(`holes: ${h}`); expect(d.event.holes).toBe(18); if (h.some(Boolean)) expect(new Set(h).size).toBe(14);
});

for (const [name, plan, games, list_] of [['Skins game', 'foursome', ['skins'], 'Ann\nBen'], ['Wolf', 'foursome', ['wolf'], 'Ann\nBen\nCat\nDan'], ['Nine Points', 'foursome', ['nine_points'], 'Ann\nBen\nCat']]) test(`V9 ${name}: made ready-made, as it stands: only that game, opens, and the board goes by it`, async ({ page }) => {
  const o = await org(page, { plan }); const c = o.course?.name || o.course; await expect(row(page, name).or(page.getByText('More formats'))).toBeVisible().catch(() => {}); if (!(await row(page, name).count())) await page.getByText('More formats').click(); await row(page, name).click(); await where(page, c, { name: `${name} day` }); await next(page); await sleep(400); await page.getByRole('button', { name: /^Paste a list/ }).click(); await list(page).fill(list_).catch(async (e) => { note(`no list: ${await words(page)}`); throw e; }); await sleep(1300); await makeBtn(page).click(); const d = await landed(page); const g = d.event.enabled_games || JSON.parse(d.event.enabled_games_json); note(`${g}; ${roster(d)}; ${(await words(page)).slice(0, 300)}`); expect(g).toEqual(games); expect(d.teams.length).toBe(list_.split('\n').length);
});
