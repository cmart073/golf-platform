// Games Guy: each game played on the real screens, made-up data, local server only.
// Every check is the RIGHT answer, so a test that fails shows a scoring or setup fault.
// GG09 and GG10 (partners) wait for FL-79: two against two isn't built yet.
import { test, expect } from '@playwright/test';
import { RUN, testIp, checkServer, seedOrg, must, call, trackEvent, cleanup, siteHeader, tapScores, onHole } from './helpers.mjs';

test.beforeAll(checkServer);
test.afterAll(cleanup);
test.setTimeout(120000);
const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];
const SI = [7, 3, 15, 1, 11, 5, 17, 9, 13, 8, 4, 16, 2, 12, 6, 18, 10, 14];
let n = 0;
const say = (...x) => console.log('GG', test.info().title.slice(0, 4), ...x);

async function event(org, { holes = 18, games, teams, hcp = false, extra = {}, starts }) {
  const course = await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name: `zz-gg ${RUN} ${++n}`, pars: Object.fromEntries(PARS.slice(0, holes).map((p, i) => [i + 1, p])), hcp_index: Object.fromEntries(SI.slice(0, holes).map((p, i) => [i + 1, p])), holes, force_new: true } });
  const slug = `zz-gg-${RUN}-${n}`;
  const ev = await must('POST', `/owner/api/orgs/${org.id}/events`, { body: { name: `zz-gg ${n}`, slug, holes, course_id: course.id || course.course.id, enabled_games: games, scoring_mode: 'single', use_handicaps: hcp, team_size: 1, ...extra } });
  trackEvent(ev.id);
  ev.board = `/o/${org.slug}/e/${slug}`;
  ev.teams = [];
  for (const [i, [name, strokes]] of teams.entries()) ev.teams.push(await must('POST', `/owner/api/events/${ev.id}/teams`, { body: { team_name: name, players: [name], handicap_strokes: strokes || 0, ...(starts ? { starting_hole: starts[i] } : {}) } }));
  await must('POST', `/owner/api/events/${ev.id}/status`, { body: { status: 'live' } });
  return ev;
}
const save = (tok, teams, h, row) => must('POST', `/api/score/match/${tok}/hole`, { body: { hole_number: h, scores: teams.map((t) => ({ team_id: t.id, strokes: row[t.team_name] })) } });
const strip = (page) => page.locator('button.sc-strip');
async function standings(page) { await strip(page).click(); const t = (await page.locator('.ms-standings').innerText()).replace(/\s+/g, ' '); say('card:', t); return t; }

// A tap in the 0.4 s after the card turns by itself is ignored on purpose, so wait like a person would.
async function tapHole(page, h, scores) { await expect(onHole(page, h)).toBeVisible(); await page.waitForTimeout(600); await tapScores(page, h, scores); }

async function startFree(page, names, { strokes, skins } = {}) {
  await siteHeader(page, 'CF-Connecting-IP', testIp());
  await page.goto('/start');
  await page.getByLabel('You', { exact: true }).fill(names[0]);
  await page.getByLabel('Your buddy', { exact: true }).fill(names[1]);
  for (let i = 2; i < names.length; i++) { await page.getByRole('button', { name: 'Add a player' }).click(); await page.locator(`#p${i}`).fill(names[i]); }
  if (skins != null) await page.getByLabel(/Play skins too/).setChecked(skins);
  if (strokes) { await page.getByText('Course, holes, strokes and group name').click(); await page.getByText('Other', { exact: true }).last().click(); await page.locator('#strokes-n').selectOption(String(strokes)); await page.locator('#strokes-to').selectOption({ label: names[1] }); }
}

test('GG01 Free, one stroke to Dave, both par all 18: Dave wins one hole, 17 halved', async ({ page }) => {
  await startFree(page, ['Mike', 'Dave'], { strokes: 1, skins: true });
  await page.getByRole('button', { name: 'Start our round' }).click();
  const link = await page.getByRole('link', { name: 'Open the scorecard' }).getAttribute('href');
  await page.goto(link);
  for (let h = 1; h <= 18; h++) {
    await tapHole(page, h, { Mike: PARS[h - 1], Dave: PARS[h - 1] });
    if (h < 18) await expect(onHole(page, h + 1)).toBeVisible();
  }
  const card = await standings(page);
  const ctx = await must('GET', `/api/score/match/${link.split('/').pop()}/context`);
  await page.goto(ctx.links.leaderboard_url);
  await expect(page.getByText('Side Games')).toBeVisible();
  const board = (await page.locator('main, .page-shell').first().innerText()).replace(/\s+/g, ' ');
  say('board:', board.slice(board.indexOf('Side Games'), board.indexOf('Side Games') + 220));
  expect.soft(card).toContain('Dave 9.5 holes won');
  expect.soft(board).toMatch(/Match Play T?1\. Dave 9\.5 holes won/);
});

test('GG02 hole handicaps saved, 2 strokes: scorecard and leaderboard agree', async ({ page }) => {
  const org = await seedOrg('gg2', { plan: 'foursome' });
  const ev = await event(org, { games: ['match_play', 'skins'], hcp: true, teams: [['Mike'], ['Dave', 2]] });
  const M = [...PARS], D = [...PARS];
  [1, 5, 8, 10, 14].forEach((h) => { D[h - 1]++; }); [3, 11, 17].forEach((h) => { M[h - 1]++; });
  for (let h = 1; h <= 18; h++) await save(ev.scorer_token, ev.teams, h, { Mike: M[h - 1], Dave: D[h - 1] });
  await page.goto(`/match/${ev.scorer_token}`);
  const card = await standings(page);
  await page.goto(ev.board);
  await expect(page.getByText('Side Games')).toBeVisible();
  const board = (await page.locator('.page-shell').first().innerText()).replace(/\s+/g, ' ');
  say('board:', board.slice(board.indexOf('Side Games'), board.indexOf('Side Games') + 260));
  expect.soft(card).toContain('Dave 9 holes won');
  expect.soft(board).toContain('Dave 9 holes won');
});

test('GG03 Wolf: points show on the scorecard and the leaderboard', async ({ page }) => {
  const org = await seedOrg('gg3', { plan: 'foursome' });
  const ev = await event(org, { games: ['stroke_play', 'wolf'], teams: [['Zed'], ['Amy'], ['Bob'], ['Cal']] });
  await page.goto(`/match/${ev.scorer_token}`);
  await expect(page.locator('.sc-entry').getByText(/is the wolf$/).first()).toBeVisible();
  say('hole 1 wolf (Zed was typed first):', await page.locator('.sc-entry').getByText(/is the wolf$/).first().innerText());
  await tapScores(page, 1, { Amy: 3, Bob: 4, Cal: 4, Zed: 4 });
  await page.locator('.ms-bbb-card').filter({ hasText: 'Wolf' }).getByRole('button', { name: 'Bob' }).click();
  await expect.poll(async () => (await must('GET', `/api/score/match/${ev.scorer_token}/context`)).wolf_picks.length).toBe(1);
  const card = await standings(page);
  await page.goto(ev.board);
  await expect(page.getByText('Side Games')).toBeVisible();
  const board = (await page.locator('.page-shell').first().innerText()).replace(/\s+/g, ' ');
  say('board:', board.slice(board.indexOf('Side Games'), board.indexOf('Side Games') + 260));
  expect.soft(card, 'the scorecard shows wolf points').toMatch(/Wolf/);
  expect.soft(board, 'Amy and Bob won the hole').not.toMatch(/Wolf T1\. \w+ 0 pts/);
});

test('GG04 Nine Points, four players 3 4 5 6: not all level on the scorecard', async ({ page }) => {
  const org = await seedOrg('gg4', { plan: 'foursome' });
  const ev = await event(org, { games: ['stroke_play', 'nine_points'], teams: [['Ann'], ['Ben'], ['Cat'], ['Dan']] });
  await page.goto(`/match/${ev.scorer_token}`);
  await tapScores(page, 1, { Ann: 3, Ben: 4, Cat: 5, Dan: 6 });
  const card = await standings(page);
  await page.goto(ev.board);
  await expect(page.getByText('Side Games')).toBeVisible();
  const board = (await page.locator('.page-shell').first().innerText()).replace(/\s+/g, ' ');
  say('board:', board.slice(board.indexOf('Side Games'), board.indexOf('Side Games') + 300));
  expect.soft(card).toMatch(/Ann 5 pts.*Ben 3 pts.*Cat 1 pts.*Dan 0 pts/);
});

test('GG05 Nassau press: front not offered on 12, and each press has its own line', async ({ page }) => {
  const org = await seedOrg('gg5', { plan: 'foursome' });
  const ev = await event(org, { games: ['match_play', 'nassau'], teams: [['Mike'], ['Dave']] });
  for (let h = 1; h <= 11; h++) await save(ev.scorer_token, ev.teams, h, { Mike: 4, Dave: h === 2 || h === 3 ? 3 : 4 });
  await page.goto(`/match/${ev.scorer_token}`);
  await expect(onHole(page, 12)).toBeVisible();
  const press = page.locator('.ms-bbb-card').filter({ hasText: 'Press' });
  say('press choices on 12:', (await press.innerText()).replace(/\s+/g, ' '));
  const late = await press.getByRole('button', { name: 'Press Front 9' }).count();
  await press.getByRole('button', { name: 'Press Back 9' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Mike' }).click();
  await page.getByRole('button', { name: 'Press from hole 12' }).click();
  await expect(page.getByText(/Mike pressed Back 9 from hole 12/).first()).toBeVisible();
  await tapScores(page, 12, { Mike: 3, Dave: 4 });
  const card = await standings(page);
  await page.goto(ev.board);
  await expect(page.getByText('Side Games')).toBeVisible();
  const board = (await page.locator('.page-shell').first().innerText()).replace(/\s+/g, ' ');
  say('board:', board.slice(board.indexOf('Side Games'), board.indexOf('Side Games') + 300));
  expect.soft(late, 'no front 9 press once the front is over').toBe(0);
  expect.soft(card, 'press result on the card').toMatch(/press/i);
  expect.soft(board, 'press result on the board').toMatch(/press/i);
});

test('GG06 match play results page: the match winner is first', async ({ page }) => {
  const org = await seedOrg('gg6', { plan: 'foursome' });
  const ev = await event(org, { games: ['match_play'], teams: [['Ann'], ['Ben']] });
  for (let h = 1; h <= 18; h++) await save(ev.scorer_token, ev.teams, h, { Ann: h < 3 ? PARS[h - 1] - 1 : h === 3 ? 7 : PARS[h - 1], Ben: PARS[h - 1] });
  await must('POST', `/api/score/match/${ev.scorer_token}/round`, { body: { action: 'finish' } });
  await page.goto(`${ev.board}/results`);
  await expect(page.getByText('Ann').first()).toBeVisible();
  const t = (await page.locator('.rr-page').innerText()).replace(/\s+/g, ' ');
  say('results:', t.slice(0, 420));
  expect.soft(t.indexOf('Ann'), 'Ann won the match').toBeLessThan(t.indexOf('Ben'));
});

test('GG07 skins riding still shows after a player leaves', async ({ page }) => {
  const org = await seedOrg('gg7', { plan: 'foursome' });
  const ev = await event(org, { games: ['stroke_play', 'skins'], teams: [['Ann'], ['Ben'], ['Cat']] });
  for (const h of [1, 2]) await save(ev.scorer_token, ev.teams, h, { Ann: 3, Ben: 4, Cat: 4 });
  for (const h of [3, 4, 5]) await save(ev.scorer_token, ev.teams.filter((t) => t.team_name !== 'Cat'), h, { Ann: 4, Ben: 4 });
  await page.goto(`/match/${ev.scorer_token}`);
  await expect(strip(page)).toBeVisible();
  say('opens on', await page.locator('.sc-entry .sc-hole').first().innerText().catch(() => '?'), '| strip:', await strip(page).innerText());
  await expect.soft(strip(page)).toContainText('4 skins');
});

test('GG08 9-hole Nassau: one match, not the same result twice', async ({ page }) => {
  const org = await seedOrg('gg8', { plan: 'foursome' });
  const ev = await event(org, { holes: 9, games: ['match_play', 'nassau'], teams: [['Ann'], ['Ben']] });
  for (let h = 1; h <= 9; h++) await save(ev.scorer_token, ev.teams, h, { Ann: PARS[h - 1], Ben: PARS[h - 1] + (h === 1 ? 1 : 0) });
  await page.goto(`/match/${ev.scorer_token}`);
  await page.getByRole('button', { name: 'Set values' }).click();
  await page.getByLabel(/Nassau/).fill('5');
  await page.locator('.pt-stakes').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('points-tally').first()).toBeVisible();
  const t = (await page.getByTestId('tally-card').innerText()).replace(/\s+/g, ' ');
  say('tally:', t.slice(0, 260));
  await standings(page);
  expect.soft(t, 'Ann 1 up over 9 holes at 5 a match').toContain('+5');
});

test.fixme('GG09 four golfers on the first tee who want 2 against 2', async ({ page }) => {
  await startFree(page, ['Ann', 'Ben', 'Cat', 'Dan']);
  const t = (await page.locator('form.s-form').innerText()).replace(/\s+/g, ' ');
  say('start form:', t);
  await page.screenshot({ path: 'test-results/gg09-start.png', fullPage: true });
  expect.soft(t, 'a way to play as partners').toMatch(/partner|2 (v|against)|teams/i);
});

test.fixme('GG10 the group organizer sets up games in the wizard', async ({ page }) => {
  const org = await seedOrg('gg10', { plan: 'foursome' });
  const as = `zz-smoke-gg-${RUN}@example.com`;
  await must('POST', '/owner/api/members', { body: { org_id: org.id, email: as } });
  await siteHeader(page, 'x-dev-email', as);
  await page.goto('/manage/wizard');
  await expect(page.getByText('What are you running?')).toBeVisible();
  const t = (await page.locator('.wiz-section').innerText()).replace(/\s+/g, ' ');
  say('wizard types:', t);
  await page.screenshot({ path: 'test-results/gg10-types.png', fullPage: true });
  const names = (await page.locator('.wiz-preset-group').allInnerTexts()).join(' ');
  expect.soft(names, 'a partners match in the list').toMatch(/2 v|two against two|partners match|best ball match/i);
});

test('GG11 shotgun skins: the public board counts in the order played', async ({ page }) => {
  const org = await seedOrg('gg11');
  const ev = await event(org, { games: ['stroke_play', 'skins'], teams: [['Reds'], ['Blues']], starts: [16, 17], extra: { start_type: 'shotgun', team_size: 4 } });
  for (let h = 1; h <= 18; h++) await save(ev.scorer_token, ev.teams, h, { Reds: PARS[h - 1] + (h === 1 ? 1 : 0), Blues: PARS[h - 1] });
  await page.goto(ev.board);
  await expect(page.getByText('Side Games')).toBeVisible();
  const board = (await page.locator('.page-shell').first().innerText()).replace(/\s+/g, ' ');
  say('board:', board.slice(board.indexOf('Side Games'), board.indexOf('Side Games') + 260));
  expect.soft(board, '16, 17, 18 tied, then Blues win 1 for four skins').toContain('Blues 4 skins');
});

test('GG12 CONTROL no strokes, three players: match play and skins right everywhere', async ({ page }) => {
  await startFree(page, ['Ann', 'Ben', 'Cat'], { skins: true });
  await page.getByRole('button', { name: 'Start our round' }).click();
  const link = await page.getByRole('link', { name: 'Open the scorecard' }).getAttribute('href');
  await page.goto(link);
  await tapHole(page, 1, { Ann: 3, Ben: 4, Cat: 4 });
  await tapHole(page, 2, { Ann: 4, Ben: 4, Cat: 5 });
  await tapHole(page, 3, { Ann: 3, Ben: 2, Cat: 3 });
  const card = await standings(page);
  expect(card).toContain('Ann 1.5 holes won'); expect(card).toContain('Ben 1.5 holes won');
  expect(card).toMatch(/Ben 2 🏆.*Ann 1 🏆/);
  // Ann's 1 was really a 4: fix it, and the board follows. Then Undo.
  await page.locator('#sc-full').getByText('1', { exact: true }).first().click();
  await tapHole(page, 1, { Ann: 4 });
  const fixed = (await page.locator('.ms-standings').innerText()).replace(/\s+/g, ' ');
  say('after the fix:', fixed);
  expect(fixed).toMatch(/Ben 3 🏆/); // 1 and 2 tied, then Ben takes three
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.ms-standings')).toContainText(/Ann\s*1 🏆/);
});
