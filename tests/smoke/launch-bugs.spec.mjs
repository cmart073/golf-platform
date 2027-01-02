// The last launch bugs (FL-88, FL-89, FL-104, FL-109, FL-113, FL-114), used
// the way a group, an organizer and the owner do, at phone size. Made-up data
// only. The same rules on the server alone: tests/launch-bugs.test.mjs.
import { readFileSync } from 'node:fs';
import { test as base, expect } from '@playwright/test';
import { RUN, HOLES, testIp, checkServer, seedOrg, must, call, setStatus, siteHeader, trackEvent, cleanup, watchErrors, bookPlan, onHole, tapScores } from './helpers.mjs';

const test = base.extend({
  page: async ({ page }, use) => {
    await siteHeader(page, 'CF-Connecting-IP', testIp());
    const errs = watchErrors(page, [/Refused to load the image/i, /net::ERR_/i, /127\.0\.0\.1:9\/sign-in/]);
    await use(page);
    errs.check();
  },
});
test.use({ actionTimeout: 15000 });
test.beforeAll(checkServer);
test.afterAll(cleanup);

let n = 0;
const tagOf = (s) => `lb${s}${test.info().workerIndex}x${(n += 1)}`;
const ip = () => ({ 'CF-Connecting-IP': testIp() });
const tokenOf = (page) => page.url().split('/match/')[1]?.split(/[?#]/)[0];
const context = (tok) => must('GET', `/api/score/match/${tok}/context`);
const addDays = (ymd, d) => new Date(Date.parse(`${ymd}T12:00:00Z`) + d * 86400000).toISOString().slice(0, 10);
const today = () => new Date(Date.now() - 6 * 3600000).toISOString().slice(0, 10);
const words = (ymd) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const row = (page, name) => page.locator('.ev-row').filter({ has: page.locator('b', { hasText: new RegExp(`^${name}$`) }) });
const main = (page) => page.locator('main');
const SELLS = /upgrade|free round|foursome keeps|72 hours|keep this one/i;

// Books a plan on the real form and starts its first round from the page after.
// Only 20 groups a day may book and start at once and the other tests need
// those (see start.spec), so the two answers come from here: the round is a real
// one, started like any other and then put on the plan.
async function bookAndStart(page, plan) {
  await page.route('**/api/public/lead', (x) => x.fulfill({ status: 201, json: { ok: true, start_token: 'zz'.repeat(16), plan } }));
  await page.route('**/api/public/start-round', async (x) => {
    const { held_token, ...body } = x.request().postDataJSON(); expect(held_token).toBe('zz'.repeat(16));
    const made = await must('POST', '/api/public/start-round', { headers: ip(), body }); const slug = made.leaderboard_url.split('/')[2];
    const org = (await must('GET', '/owner/api/orgs')).find((o) => o.slug === slug); await must('PATCH', `/owner/api/orgs/${org.id}/season`, { body: { group_plan: plan } });
    const { free_expires_at, ...rest } = made; await x.fulfill({ status: 201, json: { ...rest, plan, held_until: new Date(Date.now() + 14 * 86400000).toISOString() } });
  }, { times: 1 });
  await bookPlan(page, plan, tagOf(plan));
  await expect(page.getByRole('heading', { name: 'You’re in. Play today if you want.' })).toBeVisible();
  await page.getByLabel('You', { exact: true }).fill('zz Mike'); await page.getByLabel('Your buddy', { exact: true }).fill('zz Dave');
  await page.getByText('Course, holes, strokes and group name').click(); await page.getByLabel('9', { exact: true }).check();
  await page.getByRole('button', { name: 'Start our round' }).click();
  await expect(page.getByRole('heading', { name: 'You’re on the tee' })).toBeVisible();
}
async function openCard(page) {
  await page.getByRole('link', { name: 'Open the scorecard' }).click(); await expect(onHole(page, 1)).toBeVisible();
  const c = await context(tokenOf(page)); trackEvent(c.event.id); return c;
}
async function finish(page) {
  page.once('dialog', (d) => d.accept()); await page.getByRole('button', { name: 'Finish round' }).click();
  await expect(page.getByText('Round complete')).toBeVisible();
}
const BOTH = { 'zz Mike': 4, 'zz Dave': 5 };

// A group an organizer set up: one nine-hole round, two golfers.
async function seeded(plan, { status = 'draft' } = {}) {
  const tag = tagOf(plan); const org = await seedOrg(tag, { plan });
  const course = await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name: `Pine ${tag} ${RUN}`, holes: HOLES.slice(0, 9), pars: HOLES.slice(0, 9).map((h) => h.par), force_new: true } });
  const ev = await must('POST', `/owner/api/orgs/${org.id}/events`, { body: { name: `zz-smoke ${tag}`, slug: `zz-smoke-${tag}-${RUN}`, holes: 9, course_id: course.id, enabled_games: ['match_play'], scoring_mode: 'single', team_size: 1 } });
  trackEvent(ev.id);
  for (const p of ['zz Mike', 'zz Dave']) await must('POST', `/owner/api/events/${ev.id}/teams`, { body: { team_name: p, players: [p] } });
  if (status !== 'draft') await setStatus(ev.id, 'live');
  return { org, ev, course };
}

// ── FL-88 ───────────────────────────────────────────────────────────
for (const plan of ['foursome', 'crew', 'trip']) {
  test(`B1 ${plan}: booked, played and finished, it is never told to upgrade or start a free round`, async ({ page }) => {
    await bookAndStart(page, plan);
    await expect(main(page)).toContainText('Your rounds are kept'); await expect(main(page)).not.toContainText(SELLS);
    await openCard(page); await tapScores(page, 1, BOTH); await expect(page.locator('.ms-page')).not.toContainText(SELLS);
    await finish(page); await expect(page.locator('.ms-page')).not.toContainText(SELLS);
    await expect(page.getByRole('button', { name: 'Rematch', exact: true })).toHaveCount(plan === 'trip' ? 0 : 1);
    await expect(page.getByRole('button', { name: /^Start Day 2/ })).toHaveCount(plan === 'trip' ? 1 : 0);
  });
}
for (const plan of ['foursome', 'crew', 'league', 'trip']) {
  test(`B2 ${plan}: a round that hasn't started has a Start button on its scorecard, and it starts`, async ({ page }) => {
    const { ev } = await seeded(plan); await page.goto(`/match/${ev.scorer_token}`);
    await expect(page.getByText('Check back soon')).toHaveCount(0); await page.getByRole('button', { name: 'Start the round' }).click();
    await expect(onHole(page, 1)).toBeVisible(); expect((await context(ev.scorer_token)).event.status).toBe('live');
  });
}

const doorOpens = async (page, token) => {
  await page.goto('/login'); await page.getByRole('link', { name: 'Keep scoring' }).click();
  await expect(onHole(page, 1)).toBeVisible(); expect(tokenOf(page)).toBe(token);
};
test('B3 after a Rematch, this phone goes back to the new round, and keeps the group code', async ({ page }) => {
  await bookAndStart(page, 'crew'); const code = await page.locator('.s-code').innerText();
  const first = await openCard(page); const old = tokenOf(page); await tapScores(page, 1, BOTH); await finish(page);
  await page.getByRole('button', { name: 'Rematch', exact: true }).click(); await expect(onHole(page, 1)).toBeVisible();
  await expect.poll(() => tokenOf(page)).not.toBe(old); const next = tokenOf(page); trackEvent((await context(next)).event.id);
  await expect(page.locator('.ms-page')).toContainText(code);
  await doorOpens(page, next); await page.goto('/login'); await expect(main(page)).toContainText(code);
  await page.goto('/start'); await expect(page.getByRole('link', { name: 'Keep scoring' })).toHaveAttribute('href', `/match/${next}`);
  // A look back at the old card changes nothing.
  await page.goto(`/match/${old}`); await expect(page.getByText('Round complete')).toBeVisible(); await doorOpens(page, next);
  expect(first.event.id).toBeTruthy();
});
test('B3b a Rematch from the season page, and one another phone tapped, are what this phone goes back to', async ({ page, browser }) => {
  await bookAndStart(page, 'foursome'); await openCard(page); const old = tokenOf(page); await tapScores(page, 1, BOTH); await finish(page);
  await page.getByRole('link', { name: 'Season table' }).click(); await page.getByRole('button', { name: 'Rematch', exact: true }).first().click();
  await expect(onHole(page, 1)).toBeVisible(); const second = tokenOf(page); expect(second).not.toBe(old); trackEvent((await context(second)).event.id);
  await doorOpens(page, second); await tapScores(page, 1, BOTH); await finish(page);
  const other = await (await browser.newContext()).newPage(); await siteHeader(other, 'CF-Connecting-IP', testIp());
  await other.goto(`/match/${second}`); await other.getByRole('button', { name: 'Rematch', exact: true }).click(); await expect(onHole(other, 1)).toBeVisible();
  const third = tokenOf(other); trackEvent((await context(third)).event.id); await other.context().close();
  await page.goto(`/match/${third}`); await expect(onHole(page, 1)).toBeVisible(); await doorOpens(page, third);
});

// As if the round had been made days ago.
// As if it was booked d days ago: the day is in its address too, or it reads as a date somebody set by hand.
const madeAgo = (id, d) => { const day = addDays(today(), -d); return must('PATCH', `/owner/api/events/${id}`, { body: { date: day, slug: `round-${day}-${id.slice(-6)}`, name: `Round on ${words(day)}` } }); };
test('B4 started on booking day, played three days later: the round and the season have the day of play', async ({ page }) => {
  await bookAndStart(page, 'foursome'); const c = await openCard(page); await madeAgo(c.event.id, 3);
  await page.reload(); await expect(page.locator('.ms-event-meta')).toContainText(addDays(today(), -3));
  await tapScores(page, 1, BOTH); await page.reload(); await expect(page.locator('.ms-event-meta')).toContainText(today());
  await expect(page.locator('.ms-event-name')).toHaveText(`Round on ${words(today())}`);
  await finish(page); const s = await must('GET', `/api/public/org/${c.links.season_url.split('/')[2]}/season`); expect(s.rounds.map((r) => r.date)).toEqual([today()]);
  await page.goto(c.links.season_url); await expect(page.getByText('zz Mike').first()).toBeVisible();
});
test('B4b a Rematch tapped right after a round, played a week later, has its own day', async ({ page }) => {
  await bookAndStart(page, 'crew'); const c = await openCard(page); await tapScores(page, 1, BOTH); await finish(page);
  await page.getByRole('button', { name: 'Rematch', exact: true }).click(); await expect(onHole(page, 1)).toBeVisible();
  const r = await context(tokenOf(page)); trackEvent(r.event.id); await madeAgo(c.event.id, 7); await madeAgo(r.event.id, 7);
  await page.reload(); await tapScores(page, 1, BOTH); await finish(page);
  // The first one may be from before this season (a run in the first week of January).
  const s = await must('GET', `/api/public/org/${c.links.season_url.split('/')[2]}/season`); expect(s.rounds.map((x) => x.date).filter((d) => d !== addDays(today(), -7))).toEqual([today()]);
});
test('B4c a round the organizer put on another day stays there when its scores are typed', async ({ page }) => {
  await bookAndStart(page, 'foursome'); const c = await openCard(page); const day = addDays(today(), -2);
  await must('PATCH', `/owner/api/events/${c.event.id}`, { body: { date: day } }); await page.reload(); await tapScores(page, 1, BOTH); await tapScores(page, 2, BOTH);
  await page.reload(); await expect(page.locator('.ms-event-meta')).toContainText(`${day} · 2 of 9`);
});

// An organizer of one organization on this plan, at /manage.
async function organizer(page, plan) {
  const tag = tagOf(plan); const who = `zz-smoke-${tag}-${RUN}@example.com`; const org = await seedOrg(tag, { plan });
  await must('POST', '/owner/api/members', { body: { org_id: org.id, email: who } }); await siteHeader(page, 'x-dev-email', who);
  await page.route(/\/manage\/api\/courses\/(scorecard|catalog|search)\?/, (r) => r.fulfill({ json: { found: false, configured: true, candidates: [], results: [] } }));
  const course = `Willow ${tag} ${RUN}`;
  const c = await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name: course, holes: 18, pars: Object.fromEntries(HOLES.map((h) => [h.hole_number, h.hole_number === 2 ? 3 : 4])), force_new: true } });
  return { org, who, course, course_id: c.id };
}
test('B5 a trip organizer gives teams their own starting holes, with a list and by hand', async ({ page }) => {
  const o = await organizer(page, 'trip');
  const ev = await must('POST', `/owner/api/orgs/${o.org.id}/events`, { body: { name: 'zz Day 1', slug: `zz-${o.who.split('@')[0]}`, holes: 18, course_id: o.course_id, enabled_games: ['stroke_play'], team_size: 2 } }); trackEvent(ev.id);
  await page.goto(`/manage/event/${ev.id}?tab=teams`); await row(page, 'Paste a list').click();
  await page.getByRole('textbox', { name: /One team a line/ }).fill('Oak, Ann, Ben, 3\nElm, Cal, Dee, 7'); await page.getByRole('button', { name: /^Add/ }).last().click();
  await expect(row(page, 'Oak')).toContainText('Hole 3'); await expect(main(page)).not.toContainText('Outing');
  await row(page, 'Elm').click(); await row(page, 'Starting hole').click(); await page.getByRole('button', { name: 'Start on hole 12' }).click();
  await expect.poll(async () => (await must('GET', `/owner/api/events/${ev.id}`)).teams.map((t) => [t.team_name, t.starting_hole]).sort()).toEqual([['Elm', 12], ['Oak', 3]]);
  await expect(main(page)).not.toContainText('Outing');
});
const next = (page) => page.getByRole('button', { name: /^Next/ }).click();
test('B5b a trip organizer makes a four-player scramble with a shotgun start, as the Trip pass says', async ({ page }) => {
  const o = await organizer(page, 'trip'); await page.goto(`/manage/wizard?org=${o.org.id}`);
  await page.getByText('More formats').click(); await expect(row(page, 'Scramble')).not.toContainText('Outing'); await row(page, 'Scramble').click();
  await expect(page.getByText('Teams of 4, shotgun start, each team scores on its own phone. No handicaps.')).toBeVisible();
  await page.getByRole('button', { name: 'Change any of it' }).click(); await expect(main(page)).not.toContainText('Outing plan');
  const start = page.getByRole('group', { name: 'How it starts' }); await start.getByRole('button', { name: /^Tee times/ }).click(); await start.getByRole('button', { name: /^Shotgun/ }).click();
  await next(page); await page.getByLabel('Name of the event').fill('zz Trip day'); await page.getByLabel('Course', { exact: true }).fill(o.course.slice(0, 14)); await row(page, o.course).click(); await next(page);
  await page.getByText('Paste a list').click(); await page.getByLabel('One team a line').fill('Magnolia: Mike, Dave, Tom, Joe\nCypress: Cal, Dee, Ray, Lou'); await page.getByRole('button', { name: 'Make the event' }).click();
  await expect(page).toHaveURL(/\/manage\/event\/[^/?]+$/); const d = await must('GET', `/owner/api/events/${/event\/([^/?]+)/.exec(page.url())[1]}`); trackEvent(d.event.id);
  expect([d.event.format_preset, d.event.start_type, d.event.team_size]).toEqual(['charity_scramble', 'shotgun', 4]); expect(new Set(d.teams.map((t) => t.starting_hole)).size).toBe(2);
});
test('B5c a Crew organizer still reads that scrambles and shotgun starts come with the Outing', async ({ page }) => {
  const o = await organizer(page, 'crew'); await page.goto(`/manage/wizard?org=${o.org.id}`); await page.getByText('More formats').click(); await expect(row(page, 'Scramble')).toContainText('Comes with the Outing plan');
  await page.getByRole('button', { name: 'Change any of it' }).click(); await expect(page.getByText('Shotgun starts and bigger teams come with the Outing plan.')).toBeVisible();
  await expect(page.getByRole('group', { name: 'How it starts' }).getByRole('button', { name: /^Shotgun/ })).toBeDisabled();
});

// ── FL-89, FL-114: Free ─────────────────────────────────────────────
async function freeRound(page, names) {
  await page.goto('/start'); await page.getByLabel('You', { exact: true }).fill(names[0]); await page.getByLabel('Your buddy', { exact: true }).fill(names[1]);
  for (const x of names.slice(2)) { await page.getByRole('button', { name: 'Add a player' }).click(); await page.keyboard.type(x); }
  await page.getByText('Course, holes, strokes and group name').click(); await page.getByLabel('9', { exact: true }).check();
  await page.getByRole('button', { name: 'Start our round' }).click(); await expect(page.getByRole('heading', { name: 'You’re on the tee' })).toBeVisible();
}
test('B6 every Free screen says what happens to a round nobody scored on, and Free is up to four', async ({ page }) => {
  await page.goto('/start'); await expect(main(page)).toContainText('72 hours after you start it if nobody scores');
  await page.goto('/login'); await expect(main(page)).toContainText('72 hours after the last score, or after the start if nobody scores');
  await page.goto('/privacy'); await expect(main(page)).toContainText('the player names (up to four)'); await expect(main(page)).toContainText('A Free round with no scores is deleted 72 hours after it was started.'); await expect(main(page)).not.toContainText(/two player/i);
  await freeRound(page, ['zz Mike', 'zz Dave']); await expect(main(page)).toContainText(/72 hours after the last score, or 72 hours after the start if nobody scores/); await expect(main(page)).toContainText('Keep our rounds');
  const c = await openCard(page); expect(Math.round((Date.parse(c.free_expires_at) - Date.now()) / 3600000)).toBe(72);
  await page.getByRole('link', { name: "Your group's page" }).click(); await expect(row(page, 'Keep this group')).toContainText('if nobody scores');
});
test('B7 a Free group with no name of its own shows no last name anywhere public', async ({ page, request }) => {
  const LAST = /Jonesworth|Smithfield|Quimby|Zellweger/i;
  await freeRound(page, ['Mike Jonesworth', 'Dave Smithfield', 'Tom Quimby', 'Joe Zellweger']); const c = await openCard(page); const b = c.links.leaderboard_url;
  await tapScores(page, 1, { 'Mike Jonesworth': 4, 'Dave Smithfield': 5, 'Tom Quimby': 5, 'Joe Zellweger': 5 });
  const look = async (path) => { await page.goto(path); await expect(page.locator('body')).toContainText('Mike J.'); expect(await page.locator('body').innerText(), path).not.toMatch(LAST); expect(await page.title(), path).not.toMatch(LAST); expect(await (await request.get(path)).text(), `${path} as served`).not.toMatch(LAST); };
  for (const p of [b, `${b}/tv`, `/embed${b}`]) await look(p);
  await page.goto(`/match/${c.links && (await page.evaluate(() => JSON.parse(localStorage.getItem('fl-free-round')).scorer_url)).split('/').pop()}`); await finish(page);
  for (const p of [b, `${b}/results`, c.links.season_url]) await look(p);
});

// ── FL-104: the owner picks another plan while approving ────────────
async function lead(pkg, more = {}) {
  const email = `zz-smoke-${tagOf('lead')}-${RUN}@example.com`;
  await must('POST', '/api/public/lead', { headers: ip(), body: { package: pkg, name: 'zz Ann', email, organization: `zz ${email.split('@')[0]}`, phone: '3095550100', course: 'zz Pine', ...more } });
  return email;
}
async function openApprove(page, email) {
  await page.goto('/owner');
  const card = page.locator('div', { has: page.getByRole('link', { name: email, exact: true }) }).filter({ has: page.getByRole('button', { name: 'Approve and set up' }) }).last();
  await card.getByRole('button', { name: 'Approve and set up' }).click();
}
const invoice = (page) => page.getByText(/^Invoice to send:/);
const planBox = (page) => page.locator('label').filter({ hasText: /^Plan/ }).locator('select');
async function setUp(page) {
  await page.getByRole('checkbox', { name: /Email the welcome/ }).uncheck(); await page.getByRole('button', { name: 'Approve', exact: true }).click(); await expect(page.getByText(/^Account ready:/)).toBeVisible();
}
test('B8 booked an Outing, set up as Outing + On-site: the invoice line has the price of the plan they get', async ({ page }) => {
  await openApprove(page, await lead('Outing')); await expect(invoice(page)).toHaveText('Invoice to send: $299 (Outing)');
  await planBox(page).selectOption('outing_onsite'); await expect(invoice(page)).toHaveText('Invoice to send: $499 (Outing + On-site)');
  await page.getByRole('checkbox', { name: /Nonprofit price/ }).check(); await expect(invoice(page)).toHaveText('Invoice to send: $449 (Outing + On-site)'); await page.getByRole('checkbox', { name: /Nonprofit price/ }).uncheck();
  await setUp(page); await expect(page.getByText(/^Account ready:/)).toContainText('(Outing + On-site)'); await expect(invoice(page)).toHaveText('Invoice to send: $499.');
});
test('B8b "Not sure yet" has a price once a plan is picked; the Course Season brings its founding box', async ({ page }) => {
  await openApprove(page, await lead('Not sure yet')); await expect(invoice(page)).toHaveCount(0);
  await planBox(page).selectOption('league'); await expect(invoice(page)).toHaveText('Invoice to send: $149 (League)');
  const founding = page.getByRole('checkbox', { name: /Founding course rate/ }); await expect(founding).toHaveCount(0);
  await planBox(page).selectOption('course_season'); await expect(founding).toBeVisible(); await founding.setChecked(true); await expect(invoice(page)).toHaveText('Invoice to send: $995 (Course Season)');
  await founding.setChecked(false); await expect(invoice(page)).toHaveText('Invoice to send: $1,500 (Course Season)'); await founding.setChecked(true);
  await planBox(page).selectOption('outing'); await expect(invoice(page)).toHaveText('Invoice to send: $299 (Outing)'); await setUp(page); await expect(invoice(page)).toHaveText('Invoice to send: $299.');
});
// ── FL-113: the spreadsheet of scores ───────────────────────────────
test('B9 a name that starts like a formula comes out of the download as plain text', async ({ page }) => {
  const o = await organizer(page, 'outing'); const ev = await must('POST', `/owner/api/orgs/${o.org.id}/events`, { body: { name: 'zz Day', slug: `zz-${o.who.split('@')[0]}`, holes: 18, course_id: o.course_id, enabled_games: ['stroke_play'], team_size: 2 } }); trackEvent(ev.id);
  for (const t of ['=HYPERLINK("http://x.example","win")', '+1 Eagles', 'Birdies']) await must('POST', `/owner/api/events/${ev.id}/teams`, { body: { team_name: t, players: ['@Ann', 'Ben'] } });
  await page.goto(`/manage/event/${ev.id}?tab=share`); const got = page.waitForEvent('download'); await row(page, 'Spreadsheet of scores').click();
  const text = readFileSync(await (await got).path(), 'utf8');
  expect(text).toContain(`"'=HYPERLINK(""http://x.example"",""win"")",'@Ann | Ben`); expect(text).toContain("\n'+1 Eagles,"); expect(text).toContain('\nBirdies,'); expect(text).not.toMatch(/(^|[\n,"])[=+@]/);
});

// ── FL-109: a Free group's course is not on an organizer's list ─────
test('B10 an organizer looking for a course never finds one a Free group typed in', async ({ page }) => {
  const course = `Back Forty ${tagOf('free')} ${RUN}`; const f = await must('POST', '/api/public/start-round', { headers: ip(), body: { players: ['zz A', 'zz B'], holes: 18, course } }); trackEvent((await context(f.scorer_url.split('/').pop())).event.id);
  const o = await organizer(page, 'outing'); await page.goto(`/manage/wizard?org=${o.org.id}`); await next(page);
  await page.getByLabel('Course', { exact: true }).fill(o.course.slice(0, 10)); await expect(row(page, o.course)).toBeVisible();
  await page.getByLabel('Course', { exact: true }).fill(course); await expect(page.getByText(`Add "${course}" myself`)).toBeVisible(); await expect(row(page, course)).toHaveCount(0);
  await page.getByText(`Add "${course}" myself`).click(); await expect(page.getByText("We don't have the pars for this course")).toBeVisible();
  const mine = (await must('GET', `/owner/api/orgs/${o.org.id}/courses`)).filter((c) => c.name === course); expect(mine.map((c) => c.org_id)).toEqual([o.org.id]);
  expect((await call('GET', `/api/score/match/${f.scorer_url.split('/').pop()}/context`)).status).toBe(200);
});
