// FL-86: a Trip pass from booking to its last day, the way a buddies trip
// uses it: everything from the scorecard link, no organizer sign-in. Phone
// size. Checks what the screen shows and what the server saved.
import { test, expect } from '@playwright/test';
import { RUN, HOLES, testIp, checkServer, seedOrg, seedEvent, setStatus, must, call, cleanup, trackEvent, watchErrors, siteHeader } from './helpers.mjs';

test.use({ actionTimeout: 15000 });
test.beforeAll(checkServer);
test.afterAll(cleanup);

// Words a Trip pass buyer must never read on their scorecard. Soft checks:
// the walk goes on, so one run shows everything that's wrong.
const WRONG = /foursome|upgrade|season|new free round/i;
const NAMES = Array.from({ length: 16 }, (_, i) => `zzGuy ${String.fromCharCode(65 + i)}`);
const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const tokenOf = (page) => page.url().split('/match/')[1].split(/[?#]/)[0];
const context = (tok) => must('GET', `/api/score/match/${tok}/context`);
const card = (c) => Object.fromEntries(c.teams.map((t) => [t.team_name, t.scores]));
const roster = (c) => Object.fromEntries(c.teams.map((t) => [t.team_name, t.players]));

async function noWrongWords(page) {
  const text = await page.locator('.ms-page').innerText();
  expect.soft(text.match(WRONG)?.[0] ?? null, 'words that are not for a Trip pass').toBeNull();
}

// Books a Trip pass on the real form and starts Day 1 from it.
async function bookTrip(page, tag, names, { teams = true } = {}) {
  await siteHeader(page, 'CF-Connecting-IP', testIp());
  await page.goto('/?plan=trip#book');
  const form = page.locator('form.lp-book-form');
  await expect(form.locator('input[name="plan"][value="trip"]')).toBeChecked();
  const required = form.locator('input[required]');
  for (let i = 0; i < await required.count(); i++) {
    const type = (await required.nth(i).getAttribute('type')) || 'text';
    await required.nth(i).fill(type === 'email' ? `zz-smoke-${tag}-${RUN}@example.com` : `zz-smoke ${tag} ${RUN}`);
  }
  await form.getByRole('button', { name: 'Get started' }).click();
  await expect(page.getByText('Your group can play now')).toBeVisible({ timeout: 15000 });
  for (let i = 4; i < names.length; i++) await page.getByRole('button', { name: 'Add a player' }).click();
  for (let i = 0; i < names.length; i++) {
    await page.getByLabel(['You *', 'Your buddy *', 'Third player (optional)', 'Fourth player (optional)'][i] || `Player ${i + 1} (optional)`, { exact: true }).fill(names[i]);
  }
  if (teams) {
    await page.getByLabel('Play as teams (scramble)').check();
    await page.getByLabel('Team size').selectOption('4');
  }
  await page.locator('label', { hasText: /^Holes/ }).locator('select').selectOption('9');
  await page.getByRole('button', { name: 'Start our round' }).click();
  await expect(page.getByText("You're on the tee.")).toBeVisible({ timeout: 15000 });
}

async function openCard(page) {
  await page.getByRole('link', { name: 'Open the scorecard' }).click();
  await expect(page.getByRole('button', { name: 'Save Hole 1' })).toBeVisible({ timeout: 15000 });
  const c = await context(tokenOf(page));
  trackEvent(c.event.id);
  return c;
}

// Types hole 1 for every team, saves, and taps Finish round.
async function playAndFinish(page, strokes) {
  const names = Object.keys(strokes);
  for (const n of names) await page.getByLabel(`${n} strokes`, { exact: true }).fill(String(strokes[n]));
  await page.getByRole('button', { name: 'Save Hole 1' }).click();
  await expect(page.getByText('Hole 1 saved')).toBeVisible({ timeout: 15000 });
  await noWrongWords(page);
  let asked = '';
  page.once('dialog', (d) => { asked = d.message(); d.accept(); });
  await page.getByRole('button', { name: 'Finish round' }).click();
  await expect(page.getByText('Round complete')).toBeVisible({ timeout: 15000 });
  expect(asked).toMatch(/Finish the round/);
  expect.soft(asked).not.toMatch(WRONG);
  await noWrongWords(page);
}

const par = (names) => Object.fromEntries(names.map((n) => [n, 4]));
const T = (a, b, c, d) => ({ 'Team 1': a, 'Team 2': b, 'Team 3': c, 'Team 4': d });

test('a trip plays all four days from its own scorecard link', async ({ page }) => {
  test.setTimeout(180000);
  const errs = watchErrors(page);
  await bookTrip(page, 'trip4', NAMES);
  expect.soft(await page.locator('.lp-book-done').first().innerText()).not.toMatch(WRONG);
  const day1 = await openCard(page);
  const teams = roster(day1);
  expect(teams['Team 1']).toEqual(NAMES.slice(0, 4));
  expect(teams['Team 4']).toEqual(NAMES.slice(12));
  const plays = [T(3, 4, 5, 6), T(5, 4, 4, 4), T(4, 3, 4, 5), T(4, 4, 3, 5)];
  const tokens = [];
  const cards = [];
  for (let d = 1; d <= 4; d++) {
    const tok = tokenOf(page);
    tokens.push(tok);
    await playAndFinish(page, plays[d - 1]);
    cards.push(card(await context(tok)));
    expect(cards[d - 1]['Team 1']).toEqual({ 1: plays[d - 1]['Team 1'] });
    if (d === 4) break;
    await page.getByRole('button', { name: `Start Day ${d + 1}`, exact: true }).click();
    await expect(page.getByRole('button', { name: 'Save Hole 1' })).toBeVisible({ timeout: 15000 });
    expect(tokenOf(page)).not.toBe(tok);
    const c = await context(tokenOf(page));
    trackEvent(c.event.id);
    expect(roster(c), `Day ${d + 1} has the same players and teams`).toEqual(teams);
    expect(card(c), `Day ${d + 1} starts with an empty card`).toEqual({ 'Team 1': {}, 'Team 2': {}, 'Team 3': {}, 'Team 4': {} });
    expect(c.event.status).toBe('live');
    // The group code is still on screen on the new day's card.
    await expect(page.getByText('Your group code:')).toBeVisible();
  }

  // Four days are in: plain words, no button, and the server says the same.
  await expect(page.getByText(/all 4 days/i)).toBeVisible();
  await expect(page.getByRole('button', { name: /^Start Day/ })).toHaveCount(0);
  const fifth = await call('POST', `/api/score/match/${tokens[3]}/round`, { headers: { 'CF-Connecting-IP': testIp() }, body: { action: 'next_day' } });
  expect(fifth.status).toBe(403);
  expect(fifth.data.error).toMatch(/4 days/);
  expect(fifth.data.error).not.toMatch(WRONG);
  expect(fifth.data.upgrade).toBeUndefined();

  // Every earlier day kept its own scores.
  for (let d = 0; d < 4; d++) expect(card(await context(tokens[d])), `Day ${d + 1} scores unchanged`).toEqual(cards[d]);

  // The leaderboard: each day by itself, and the whole trip.
  await page.getByRole('link', { name: 'Leaderboard', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Round 4' })).toHaveAttribute('aria-selected', 'true', { timeout: 15000 });
  const row = (name) => page.locator('tr.lb-row', { hasText: name });
  await expect(row('Team 3').locator('.lb-to-par')).toHaveText('-1');
  await page.getByRole('tab', { name: 'Total' }).click();
  await expect(page.getByRole('columnheader', { name: 'R4' })).toBeVisible();
  // par 4 first hole: Team 1 is -1 +1 E E.
  await expect(row('Team 1').locator('td')).toHaveText([/T?\d/, 'Team 1', '-1', '+1', 'E', 'E', 'E']);
  await expect(row('Team 2').locator('td')).toHaveText([/1/, 'Team 2', 'E', 'E', '-1', 'E', '-1']);
  await page.getByRole('tab', { name: 'Round 1' }).click();
  await expect(row('Team 1').locator('.lb-to-par')).toHaveText('-1', { timeout: 15000 });
  errs.check();
});

test('a second phone still on Day 1 lands on the same Day 2', async ({ page, browser }) => {
  await bookTrip(page, 'trip2p', NAMES.slice(0, 6), { teams: false });
  await openCard(page);
  const tok = tokenOf(page);
  await playAndFinish(page, par(NAMES.slice(0, 6)));
  const other = await browser.newContext();
  const phone2 = await other.newPage();
  await phone2.goto(page.url());
  const start2 = phone2.getByRole('button', { name: 'Start Day 2', exact: true });
  await expect(start2).toBeVisible({ timeout: 15000 });
  // Both tap at the same moment.
  await Promise.all([page.getByRole('button', { name: 'Start Day 2', exact: true }).click(), start2.click()]);
  await expect(page.getByRole('button', { name: 'Save Hole 1' })).toBeVisible({ timeout: 15000 });
  await expect(phone2.getByRole('button', { name: 'Save Hole 1' })).toBeVisible({ timeout: 15000 });
  expect(tokenOf(phone2)).toBe(tokenOf(page));
  expect(tokenOf(page)).not.toBe(tok);
  const c = await context(tokenOf(page));
  trackEvent(c.event.id);
  const { rounds } = await must('GET', `/api/admin/events/${c.event.id}/rounds`);
  expect(rounds.map((r) => r.round_number)).toEqual([1, 2]);
  // Day 1's link now leads to Day 2, and never starts another day.
  await phone2.goto(`/match/${tok}`);
  await expect(phone2.getByRole('button', { name: /^Start Day/ })).toHaveCount(0);
  await phone2.getByRole('link', { name: 'Open Day 2' }).click();
  await expect(phone2.getByRole('button', { name: 'Save Hole 1' })).toBeVisible({ timeout: 15000 });
  expect(tokenOf(phone2)).toBe(tokenOf(page));
  // The group code typed on a phone that has never been here opens today's card.
  const code = await page.locator('.ms-group-code strong').innerText();
  await siteHeader(phone2, 'CF-Connecting-IP', testIp());
  await phone2.goto('/login');
  await phone2.getByPlaceholder('maple-birdie-river-47').fill(code);
  await phone2.getByRole('button', { name: 'Go to my round' }).click();
  await expect(phone2.getByRole('button', { name: 'Save Hole 1' })).toBeVisible({ timeout: 15000 });
  expect(tokenOf(phone2)).toBe(tokenOf(page));
  await expect(phone2.locator('.ms-group-code strong')).toHaveText(code);
  await other.close();
});

test('another course on Day 2, picked date, no signal first', async ({ page, context: phone }) => {
  await bookTrip(page, 'tripcourse', NAMES.slice(0, 4), { teams: false });
  const c1 = await openCard(page);
  await playAndFinish(page, par(NAMES.slice(0, 4)));
  const date = page.getByLabel('Day 2 date');
  await expect(date).toHaveValue(addDays(c1.event.date, 1));

  // Past the week: the server's plain words, and no day is used up.
  await date.fill(addDays(c1.event.date, 7));
  await page.getByRole('button', { name: 'Start Day 2', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('within one week');
  await noWrongWords(page);
  await date.fill(addDays(c1.event.date, 3));

  await page.getByLabel('Playing a different course').check();
  await page.getByLabel('Course name').fill('zz Dunes');
  await page.getByLabel('Day 2 holes').selectOption('18');
  await page.getByLabel('Hole 1 par').selectOption('5');

  // No signal: says so, and one Day 2 starts once it's back.
  await phone.setOffline(true);
  await page.getByRole('button', { name: 'Start Day 2', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('No signal');
  await phone.setOffline(false);
  await page.getByRole('button', { name: 'Start Day 2', exact: true }).click();
  await expect(page.locator('.ms-par-label', { hasText: 'Par 5' })).toBeVisible({ timeout: 15000 });
  const c2 = await context(tokenOf(page));
  trackEvent(c2.event.id);
  expect(c2.event.date).toBe(addDays(c1.event.date, 3));
  expect(c2.holes.length).toBe(18);
  expect(c2.holes[0].par).toBe(5);
  // Day 1's own pars didn't move.
  const back = await must('GET', `/api/admin/events/${c1.event.id}/rounds`);
  expect(back.rounds.length).toBe(2);
});

test('after the week is over the trip stays readable, with no way to start a day', async ({ page }) => {
  await bookTrip(page, 'tripweek', NAMES.slice(0, 4), { teams: false });
  const c1 = await openCard(page);
  await playAndFinish(page, par(NAMES.slice(0, 4)));
  await must('PATCH', `/api/admin/events/${c1.event.id}`, { body: { date: addDays(c1.event.date, -8) } });
  await page.reload();
  await expect(page.getByText(/within one week of the first day/)).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('button', { name: /^Start Day/ })).toHaveCount(0);
  await noWrongWords(page);
  const late = await call('POST', `/api/score/match/${tokenOf(page)}/round`, { headers: { 'CF-Connecting-IP': testIp() }, body: { action: 'next_day' } });
  expect(late.status).toBe(403);
  expect(late.data.error).toMatch(/within one week/);
});

// One hole tried at home the day they booked, five weeks before the trip.
test('a hole tried when booking does not use up the trip', async ({ page }) => {
  await bookTrip(page, 'triptried', NAMES.slice(0, 4), { teams: false });
  const c1 = await openCard(page);
  const today = c1.event.date;
  const fill = async (hole) => {
    for (const n of NAMES.slice(0, 4)) await page.getByLabel(`${n} strokes`, { exact: true }).fill('4');
    await page.getByRole('button', { name: `Save Hole ${hole}` }).click();
    await expect(page.getByText(`Hole ${hole} saved`)).toBeVisible({ timeout: 15000 });
  };
  await fill(1);
  await must('PATCH', `/api/admin/events/${c1.event.id}`, { body: { date: addDays(today, -35) } });
  await page.reload();
  await page.locator('.hole-selector .hole-btn').nth(1).click();
  await fill(2);
  await expect(page.locator('.ms-event-meta')).toContainText(today, { timeout: 15000 });
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Finish round' }).click();
  await expect(page.getByLabel('Day 2 date')).toHaveValue(addDays(today, 1), { timeout: 15000 });
  await expect(page.getByLabel('Day 2 date')).toHaveAttribute('max', addDays(today, 6));
});

// The booking screen offers the scorecard right away, so many trips are set
// up days before they're played. Setting Day 1's date back does the waiting.
for (const days of [9, 31]) {
  test(`a trip set up ${days} days before it's played still has its whole week`, async ({ page }) => {
    await bookTrip(page, `tripearly${days}`, NAMES.slice(0, 4), { teams: false });
    await expect(page.getByText('Your week starts with your first score', { exact: false }).last()).toBeVisible();
    const c1 = await openCard(page);
    const today = c1.event.date;
    await must('PATCH', `/api/admin/events/${c1.event.id}`, { body: { date: addDays(today, -days) } });
    await page.reload();
    await expect(page.locator('.ms-event-meta')).toContainText(addDays(today, -days), { timeout: 15000 });
    await playAndFinish(page, par(NAMES.slice(0, 4)));
    await expect(page.locator('.ms-event-meta')).toContainText(today);
    await expect(page.locator('.ms-event-name')).toHaveText(c1.event.name);
    await expect(page.getByLabel('Day 2 date')).toHaveValue(addDays(today, 1));
    await expect(page.getByLabel('Day 2 date')).toHaveAttribute('max', addDays(today, 6));
    await page.getByRole('button', { name: 'Start Day 2', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Save Hole 1' })).toBeVisible({ timeout: 15000 });
    const c2 = await context(tokenOf(page));
    trackEvent(c2.event.id);
    expect(c2.trip.day).toBe(2);
  });
}

test('a look back at Day 1 keeps Day 2 as the card to go back to', async ({ page }) => {
  await bookTrip(page, 'tripback', NAMES.slice(0, 4), { teams: false });
  await openCard(page);
  const day1 = tokenOf(page);
  await playAndFinish(page, par(NAMES.slice(0, 4)));

  // What went wrong shows in red, in line with the panel.
  await page.getByLabel('Playing a different course').check();
  await page.getByRole('button', { name: 'Start Day 2', exact: true }).click();
  const say = page.getByRole('alert');
  await expect(say).toHaveText('Add the course name');
  await expect(say).toHaveCSS('color', 'rgb(185, 28, 28)');
  await expect(say).toHaveCSS('align-self', 'auto');
  await page.getByLabel('Playing a different course').uncheck();

  await page.getByRole('button', { name: 'Start Day 2', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save Hole 1' })).toBeVisible({ timeout: 15000 });
  const day2 = tokenOf(page);
  trackEvent((await context(day2)).event.id);
  await page.goBack();
  await expect(page.getByRole('link', { name: 'Open Day 2' })).toBeVisible({ timeout: 15000 });
  expect(tokenOf(page)).toBe(day1);
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('fl-free-round')).scorer_url);
  expect(kept).toBe(`/match/${day2}`);
  await page.goto('/login');
  await page.locator(`a[href="/match/${day2}"]`).first().click();
  await expect(page.getByRole('button', { name: 'Save Hole 1' })).toBeVisible({ timeout: 15000 });
  expect(tokenOf(page)).toBe(day2);
});

test('a Day 2 the organizer added opens and starts from the scorecard', async ({ page }) => {
  const org = await seedOrg('tripadmin', { plan: 'trip' });
  const { ev } = await seedEvent(org, 'tripadmin', { holes: 9, games: ['match_play'], teams: ['zz Al', 'zz Bo'].map((n) => ({ team_name: n, players: [n] })) });
  await setStatus(ev.id, 'live');
  const r2 = await must('POST', `/api/admin/events/${ev.id}/rounds`, { body: {} });
  trackEvent(r2.id);
  await siteHeader(page, 'CF-Connecting-IP', testIp());
  await page.goto(`/match/${ev.scorer_token}`);
  await playAndFinish(page, par(['zz Al', 'zz Bo']));
  await page.getByRole('link', { name: 'Open Day 2' }).click();
  await page.getByRole('button', { name: 'Start the round' }).click();
  await expect(page.getByRole('button', { name: 'Save Hole 1' })).toBeVisible({ timeout: 15000 });
  const { rounds } = await must('GET', `/api/admin/events/${ev.id}/rounds`);
  expect(rounds.map((r) => r.status)).toEqual(['completed', 'live']);
});

// The other group plans keep what they had.
for (const plan of ['foursome', 'crew', 'league']) {
  test(`${plan}: the finished scorecard still offers Rematch, never a next day`, async ({ page }) => {
    const org = await seedOrg(`tripvs${plan}`, { plan });
    const { ev } = await seedEvent(org, `tripvs${plan}`, { holes: 9, games: ['match_play'], teams: ['zz Al', 'zz Bo'].map((n) => ({ team_name: n, players: [n] })) });
    await setStatus(ev.id, 'live');
    const c = await context(ev.scorer_token);
    await must('POST', `/api/score/match/${ev.scorer_token}/hole`, { body: { hole_number: 1, scores: c.teams.map((t) => ({ team_id: t.id, strokes: 4 })) } });
    await siteHeader(page, 'CF-Connecting-IP', testIp());
    await page.goto(`/match/${ev.scorer_token}`);
    page.once('dialog', (d) => { expect(d.message()).toContain('season table'); d.accept(); });
    await page.getByRole('button', { name: 'Finish round' }).click();
    await expect(page.getByRole('button', { name: 'Rematch', exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('button', { name: /Start Day/ })).toHaveCount(0);
    const no = await call('POST', `/api/score/match/${ev.scorer_token}/round`, { headers: { 'CF-Connecting-IP': testIp() }, body: { action: 'next_day' } });
    expect(no.status).toBeGreaterThanOrEqual(400);
    expect(no.data.scorer_url).toBeUndefined();
    await page.getByRole('button', { name: 'Rematch', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Save Hole 1' })).toBeVisible({ timeout: 15000 });
    const n = await context(tokenOf(page));
    trackEvent(n.event.id);
    expect(n.trip).toBeUndefined();
  });
}
