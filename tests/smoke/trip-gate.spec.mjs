// FAIR-86, Test Guy's cases: what a trip can run into that trip.spec.mjs
// doesn't walk. Phone size, by tapping, results from the server and the screen.
import { test, expect, devices } from '@playwright/test';
import { RUN, testIp, checkServer, seedOrg, setStatus, HOLES, must, call, cleanup, trackEvent, siteHeader } from './helpers.mjs';
import { Phone } from './weak-signal.mjs';

test.use({ actionTimeout: 15000 });
test.beforeAll(checkServer);
test.afterAll(cleanup);

const WRONG = /foursome|upgrade|season|new free round/i;
const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const context = (tok) => must('GET', `/api/score/match/${tok}/context`);
const tokenOf = (page) => page.url().split('/match/')[1].split(/[?#]/)[0];
const tail = (u) => String(u).split('/').pop();
const from = () => ({ headers: { 'CF-Connecting-IP': testIp() } });
const round = (tok, body) => call('POST', `/api/score/match/${tok}/round`, { ...from(), body });

// Books a Trip pass and starts Day 1, as the home page does (trip.spec.mjs taps through it).
let n = 0;
async function trip(players, more = {}) {
  const ip = from(); n += 1;
  const lead = await must('POST', '/api/public/lead', { ...ip, body: { name: 'zz gate', email: `zz-smoke-gate${n}-${RUN}@example.com`, organization: `zz-smoke gate ${n} ${RUN}`, package: 'Trip pass' } });
  const s = await must('POST', '/api/public/start-round', { ...ip, body: { players, holes: 9, held_token: lead.start_token, ...more } });
  const token = tail(s.scorer_url);
  const c = await context(token);
  trackEvent(c.event.id);
  return { token, path: s.scorer_url, kind: 'group', eventId: c.event.id, date: c.event.date, code: s.group_code };
}
async function score(tok, hole, strokes) {
  const c = await context(tok);
  return must('POST', `/api/score/match/${tok}/hole`, { body: { hole_number: hole, scores: c.teams.map((t) => ({ team_id: t.id, strokes })) } });
}
const finish = (page) => page.getByRole('button', { name: 'Finish round' }).click();
const NAMES = ['zz Al', 'zz Bo', 'zz Cy', 'zz Di'];

test('a trip set up ten days before it is played still gets its Day 2', async ({ page }) => {
  // The booking screen says "Your group can play now" and gives a link that
  // works once and for a day, so buyers make the card the day they book.
  // Day 1's date is then the booking day, and the scorecard can't change it.
  const g = await trip(NAMES);
  await must('PATCH', `/owner/api/events/${g.eventId}`, { body: { date: addDays(g.date, -10) } });
  await siteHeader(page, 'CF-Connecting-IP', testIp());
  page.on('dialog', (d) => d.accept());
  await page.goto(g.path);
  for (const name of NAMES) await page.getByLabel(`${name} strokes`, { exact: true }).fill('4');
  await page.getByRole('button', { name: 'Save Hole 1' }).click(); // the trip's first score: today
  await expect(page.getByText('Hole 1 saved')).toBeVisible();
  await finish(page);
  await expect(page.getByText('Round complete')).toBeVisible();
  console.log(`    SCREEN early booker: ${(await page.locator('.ms-self-serve').innerText()).replace(/\s+/g, ' ')}`);
  await expect(page.getByRole('button', { name: 'Start Day 2', exact: true })).toBeVisible();
});

test('one hole tried at home, the trip five weeks later: the first tee still works', async ({ page }) => {
  const g = await trip(NAMES);
  await score(g.token, 1, 4); // "let's see how it works", on the booking day
  await must('PATCH', `/owner/api/events/${g.eventId}`, { body: { date: addDays(g.date, -35) } });
  await siteHeader(page, 'CF-Connecting-IP', testIp());
  await page.goto(g.path);
  await page.locator('.hole-selector .hole-btn').nth(1).click();
  for (const name of NAMES) await page.getByLabel(`${name} strokes`, { exact: true }).fill('5');
  await page.getByRole('button', { name: 'Save Hole 2' }).click();
  await expect(page.locator('.toast')).toBeVisible();
  console.log(`    SCREEN five weeks later: ${await page.locator('.toast').innerText()}`);
  expect((await context(g.token)).teams.map((t) => t.scores[2]), 'hole 2 is on the server').toEqual([5, 5, 5, 5]);
});

test('a cart phone with an unsent Day 1 score, while the captain starts Day 2', async ({ browser }) => {
  const g = await trip(NAMES);
  const cap = await Phone.start(browser, g); const cart = await Phone.start(browser, g);
  try {
    await cap.open(); await cart.open();
    await score(g.token, 1, 4); await cap.lookAgain();
    await cart.noSignal();
    await cart.save(2, 7, { who: 1 });
    await finish(cap.page);
    await cap.page.getByRole('button', { name: 'Start Day 2', exact: true }).click();
    await expect.poll(() => tokenOf(cap.page)).not.toBe(g.token);
    const day2 = tokenOf(cap.page);
    trackEvent((await context(day2)).event.id);
    await cart.signalBack(); await cart.settle();
    const c2 = await context(day2);
    expect(c2.teams.every((t) => !Object.keys(t.scores).length), 'nothing of Day 1 lands on Day 2').toBe(true);
    const text = (await cart.page.locator('.ms-page').innerText()).replace(/\s+/g, ' ');
    console.log(`    SCREEN cart phone: ${text.slice(0, 700)}`);
    expect((await cart.waiting()).length, 'the score is still on the phone').toBe(1);
    expect(text, 'and the phone says so').toMatch(/1 didn't sync/);
    await expect(cart.page.getByRole('link', { name: 'Open Day 2' })).toBeVisible();
    // The organizer opens Day 1 again: the score goes in, on Day 1.
    await must('POST', `/owner/api/events/${g.eventId}/status`, { body: { status: 'live' } });
    await cart.lookAgain(); await cart.settle(30000);
    await expect.poll(() => cart.server(2, 1), { timeout: 30000 }).toBe(7);
    expect((await context(day2)).teams.every((t) => !Object.keys(t.scores).length)).toBe(true);
  } finally { await cap.end(); await cart.end(); }
});

test('Day 2 works with no signal right after it starts', async ({ browser }) => {
  const g = await trip(NAMES);
  const p = await Phone.start(browser, g);
  try {
    await p.openSeenBefore();
    await score(g.token, 1, 4); await p.lookAgain();
    await finish(p.page);
    await p.page.getByRole('button', { name: 'Start Day 2', exact: true }).click();
    await expect.poll(() => tokenOf(p.page)).not.toBe(g.token);
    await expect(p.page.getByRole('button', { name: 'Save Hole 1' })).toBeVisible();
    p.g = { ...g, token: tokenOf(p.page) };
    trackEvent((await context(p.g.token)).event.id);
    await p.page.waitForTimeout(800);
    await p.noSignal();
    await p.save(1, 6);
    await p.page.reload();
    await expect(p.page.locator('.hole-selector')).toBeVisible({ timeout: 20000 });
    expect(await p.shown(1), 'Day 2 opens with no signal, score on it').toBe('6');
    await p.save(2, 5);
    await p.signalBack(); await p.settle();
    expect([await p.server(1), await p.server(2)]).toEqual([6, 5]);
    p.g = g;
    expect([await p.server(1), await p.server(2)], 'Day 1 untouched').toEqual([4, null]);
  } finally { await p.end(); }
});

test('Start Day 2 got there but the answer was lost', async ({ browser }) => {
  const g = await trip(NAMES);
  const p = await Phone.start(browser, g);
  try {
    await p.open(); await score(g.token, 1, 4); await p.lookAgain(); await finish(p.page);
    const lost = p.air.rule((r) => r.method === 'POST' && r.body?.action === 'next_day', 'lose-reply');
    await p.page.getByRole('button', { name: 'Start Day 2', exact: true }).click();
    await expect(p.page.getByRole('link', { name: 'Open Day 2' })).toBeVisible({ timeout: 30000 });
    lost.off();
    await p.page.getByRole('link', { name: 'Open Day 2' }).click();
    await expect(p.page.getByRole('button', { name: 'Save Hole 1' })).toBeVisible();
    trackEvent((await context(tokenOf(p.page))).event.id);
    expect((await must('GET', `/owner/api/events/${g.eventId}/rounds`)).rounds.length).toBe(2);
  } finally { await p.end(); }
});

test('a trip in play groups: every group scores Day 2 on its own new link', async ({ page, browser }) => {
  const g = await trip([...NAMES, 'zz Ed', 'zz Flo', 'zz Gus', 'zz Hal']);
  await must('POST', `/owner/api/events/${g.eventId}/play-groups`, { body: { mode: 'auto', size: 4 } });
  await score(g.token, 1, 4);
  const c1 = await context(g.token);
  const old = await browser.newContext({ ...devices['Pixel 7'] });
  const cart = await old.newPage();
  await cart.goto(c1.groups[0].scorer_url);
  await expect(cart.locator('.hole-selector')).toBeVisible();
  await siteHeader(page, 'CF-Connecting-IP', testIp());
  page.on('dialog', (d) => d.accept());
  await page.goto(g.path);
  await finish(page);
  await page.getByRole('button', { name: 'Start Day 2', exact: true }).click();
  await expect.poll(() => tokenOf(page)).not.toBe(g.token);
  const c2 = await context(tokenOf(page));
  trackEvent(c2.event.id);
  expect(c2.groups.map((x) => [x.label, x.count])).toEqual(c1.groups.map((x) => [x.label, x.count]));
  await cart.reload();
  await expect(cart.getByText('Round complete')).toBeVisible();
  const text = (await cart.locator('.ms-page').innerText()).replace(/\s+/g, ' ');
  console.log(`    SCREEN Day 1 group link after Day 2 started: ${text.slice(0, 500)}`);
  expect.soft(text).not.toMatch(WRONG);
  await cart.goto(c2.groups[1].scorer_url);
  await expect(cart.getByRole('button', { name: 'Save Hole 1' })).toBeVisible();
  const mine = (await context(tail(c2.groups[1].scorer_url))).teams;
  expect(mine.length).toBe(4);
  for (const t of mine) await cart.getByLabel(`${t.team_name} strokes`, { exact: true }).fill('5');
  await cart.getByRole('button', { name: 'Save Hole 1' }).click();
  await expect(cart.getByText('Hole 1 saved')).toBeVisible();
  expect((await context(tokenOf(page))).teams.filter((t) => t.scores[1] === 5).length).toBe(4);
  await old.close();
});

test('Back from Day 2, and the way in from Log in', async ({ page }) => {
  const g = await trip(NAMES);
  await score(g.token, 1, 4);
  await siteHeader(page, 'CF-Connecting-IP', testIp());
  page.on('dialog', (d) => d.accept());
  await page.goto('/login');
  await page.getByPlaceholder('maple-birdie-river-47').fill(g.code);
  await page.getByRole('button', { name: 'Go to my round' }).click();
  await finish(page);
  await page.getByRole('button', { name: 'Start Day 2', exact: true }).click();
  await expect.poll(() => tokenOf(page)).not.toBe(g.token);
  const day2 = tokenOf(page);
  trackEvent((await context(day2)).event.id);
  await expect(page.getByRole('button', { name: 'Save Hole 1' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('link', { name: 'Open Day 2' })).toBeVisible();
  await page.goto('/login');
  await expect(page.getByRole('link', { name: 'Keep scoring' })).toHaveAttribute('href', `/match/${day2}`);
});

for (const plan of ['outing', 'crew', 'league']) {
  test(`${plan}: Add round 2 in the admin, with roster links and play groups on`, async ({ page }) => {
    const org = await seedOrg(`gate${plan}`, plan === 'outing' ? {} : { plan });
    if (plan === 'outing') await must('PATCH', `/owner/api/orgs/${org.id}/season`, { body: { group_plan: 'outing' } });
    const course = await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name: `zz-smoke gate ${plan} ${RUN}`, holes: HOLES.slice(0, 9), pars: HOLES.slice(0, 9).map((h) => h.par), force_new: true } });
    const ev = await must('POST', `/owner/api/orgs/${org.id}/events`, { body: { name: `zz-smoke gate ${plan}`, slug: `zz-smoke-gate-${plan}-${RUN}`, holes: 9, course_id: course.id || course.course?.id, enabled_games: ['stroke_play'], scoring_mode: 'single', team_size: 2 } });
    trackEvent(ev.id);
    // One name missing on every team, so each gets a roster link.
    for (const x of ['A', 'B', 'C', 'D']) await must('POST', `/owner/api/events/${ev.id}/teams`, { body: { team_name: `zz ${x}`, players: [`zz ${x}1`] } });
    const links = await must('POST', `/owner/api/events/${ev.id}/roster-links`, { body: {} });
    expect(links.made).toBe(4);
    const pg = await call('POST', `/owner/api/events/${ev.id}/play-groups`, { body: { mode: 'auto', size: 2 } });
    console.log(`    SETUP ${plan}: roster links ${links.made}, play groups ${pg.status}`);
    page.on('dialog', (d) => d.accept());
    await page.goto(`/owner/event/${ev.id}`);
    await page.getByRole('button', { name: '+ Add round 2' }).click();
    await expect(page.getByText('Round 2 added as a draft')).toBeVisible();
    await expect(page.getByRole('button', { name: '+ Add round 3' })).toBeVisible();
    const { rounds } = await must('GET', `/owner/api/events/${ev.id}/rounds`);
    trackEvent(rounds[1].id);
    const d = await must('GET', `/owner/api/events/${rounds[1].id}`);
    expect(d.teams.map((t) => t.team_name)).toEqual(['zz A', 'zz B', 'zz C', 'zz D']);
    if (ev.scorer_token && pg.status === 201) {
      const c1 = await context(ev.scorer_token);
      expect(c1.groups.map((x) => x.count)).toEqual([2, 2]);
      const c2 = await context(d.event.scorer_token);
      expect(c2.groups.map((x) => x.count)).toEqual([2, 2]);
      await setStatus(rounds[1].id, 'live');
      await page.goto(c2.groups[0].scorer_url);
      await expect(page.getByRole('button', { name: 'Save Hole 1' })).toBeVisible();
      expect((await page.locator('.ms-page').innerText())).not.toMatch(/Day 2|Trip pass/);
    }
  });
}
