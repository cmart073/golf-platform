// Games Guy, partner games (Jan 1, 2027), FL-79. Every check is the right answer,
// so a failing test is a fault. Made-up data, local only.
import { test, expect } from '@playwright/test';
import { RUN, testIp, checkServer, call, seedOrg, must, setStatus, siteHeader, trackEvent, cleanup, onHole, tapScores } from './helpers.mjs';
test.use({ actionTimeout: 15000 }); test.beforeAll(checkServer); test.afterAll(cleanup); test.setTimeout(120000);
test.beforeEach(async ({ page }) => { await siteHeader(page, 'CF-Connecting-IP', testIp()); });
const SWITCH = true;
const P = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5]; let n = 0;
const flat = async (l) => (await l.innerText()).replace(/\s+/g, ' '); const say = (t, x) => console.log(`\n[${t}] ${x}`);
const ctx = (t) => must('GET', `/api/score/match/${t}/context`); const tokenOf = (page) => /\/match\/([^/?#]+)/.exec(page.url())?.[1];
const chip = (page, group, name) => page.getByRole('group', { name: group, exact: true }).getByText(name, { exact: true }).click();
const line = (page) => page.getByTestId('match-line'); const hole = (page, h) => page.locator(`.sc-card th[data-hole="${h}"] button`).click();
const sidesOn = (c) => c.bet_config?.partners?.sides?.[0]?.map((s) => s.map((id) => c.teams.find((t) => t.id === id)?.team_name).sort().join());
async function round({ plan = 'crew', names = ['Mike', 'Dave', 'Tom', 'Joe'], sides = null, switching = false, games = ['match_play'], strokes = {}, holes = 9, start = null } = {}) {
  n += 1; const tag = `gp${test.info().workerIndex}x${n}`; const org = await seedOrg(tag, { plan });
  const course = await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name: `Oak ${tag} ${RUN}`, holes, pars: Object.fromEntries(P.slice(0, holes).map((p, i) => [i + 1, p])), force_new: true } });
  const ev = await must('POST', `/owner/api/orgs/${org.id}/events`, { body: { name: `zz-smoke ${tag}`, slug: `zz-smoke-${tag}-${RUN}`, holes, course_id: course.id || course.course?.id, enabled_games: games, scoring_mode: 'single', team_size: 1, use_handicaps: true, ...(start ? { shotgun_start: true, start_type: 'shotgun' } : {}) } });
  trackEvent(ev.id); const ids = {}; for (const p of names) ids[p] = (await must('POST', `/owner/api/events/${ev.id}/teams`, { body: { team_name: p, players: [p], handicap_strokes: strokes[p] || 0, ...(start ? { starting_hole: start } : {}) } })).id;
  await setStatus(ev.id, 'live'); const token = ev.scorer_token;
  if (sides) await must('PUT', `/api/score/match/${token}/partners`, { body: { sides: sides.map((s) => s.map((p) => ids[p])), ...(switching ? { switching: true } : {}) } });
  return { org, ev, token, ids, card: `/match/${token}`, board: `/o/${org.slug}/e/${ev.slug}`, save: (h, row) => save(token, ids, h, row) };
}
const save = (token, ids, h, row) => must('POST', `/api/score/match/${token}/hole`, { body: { hole_number: h, scores: Object.entries(row).map(([p, v]) => ({ team_id: ids[p], strokes: v })) } });
const finish = async (page) => { let asked = ''; page.once('dialog', (d) => { asked = d.message(); d.accept(); }); await page.getByRole('button', { name: 'Finish round' }).click(); await expect(page.getByText('Round complete')).toBeVisible({ timeout: 15000 }); say('FINISH ASKS', asked); return asked; };
async function everywhere(page, board, words) { await page.waitForTimeout(6000); for (const p of ['', '/results', '/tv']) { await page.goto(board + p); await page.waitForTimeout(1500); say(`PAGE ${p || 'board'}`, (await flat(page.locator('body'))).slice(0, 700)); await expect(page.locator('body'), p).toContainText(words); } await page.goto(`/embed${board}`); await expect(page.locator('body'), 'embed').toContainText(words); }

test('GP1 free start: two pairs and strokes, skins beside it', async ({ page }) => {
  await page.goto('/start'); for (let i = 2; i < 4; i++) await page.getByRole('button', { name: 'Add a player' }).click(); for (const [i, p] of ['Mike', 'Dave', 'Tom', 'Joe'].entries()) await page.getByLabel(['You', 'Your buddy'][i] || `Player ${i + 1} (optional)`, { exact: true }).fill(p);
  say('START each', await flat(page.locator('main'))); await chip(page, 'Who plays whom?', '2 v 2'); await page.getByLabel(/Play skins too/).check(); await page.getByLabel('Joe', { exact: true }).fill('18'); say('START 2v2', await flat(page.locator('main')));
  await page.getByRole('button', { name: 'Start our round' }).click(); await page.getByRole('link', { name: 'Open the scorecard' }).click(); await expect(onHole(page, 1)).toBeVisible(); const c = await ctx(tokenOf(page)); trackEvent(c.event.id);
  await tapScores(page, 1, { Mike: 4, Dave: 5, Tom: 5, Joe: 4 }); await expect(line(page)).toHaveText('Tom & Joe 1 up, 17 to play'); say('CARD', (await flat(page.locator('body'))).slice(0, 1500)); // Joe's 4 is net 3
});
test('GP2 front door after stroke play: 2 v 2 match play, rain after five', async ({ page }) => {
  const old = await round({ games: ['stroke_play'] }); await old.save(1, { Mike: 4, Dave: 5, Tom: 5, Joe: 5 }); await setStatus(old.ev.id, 'completed'); await page.goto(`/group/${old.token}/start`);
  await page.getByRole('button', { name: 'Match play', exact: true }).click(); await page.getByRole('group', { name: 'Who plays whom' }).getByRole('button', { name: '2 v 2', exact: true }).click(); say('FRONT DOOR', await flat(page.locator('body')));
  await page.getByRole('group', { name: 'Who plays together' }).getByRole('button').filter({ hasText: /Mike & Dave|Dave & Mike/ }).click(); await page.getByRole('button', { name: 'Start our round' }).click(); await expect.poll(() => tokenOf(page), { timeout: 15000 }).toBeTruthy(); const t = tokenOf(page), c = await ctx(t); trackEvent(c.event.id); const ids = Object.fromEntries(c.teams.map((x) => [x.team_name, x.id])); say('GAMES', c.event.enabled_games.join()); expect(sidesOn(c).sort()).toEqual(['Dave,Mike', 'Joe,Tom']);
  for (let h = 1; h <= 5; h++) await save(t, ids, h, { Mike: P[h - 1] + (h % 2 ? 3 : 0), Dave: P[h - 1] + (h % 2 ? 0 : 3), Tom: P[h - 1] + (h < 2 ? 1 : 0), Joe: P[h - 1] + 1 }); // Mike & Dave win hole 1, rest level; Tom has the lowest round
  await page.reload(); await hole(page, 5); await expect(line(page)).toHaveText(/(Mike & Dave|Dave & Mike) 1 up, \d+ to play/); await finish(page); await page.goto(`/group/${t}`); await expect(page.locator('body')).toContainText(/(Mike & Dave|Dave & Mike) won/); say('GROUP PAGE', (await flat(page.locator('body'))).slice(0, 900));
  await everywhere(page, c.links.leaderboard_url.replace(/^https?:\/\/[^/]+/, ''), /(Mike & Dave|Dave & Mike) won 1 up after 5 holes/);
});
test('GP3 one against two in a Nassau with a value, and the one alone presses', async ({ page }) => {
  const g = await round({ names: ['Mike', 'Dave', 'Tom'], sides: [['Mike'], ['Dave', 'Tom']], games: ['nassau', 'skins'], holes: 18, strokes: { Dave: 8, Tom: 4 } }); await must('PUT', `/api/score/match/${g.token}/stakes`, { body: { values: { nassau: 5 }, unit: '$' } });
  await page.goto(g.card); await expect(page.locator('.sc-side')).toHaveText(['Mike, alone', 'Dave & Tom']); await expect(page.getByText('Mike plays each of them for $5, so Mike can win or lose $10 on each bet.').first()).toBeVisible();
  await tapScores(page, 1, { Mike: 5, Dave: 5, Tom: 4 }); await expect(line(page)).toContainText('Overall: Dave & Tom 1 up, 17 to play'); await hole(page, 2);
  await page.getByRole('button', { name: 'Press Overall' }).click(); const sheet = page.getByRole('dialog', { name: "Who's pressing?" }); say('PRESS', await flat(sheet)); await sheet.getByRole('button', { name: 'Mike' }).click(); await sheet.getByRole('button', { name: 'Press from hole 2' }).click(); await expect(sheet).toHaveCount(0);
  for (let h = 2; h <= 18; h++) await g.save(h, { Mike: P[h - 1] - (h === 3 || h === 12 || h === 16 ? 1 : 0), Dave: P[h - 1] + 2, Tom: P[h - 1] + 1 }); await page.reload(); await expect(page.getByRole('button', { name: 'Finish round' })).toBeVisible(); await finish(page); const c = await ctx(g.token); say('TALLY', JSON.stringify(c.tally.balances.map((b) => [b.team_name, b.amount]))); // Mike wins all of them: four bets, twice
  expect(Object.fromEntries(c.tally.balances.map((b) => [b.team_name, b.amount]))).toEqual({ Mike: 4000, Dave: -2000, Tom: -2000 }); await everywhere(page, g.board, 'Mike won');
});
test('GP4 Dave goes home, both on the other side pick one up, dark on the eighth', async ({ page }) => {
  const g = await round({ sides: [['Mike', 'Dave'], ['Tom', 'Joe']], games: ['match_play', 'skins'] }); for (let h = 1; h <= 7; h++) await g.save(h, { Mike: P[h - 1], ...(h < 5 ? { Dave: P[h - 1] + 1 } : {}), ...(h === 3 ? {} : { Tom: P[h - 1], Joe: P[h - 1] + 1 }) }); await g.save(8, { Mike: 4 });
  await page.goto(g.card); await hole(page, 7); say('CARD 7', (await flat(page.locator('body'))).slice(0, 1600)); await expect(page.getByText('Dave has no score here. Mike plays alone, and Dave’s points still count.')).toBeVisible(); await expect(line(page)).toContainText('All square, holes 3, 8 and 9 open');
  const asked = await finish(page); expect(asked).toMatch(/Hole 3 has no score for Tom and Joe. It counts as lost in the match. Hole 8 has no score for Tom and Joe. It counts as lost in the match/); await everywhere(page, g.board, 'Mike & Dave won 2 and 1');
});
test('GP5 the free plan: a Nassau with sides and switching are said in plain words', async ({ page }) => {
  const g = await round({ plan: 'group_free', names: ['Mike', 'Dave', 'Tom', 'Joe'], games: ['match_play'] }); await page.goto(g.card); await page.getByRole('button', { name: 'Play 2 v 2' }).click(); const s = page.getByRole('dialog', { name: 'Who plays whom' }); await s.getByRole('button', { name: '2 v 2', exact: true }).click(); say('FREE SHEET', await flat(s)); await s.getByRole('button', { name: 'Save' }).click(); await expect(page.locator('.sc-side')).toHaveCount(2);
});
if (SWITCH) test('GP6 switching off the tenth with strokes: sides on 10, 16 and 4, rain after hole 17', async ({ page }) => {
  const g = await round({ sides: [['Mike', 'Dave'], ['Tom', 'Joe']], switching: true, holes: 18, start: 10, strokes: { Dave: 9, Joe: 18 } }); await page.goto(g.card); await expect(page.locator('.sc-side').first()).toBeVisible(); say('OPENS ON', await flat(page.locator('.sc-hole').first())); await hole(page, 10); await expect(page.locator('.sc-side')).toHaveText(['Mike & Dave', 'Tom & Joe']); say('CARD 10', (await flat(page.locator('body'))).slice(0, 1500));
  for (let h = 10; h <= 17; h++) await g.save(h, { Mike: P[h - 1] - (h === 10 || h === 11 ? 2 : 0), Dave: P[h - 1] + 3, Tom: P[h - 1] - (h === 16 ? 2 : 0), Joe: P[h - 1] + 4 }); // 10 to 15: Mike & Dave 2 up. 16, 17: Mike & Tom 2 up
  await page.reload(); await hole(page, 16); await expect(page.locator('.sc-turn')).toContainText('Mike & Tom v Dave & Joe'); await expect(line(page)).toHaveText('Mike & Tom 2 up, 4 to play'); await hole(page, 4); await expect(page.locator('.sc-side')).toHaveText(['Mike & Joe', 'Dave & Tom']); say('CARD 4', (await flat(page.locator('body'))).slice(0, 1300));
  await finish(page); await page.waitForTimeout(6000); for (const p of ['', '/results', '/tv']) { await page.goto(g.board + p); await expect(page.getByTestId('side-result').first()).toBeVisible(); say(`BOX ${p || 'board'}`, await flat(page.getByTestId('side-result').first().locator('b'))); await expect.soft(page.getByTestId('side-result').first().locator('b'), p).toContainText('Mike won 2 of 2 matches'); } await page.goto(g.card); await expect(page.getByTestId('side-result').first()).toBeVisible(); say('BOX card', await flat(page.getByTestId('side-result').first().locator('b'))); await expect.soft(page.getByTestId('side-result').first().locator('b')).toContainText('Mike won 2 of 2 matches'); await expect(page.locator('body')).not.toContainText('undefined'); await page.goto(`/group/${g.token}`); await expect(page.locator('body')).toContainText('Mike won');
});
if (SWITCH) test('GP7 front door with switching: what it says before the first tee', async ({ page }) => {
  const old = await round({ strokes: { Joe: 10 } }); await old.save(1, { Mike: 4, Dave: 5, Tom: 5, Joe: 5 }); await setStatus(old.ev.id, 'completed'); await page.goto(`/group/${old.token}/start`); await page.getByRole('group', { name: 'Who plays whom' }).getByRole('button', { name: /switch every/ }).click(); say('SWITCH FRONT DOOR', await flat(page.locator('body')));
  await page.getByRole('button', { name: 'Nassau', exact: true }).click(); say('PLUS NASSAU', await flat(page.getByTestId('sides-pick'))); const no = await call('PUT', `/api/score/match/${old.token}/partners`, { body: { sides: null } }); say('FINISHED ROUND', `${no.status} ${no.data.error || ''}`);
});
