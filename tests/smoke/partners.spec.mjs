// FAIR-79: 2 v 2 and 1 v 2 on a phone, the way a group sets one up and plays
// it. Results are what the screen says and what the server saved.
import { test as base, expect } from '@playwright/test';
import { RUN, HOLES, testIp, checkServer, call, seedOrg, must, setStatus, siteHeader, trackEvent, cleanup, watchErrors, unreadable, onHole, tapScores } from './helpers.mjs';
import { Phone } from './weak-signal.mjs';

const test = base.extend({
  page: async ({ page }, use) => {
    await siteHeader(page, 'CF-Connecting-IP', testIp());
    const errs = watchErrors(page, [/net::ERR_/i, /Refused to load the image/i]);
    await use(page);
    errs.check();
  },
});
test.use({ actionTimeout: 15000 });
test.beforeAll(checkServer);
test.afterAll(cleanup);

// The soft lines at the foot of the card are the same on every round.
const OLD = /^(Tap a game to read its rules\.|Need help\? Email|\S+@\S+|Terms|·|Privacy): /;
const FOUR = ['Mike', 'Dave', 'Tom', 'Joe'];
let n = 0;
// A live round on nine par fours. sides: [['Mike','Dave'],['Tom','Joe']] or null.
async function round({ plan = 'crew', names = FOUR, sides = [['Mike', 'Dave'], ['Tom', 'Joe']], games = ['match_play'], strokes = {}, holes = 9, start = null } = {}) {
  n += 1; const tag = `pm${test.info().workerIndex}x${n}`; const org = await seedOrg(tag, { plan });
  const course = await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name: `Pine ${tag} ${RUN}`, holes: HOLES.slice(0, holes), pars: HOLES.slice(0, holes).map((h) => h.par), force_new: true } });
  const ev = await must('POST', `/owner/api/orgs/${org.id}/events`, { body: { name: `zz-smoke ${tag}`, slug: `zz-smoke-${tag}-${RUN}`, holes, course_id: course.id || course.course?.id, enabled_games: games, scoring_mode: 'single', team_size: 1, use_handicaps: true, ...(start ? { start_type: 'shotgun' } : {}) } });
  trackEvent(ev.id); const ids = {};
  for (const p of names) ids[p] = (await must('POST', `/owner/api/events/${ev.id}/teams`, { body: { team_name: p, players: [p], handicap_strokes: strokes[p] || 0, ...(start ? { starting_hole: start } : {}) } })).id;
  await setStatus(ev.id, 'live'); const token = ev.scorer_token;
  if (sides) await must('PUT', `/api/score/match/${token}/partners`, { body: { sides: sides.map((s) => s.map((p) => ids[p])) } });
  return { org, ev, token, ids, card: `/match/${token}`, board: `/o/${org.slug}/e/${ev.slug}`, save: (h, row) => must('POST', `/api/score/match/${token}/hole`, { body: { hole_number: h, scores: Object.entries(row).map(([p, strokes_]) => ({ team_id: ids[p], strokes: strokes_ })) } }) };
}
const context = (token) => must('GET', `/api/score/match/${token}/context`);
const tokenOf = (page) => /\/match\/([^/?#]+)/.exec(page.url())?.[1];
const line = (page) => page.getByTestId('match-line');
const side = (page, name) => page.locator('.sc-side').filter({ hasText: new RegExp(`^${name}$`) });
const chip = (page, group, name) => page.getByRole('group', { name: group, exact: true }).getByText(name, { exact: true }).click();
const tab = (page, group, name) => page.getByRole('group', { name: group, exact: true }).getByRole('button', { name: new RegExp(`^${name}( ✓)?$`) });
const row = (page, name) => page.locator('.ev-row').filter({ has: page.locator('b', { hasText: new RegExp(`^${name}$`) }) });
// Who plays with whom, by name, as the server has it.
const sidesOn = (c) => c.bet_config?.partners?.sides?.[0]?.map((s) => s.map((id) => c.teams.find((t) => t.id === id)?.team_name));
const flat = async (l) => (await l.innerText()).replace(/\s+/g, ' ');
async function finish(page) {
  let asked = ''; page.once('dialog', (d) => { asked = d.message(); d.accept(); });
  await page.getByRole('button', { name: 'Finish round' }).click(); await expect(page.getByText('Round complete')).toBeVisible({ timeout: 15000 });
  return asked;
}
// The board of a round that was on a moment ago is kept for five seconds.
const results = (page, board) => expect(async () => { await page.goto(`${board}/results`); await expect(page.getByTestId('side-result').first()).toContainText('Christopher Vandenberg', { timeout: 2000 }); }).toPass({ timeout: 20000 });
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
async function names(page, list) {
  await page.goto('/start');
  for (let i = 2; i < list.length; i++) await page.getByRole('button', { name: 'Add a player' }).click();
  for (const [i, p] of list.entries()) await page.getByLabel(['You', 'Your buddy'][i] || `Player ${i + 1} (optional)`, { exact: true }).fill(p);
}
// The start page as a group with a booked plan has it. Nothing is booked: the
// test server takes only so many, and partners-screens.test.mjs starts a booked
// round on the real route. What the page sends becomes a round here.
// lost: the first answer never arrives. The same key then gets that same round.
async function booked(page, plan = 'foursome', { lost = false } = {}) {
  const sent = []; let made = null;
  await page.addInitScript((p) => { if (location.pathname === '/start') sessionStorage.setItem('fl-held-start', JSON.stringify({ token: 'zz'.repeat(16), plan: p, until: Date.now() + 3600000 })); }, plan);
  await page.route('**/api/public/start-round', async (r) => {
    const b = r.request().postDataJSON(); sent.push(b); const players = b.players.filter(Boolean);
    if (made) { expect(b.once).toBe(sent[0].once); await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...made, existing: true }) }); return; }
    const g = await round({ plan, names: players, sides: b.sides || null, games: [b.game], holes: b.holes, strokes: Object.fromEntries(b.players.map((x, i) => [x, b.strokes?.[i] || 0])) });
    made = { ok: true, group: 'zz booked', plan, held_until: new Date(Date.now() + 86400000).toISOString(), players, group_code: 'ZZTEST', scorer_url: g.card, leaderboard_url: g.board, ...(b.sides ? { sides: b.sides } : {}) };
    if (lost) await r.abort(); else await r.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(made) });
  });
  return sent;
}
async function begin(page) {
  await page.getByRole('button', { name: 'Start our round' }).click(); await expect(page.getByRole('heading', { name: /on the tee/ })).toBeVisible();
  await page.getByRole('link', { name: 'Open the scorecard' }).click(); await expect(onHole(page, 1)).toBeVisible();
  const c = await context(tokenOf(page)); trackEvent(c.event.id); return c;
}

test('PM0 a Free round stays as it was: no sides on the start page or the card, and the server says no', async ({ page }) => {
  const none = async () => { await expect(page.getByLabel('Match play')).toBeChecked(); await expect(page.getByText('match play counts who wins the most holes outright')).toBeVisible(); await expect(page.getByText(/Who plays whom|2 v 2|1 v 2|Who plays together|Foursome/)).toHaveCount(0); };
  await names(page, ['Mike', 'Dave', 'Tom']); await none(); await page.getByRole('button', { name: 'Add a player' }).click(); await page.getByLabel('Player 4 (optional)', { exact: true }).fill('Joe'); await none();
  const c = await begin(page); expect(c.teams).toHaveLength(4); expect(c.sides_ok).toBe(false); await expect(page.getByRole('button', { name: /Play [12] v 2|Change sides/ })).toHaveCount(0);
  const id = (i) => c.teams[i].id; const no = await call('PUT', `/api/score/match/${tokenOf(page)}/partners`, { body: { sides: [[id(0), id(1)], [id(2), id(3)]] } }); expect(no.status).toBe(403);
  await tapScores(page, 1, { Mike: 4, Dave: 5, Tom: 5, Joe: 5 }); await expect(line(page)).toHaveCount(0); expect(sidesOn(await context(tokenOf(page)))).toBeUndefined();
});

test('PM1 a booked Foursome, 2 v 2: pick the pairs and each golfer\'s strokes, then the card keeps the match', async ({ page }) => {
  const sent = await booked(page); await names(page, FOUR); await chip(page, 'Who plays whom?', '2 v 2');
  await expect(page.getByText('Everyone plays their own ball. The better score of each side counts.')).toBeVisible();
  // Nobody picks for them: no pair is on yet, and Start asks for it.
  const pairs = page.getByRole('group', { name: 'Who plays together?' }); await expect(pairs.getByRole('radio', { checked: true })).toHaveCount(0); await expect(page.getByTestId('dock-sides')).toHaveCount(0);
  await page.getByRole('button', { name: 'Start our round' }).click(); await expect(pairs).toContainText('Pick who plays together.'); await expect(pairs).toBeInViewport(); await expect(page).toHaveURL(/\/start/);
  await chip(page, 'Who plays together?', 'Mike & Tom v Dave & Joe');
  await expect(pairs).not.toContainText('Pick who plays together.'); await expect(page.getByTestId('dock-sides')).toHaveText('Mike & Tom v Dave & Joe');
  await page.getByLabel('Dave', { exact: true }).fill('1'); await page.getByLabel('Joe', { exact: true }).fill('99'); await expect(page.getByLabel('Joe', { exact: true })).toHaveValue('36'); await page.getByLabel('Joe', { exact: true }).fill('');
  // A typo put right keeps the pairs. A golfer less asks again.
  await page.getByLabel('Player 4 (optional)', { exact: true }).fill(''); await expect(page.getByRole('alert')).toContainText('The names changed, so pick who plays together again.');
  await page.getByLabel('Player 4 (optional)', { exact: true }).fill('Joey'); await expect(page.getByRole('group', { name: 'Who plays together?' }).getByText('Mike & Tom v Dave & Joey')).toBeVisible();
  const c = await begin(page); expect(sent).toHaveLength(1); expect([sent[0].held_token, sent[0].sides, sent[0].strokes]).toEqual(['zz'.repeat(16), [['Mike', 'Tom'], ['Dave', 'Joey']], [0, 1, 0, 0]]);
  expect(sidesOn(c)).toEqual([['Mike', 'Tom'], ['Dave', 'Joey']]); expect(Object.fromEntries(c.teams.map((t) => [t.team_name, t.handicap_strokes]))).toEqual({ Mike: 0, Tom: 0, Dave: 1, Joey: 0 });
  await expect(page.locator('.sc-side')).toHaveText(['Mike & Tom', 'Dave & Joey']);
  await tapScores(page, 1, { Mike: 5, Tom: 4, Dave: 6, Joey: 5 }); await expect(line(page)).toHaveText('Mike & Tom 1 up, 17 to play');
});

test('PM2 a booked Foursome, 1 v 2: who plays alone, and what to agree first', async ({ page }) => {
  await booked(page); await names(page, ['Mike', 'Dave', 'Tom']); await chip(page, 'Who plays whom?', '1 v 2'); await chip(page, 'Who plays alone?', 'Dave');
  await expect(page.getByText('Two balls beat one most days. Agree strokes first.')).toBeVisible(); await expect(page.getByText('Type the strokes you agreed. We count the full difference from the lowest.')).toBeVisible();
  const c = await begin(page); expect(sidesOn(c)).toEqual([['Dave'], ['Mike', 'Tom']]);
  await expect(page.locator('.sc-side')).toHaveText(['Dave, alone', 'Mike & Tom']);
  await tapScores(page, 1, { Dave: 4, Mike: 5, Tom: 6 }); await expect(line(page)).toHaveText('Dave 1 up, 17 to play');
});

test('PM2b a booked start whose answer got lost: other partners picked since, and the page says which ones count', async ({ page }) => {
  const sent = await booked(page, 'foursome', { lost: true }); await names(page, FOUR); await chip(page, 'Who plays whom?', '2 v 2'); await chip(page, 'Who plays together?', 'Mike & Tom v Dave & Joe');
  await page.getByRole('button', { name: 'Start our round' }).click(); await expect(page.getByRole('alert')).toContainText('your round may be started already');
  await chip(page, 'Who plays together?', 'Mike & Dave v Tom & Joe'); await page.getByRole('button', { name: 'Start our round' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'who plays together' })).toContainText('this round has what you picked then for who plays together. You can change that on the scorecard.'); expect(sent).toHaveLength(2);
  await page.getByRole('link', { name: 'Open the scorecard' }).click(); await expect(page.locator('.sc-side')).toHaveText(['Mike & Tom', 'Dave & Joe']); await expect(page.getByRole('button', { name: 'Change sides' })).toBeVisible();
});

test('PM3 the group\'s page to the results: a Nassau with sides, a press for the side, the tally, and the same sides in a rematch', async ({ page }) => {
  const old = await round({ sides: null, games: ['stroke_play'] }); await old.save(1, { Mike: 4, Dave: 5, Tom: 5, Joe: 5 }); await setStatus(old.ev.id, 'completed');
  await page.goto(`/group/${old.token}/start`); await expect(page.getByTestId('sides-pick')).toHaveCount(0); // stroke play has no sides
  await page.getByRole('button', { name: 'Nassau', exact: true }).click(); const stroke = page.getByRole('button', { name: 'Stroke play ✓' }); if (await stroke.count()) await stroke.click();
  // No pair is picked for them, and there is no Start before they pick. Then the pairs stay in view beside it.
  await tab(page, 'Who plays whom', '2 v 2').click(); const pairs = page.getByRole('group', { name: 'Who plays together' }); await expect(pairs.getByRole('button', { name: /✓/ })).toHaveCount(0); await expect(page.getByRole('button', { name: 'Start our round' })).toHaveCount(0);
  await page.evaluate(() => window.scrollTo(0, 0)); await page.getByRole('button', { name: 'Pick who plays together' }).click(); await expect(pairs).toBeInViewport(); await expect(page).toHaveURL(/\/start$/);
  await tab(page, 'Who plays together', 'Mike & Dave v Joe & Tom|Dave & Mike v Joe & Tom|Mike & Dave v Tom & Joe').click(); await expect(page.getByTestId('dock-sides')).toHaveText(/^(Mike & Dave|Dave & Mike) v (Joe & Tom|Tom & Joe)$/); await expect(page.getByTestId('dock-sides')).toBeInViewport();
  await page.getByRole('button', { name: 'Start our round' }).click(); await expect.poll(() => tokenOf(page), { timeout: 15000 }).toBeTruthy(); await expect(onHole(page, 1)).toBeVisible();
  const c = await context(tokenOf(page)); trackEvent(c.event.id); expect(sidesOn(c).map((s) => [...s].sort())).toEqual([['Dave', 'Mike'], ['Joe', 'Tom']]);
  const [A, B] = sidesOn(c).map((s) => s.join(' & ')); const save = (h, r) => must('POST', `/api/score/match/${tokenOf(page)}/hole`, { body: { hole_number: h, scores: c.teams.map((t) => ({ team_id: t.id, strokes: r[t.team_name] })) } });
  await tapScores(page, 1, { Mike: 4, Dave: 6, Tom: 5, Joe: 5 }); await expect(line(page)).toContainText(`${A} 1 up, 8 to play`);
  // The losing side presses, once for the two of them.
  await page.locator('.sc-card th[data-hole="2"] button').click(); await expect(onHole(page, 2)).toBeVisible();
  const ask = page.getByRole('button', { name: /^Press / }).first(); const sheet = page.getByRole('dialog', { name: "Who's pressing?" });
  await ask.click(); await expect(sheet.locator('.sc-pick button')).toHaveText([A, B]); await sheet.getByRole('button', { name: B }).click(); await sheet.getByRole('button', { name: 'Press from hole 2' }).click(); await expect(sheet).toHaveCount(0);
  await expect(page.getByText(new RegExp(`${B} pressed .* from hole 2`)).first()).toBeVisible();
  await ask.click(); await sheet.getByRole('button', { name: B }).click(); await sheet.getByRole('button', { name: 'Press from hole 2' }).click(); await expect(page.locator('.toast')).toContainText('Your side already pressed this.');
  await expect.poll(async () => (await context(tokenOf(page))).presses.length).toBe(1);
  for (let h = 2; h <= 9; h++) await save(h, { Mike: 4, Dave: 5, Tom: 4, Joe: h === 5 ? 3 : 5 });
  await page.reload(); await expect(page.getByRole('button', { name: 'Finish round' })).toBeVisible(); expect(await finish(page)).not.toContain('no score');
  await must('PUT', `/api/score/match/${tokenOf(page)}/stakes`, { body: { values: { nassau: 5 }, unit: '$' } });
  const done = await context(tokenOf(page)); expect(Object.fromEntries(done.tally.balances.map((b) => [b.team_name, b.amount]))).toEqual({ Mike: -500, Dave: -500, Tom: 500, Joe: 500 }); // the Nassau is level, the press was theirs
  const board = `/o/${old.org.slug}/e/${(await must('GET', `/owner/api/events/${c.event.id}`)).event.slug}`;
  await page.goto(board); await expect(page.getByTestId('side-result').first()).toContainText(/halved/i); await expect(page.locator('.lb-row')).toHaveCount(4);
  await page.goto(`${board}/results`); await expect(page.getByTestId('side-result').first()).toContainText(new RegExp(`Press by ${B}.*${B} won 1 up`));
});

test('PM4 no signal: a partner picks up, both pick up, the page is closed and opened again, and it all arrives', async ({ browser }) => {
  const g = await round(); const p = await Phone.start(browser, { kind: 'group', token: g.token, path: g.card, teamIds: FOUR.map((x) => g.ids[x]) });
  try {
    await p.openSeenBefore(); await p.noSignal();
    const tap = async (h, rows) => { await p.pick(h); for (const [who, v] of Object.entries(rows)) { await p.page.locator(`.sc-player[data-team="${g.ids[who]}"] button[data-score="${v}"]`).click(); await expect(p.page.locator('.sc-note')).toContainText(`${who}, hole ${h}: ${v}`); } };
    await tap(1, { Mike: 4, Dave: 5, Tom: 5, Joe: 4 }); await expect(line(p.page)).toHaveText('All square, 8 to play');
    await tap(2, { Mike: 4, Tom: 5, Joe: 5 }); await tap(3, { Mike: 4, Dave: 4 }); await tap(4, { Mike: 4, Dave: 4, Tom: 4, Joe: 4 });
    // Dave has nothing on 2: Mike's counts. Tom and Joe have nothing on 3, so that hole waits.
    await expect(line(p.page)).toHaveText('Mike & Dave 1 up, holes 3 and 5 to 9 open'); await expect(p.page.getByText(/Hole 3 has no score for (Tom and Joe|Tom or Joe)/)).toBeVisible();
    const before = await flat(line(p.page)); await p.page.close(); await p.open(); await p.pick(4); await expect.poll(() => flat(line(p.page))).toBe(before);
    await p.press('Match Play', 'Tom & Joe');
    await must('POST', `/api/score/match/${g.token}/press`, { body: { team_id: g.ids.Joe, game_type: 'match_play', hole_number: 4, op_id: `pm4-${RUN}` } }); // Joe's own phone, with signal
    await p.signalBack(); await p.settle(); await expect.poll(() => flat(line(p.page)), { timeout: 15000 }).toContain('Mike & Dave');
    const c = await context(g.token); const got = Object.fromEntries(c.teams.map((t) => [t.team_name, [1, 2, 3, 4].map((h) => t.scores[h] ?? null)]));
    expect(got).toEqual({ Mike: [4, 4, 4, 4], Dave: [5, null, 4, 4], Tom: [5, 5, null, 4], Joe: [4, 5, null, 4] });
    await expect.poll(async () => (await context(g.token)).presses.length).toBe(1);
    await must('POST', `/api/score/match/${g.token}/round`, { headers: { 'CF-Connecting-IP': testIp() }, body: { action: 'finish' } }); const b = await must('GET', `/api/public/org/${g.org.slug}/event/${g.ev.slug}/leaderboard`);
    expect(b.game_results.partners.matches[0].text).toBe('2 up after 4 holes');
  } finally { await p.end(); }
});

test('PM5 rain after four holes: who is up has won, and every page says the same', async ({ page }) => {
  const g = await round(); await g.save(1, { Mike: 4, Dave: 5, Tom: 5, Joe: 5 }); for (const h of [2, 3, 4]) await g.save(h, { Mike: 4, Dave: 5, Tom: 4, Joe: 5 });
  await page.goto(g.card); await expect(line(page)).toBeVisible(); await finish(page);
  await expect(page.getByTestId('side-result')).toHaveText('Mike & Dave won 1 up after 4 holes');
  for (const path of ['', '/results', '/tv']) { await page.goto(g.board + path); await expect(page.locator('body'), path).toContainText('Mike & Dave won 1 up after 4 holes'); }
  await page.goto(`/group/${g.token}`); await expect(page.locator('body')).toContainText('Mike & Dave won');
});

test('PM6 the card changes the sides: it asks, counts from hole 1, and a press stops it', async ({ page }) => {
  const g = await round({ sides: null }); await g.save(1, { Mike: 4, Dave: 5, Tom: 5, Joe: 6 }); await g.save(2, { Mike: 5, Dave: 5, Tom: 5, Joe: 4 });
  await page.goto(g.card); await expect(page.locator('.sc-side')).toHaveCount(0); await page.getByRole('button', { name: 'Play 2 v 2' }).click();
  const sheet = page.getByRole('dialog', { name: 'Who plays whom' }); await expect(sheet).toContainText('This counts the whole round again from hole 1 with the new sides. No score changes.'); await expect(sheet.getByRole('button', { name: 'Change the sides' })).toBeDisabled();
  await tab(sheet, 'Who plays whom', '2 v 2').click(); await expect(sheet.getByRole('button', { name: 'Change the sides' })).toBeDisabled(); await tab(sheet, 'Who plays together', 'Mike & Dave v (Tom & Joe|Joe & Tom)|Dave & Mike v .*').click(); await sheet.getByRole('button', { name: 'Change the sides' }).click(); await expect(sheet).toHaveCount(0);
  await expect(page.locator('.sc-side')).toHaveCount(2); await page.locator('.sc-card th[data-hole="2"] button').click(); await expect(line(page)).toHaveText('All square, 7 to play');
  await page.getByRole('button', { name: 'Change sides' }).click(); await sheet.getByRole('group', { name: 'Who plays together' }).getByRole('button').filter({ hasText: /Mike & Joe|Joe & Mike/ }).click(); await sheet.getByRole('button', { name: 'Change the sides' }).click(); await expect(sheet).toHaveCount(0);
  await expect(line(page)).toContainText(/(Mike & Joe|Joe & Mike) 2 up, 7 to play/); const c = await context(g.token); expect(c.teams.find((t) => t.team_name === 'Mike').scores).toMatchObject({ 1: 4, 2: 5 });
  await must('POST', `/api/score/match/${g.token}/press`, { body: { team_id: g.ids.Dave, game_type: 'match_play', hole_number: 3, op_id: `pm6-${RUN}` } });
  await page.reload(); await expect(page.locator('.sc-side')).toHaveCount(2); await expect(page.getByRole('button', { name: 'Change sides' })).toHaveCount(0);
  const no = await call('PUT', `/api/score/match/${g.token}/partners`, { body: { sides: null } }); expect([no.status, no.data.error]).toEqual([409, 'There’s a press on, so the sides stay as they are.']);
});

test('PM7 the organizer: a new match with friends 2 v 2, then the event page changes it, and a golfer taken off still counts', async ({ page }) => {
  const who = `zz-smoke-pm-${test.info().workerIndex}-${RUN}@example.com`; await siteHeader(page, 'x-dev-email', who); await page.route(/\/manage\/api\/courses\/(scorecard|catalog|search)\?/, (r) => r.fulfill({ json: { found: false, configured: true, candidates: [], results: [] } }));
  const org = await seedOrg(`pmorg${test.info().workerIndex}`, { plan: 'crew' }); await must('POST', '/owner/api/members', { body: { org_id: org.id, email: who } }); const course = `Willow pm ${RUN}`;
  await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name: course, holes: 9, pars: Object.fromEntries(HOLES.slice(0, 9).map((h) => [h.hole_number, h.hole_number === 2 ? 3 : 4])), force_new: true } });
  await page.goto(`/manage/wizard?org=${org.id}`); await expect(row(page, 'Match with friends')).toContainText('2 v 2'); await page.getByRole('button', { name: /^Next/ }).click();
  await page.getByLabel('Name of the event').fill('Saturday'); await page.getByLabel('Course', { exact: true }).fill(course.slice(0, 9)); await row(page, course).click(); await expect(page.getByText('Par 35, 9 holes')).toBeVisible(); await page.getByRole('button', { name: /^Next/ }).click();
  await tab(page, "Who's playing", 'Paste a list').click(); await page.getByLabel('One player a line').fill(FOUR.join('\n')); await tab(page, 'Who plays whom', '2 v 2').click();
  // Seen from the top of the page the pairs are below the bar. The tap brings them up, all three above it.
  await page.waitForTimeout(1500); await page.evaluate(() => window.scrollTo(0, 0)); const pairs = page.getByRole('group', { name: 'Who plays together' });
  const room = () => page.evaluate(() => document.querySelector('.ev-dock').getBoundingClientRect().top - document.querySelector('[data-testid="sides-pick"] .sc-pick:last-of-type').getBoundingClientRect().bottom); expect(await room()).toBeLessThan(0);
  await page.getByRole('button', { name: 'Make the event' }).click(); await expect(pairs).toBeInViewport({ ratio: 1 }); await expect.poll(room).toBeGreaterThan(0);
  await expect(page.getByText('Pick who plays together.')).toBeVisible(); await expect(page).toHaveURL(/\/manage\/wizard/);
  await tab(page, 'Who plays together', 'Mike & Joe v Dave & Tom').click(); await expect(page.getByTestId('dock-sides')).toHaveText('Mike & Joe v Dave & Tom');
  await page.getByRole('button', { name: 'Make the event' }).click(); await expect(page).toHaveURL(/\/manage\/event\/[^/?]+$/, { timeout: 15000 }); const id = /event\/([^/?]+)/.exec(page.url())[1]; trackEvent(id);
  const get = () => must('GET', `/owner/api/events/${id}`); let d = await get(); const byId = Object.fromEntries(d.teams.map((t) => [t.id, t.team_name])); const ids = Object.fromEntries(d.teams.map((t) => [t.team_name, t.id]));
  const now = (e) => JSON.parse(e.event.bet_config_json || '{}').partners?.sides?.[0]?.map((s) => s.map((x) => byId[x]).sort()); expect(now(d)).toEqual([['Joe', 'Mike'], ['Dave', 'Tom']]);
  await page.goto(`/manage/event/${id}?tab=settings`);
  await row(page, 'Who plays together').click(); await tab(page, 'Who plays together', '(Mike & Dave|Dave & Mike) v .*|.* v (Mike & Dave|Dave & Mike)').click(); await page.getByTestId('sides-pick').locator('..').getByRole('button', { name: 'Save' }).click(); await expect(page.locator('.toast, .ev-toast').first()).toContainText('Saved');
  d = await get(); expect(now(d).map((s) => s.join()).sort()).toEqual(['Dave,Mike', 'Joe,Tom']);
  await setStatus(id, 'live'); d = await get(); const save = (h, r) => must('POST', `/api/score/match/${d.event.scorer_token}/hole`, { body: { hole_number: h, scores: Object.entries(r).map(([p, v]) => ({ team_id: ids[p], strokes: v })) } });
  await save(1, { Mike: 3, Dave: 5, Tom: 4, Joe: 5 }); await save(2, { Mike: 3, Dave: 5, Tom: 4, Joe: 5 });
  await must('DELETE', `/owner/api/events/${id}/teams/${ids.Mike}/delete`, { body: {} }); await save(3, { Dave: 5, Tom: 4, Joe: 5 });
  await page.goto(`/match/${d.event.scorer_token}`); await page.locator('.sc-card th[data-hole="3"] button').click(); await expect(line(page)).toContainText(/(Mike & Dave|Dave & Mike) 1 up, 6 to play/); await expect(page.locator('.sc-player')).toHaveCount(3); await expect(page.getByRole('button', { name: 'Change sides' })).toHaveCount(0);
});

test('PM8 a trip: the next day starts from the card with the same sides', async ({ page }) => {
  const g = await round({ plan: 'trip' }); await page.goto(g.card); await tapScores(page, 1, { Mike: 4, Dave: 5, Tom: 5, Joe: 5 }); await finish(page);
  await page.getByRole('button', { name: 'Start Day 2', exact: true }).click(); await expect.poll(() => tokenOf(page), { timeout: 15000 }).not.toBe(g.token); await expect(onHole(page, 1)).toBeVisible(); await expect(page.locator('.sc-side')).toHaveText(['Mike & Dave', 'Tom & Joe']);
  const c = await context(tokenOf(page)); trackEvent(c.event.id); expect(sidesOn(c)).toEqual([['Mike', 'Dave'], ['Tom', 'Joe']]); await tapScores(page, 1, { Mike: 5, Dave: 5, Tom: 4, Joe: 5 }); await expect(line(page)).toHaveText('Tom & Joe 1 up, 8 to play');
});

test('PM9 a rematch keeps the sides, and the group\'s page offers them', async ({ page }) => {
  const g = await round(); await page.goto(g.card); await tapScores(page, 1, { Mike: 4, Dave: 5, Tom: 5, Joe: 5 }); await finish(page);
  await page.goto(`/group/${g.token}/start`); await expect(page.getByRole('group', { name: 'Who plays together' }).getByRole('button', { name: /✓/ })).toHaveText(/Mike & Dave|Dave & Mike/);
  await page.goto(g.card); await page.getByRole('button', { name: 'Rematch', exact: true }).click(); await expect.poll(() => tokenOf(page), { timeout: 15000 }).not.toBe(g.token); await expect(onHole(page, 1)).toBeVisible(); await expect(page.locator('.sc-side')).toHaveText(['Mike & Dave', 'Tom & Joe']); trackEvent((await context(tokenOf(page))).event.id);
});

for (const width of [320, 375]) {
  test(`PM10 ${width} wide: long names fit, and every word can be read`, async ({ page }) => {
    await page.setViewportSize({ width, height: 740 }); const long = ['Christopher Vandenberg', 'Bartholomew Montgomery', 'Maximilian Featherstone', 'Alexander Worthington'];
    await booked(page); await names(page, long); await chip(page, 'Who plays whom?', '2 v 2'); expect(await fits(page), 'the start page').toBe(0); expect(await unreadable(page)).toEqual([]);
    const g = await round({ names: long, sides: [[long[0], long[1]], [long[2], long[3]]], games: ['nassau', 'skins'] }); await g.save(1, Object.fromEntries(long.map((p, i) => [p, 4 + i])));
    await must('POST', `/api/score/match/${g.token}/press`, { body: { team_id: g.ids[long[3]], game_type: 'nassau_overall', hole_number: 2, op_id: `pm10-${width}-${RUN}` } });
    for (const path of [g.card, `/group/${g.token}`, g.board]) { await page.goto(path); await expect(page.getByText(path.startsWith('/group') ? 'On now' : /Christopher Vandenberg/).first()).toBeVisible(); await page.waitForTimeout(400); expect(await fits(page), path).toBe(0); if (!path.startsWith('/o/')) expect((await unreadable(page)).filter((x) => !OLD.test(x)), path).toEqual([]); }
    await setStatus(g.ev.id, 'completed'); await results(page, g.board); expect(await fits(page), 'the results').toBe(0);
    await page.goto(`/embed${g.board}`); await expect(page.getByText(/Christopher Vandenberg/).first()).toBeVisible(); expect(await fits(page), 'the embed').toBe(0);
    await page.goto(`/group/${g.token}/start`); await expect(page.getByTestId('sides-pick')).toBeVisible(); expect(await fits(page), 'the next round').toBe(0); expect(await unreadable(page)).toEqual([]);
  });
}

test('PM11 partners who switch: started on the group\'s page, the card changes partners on hole 4, a press ends with its match, and the day is won', async ({ page }) => {
  const old = await round({ sides: null }); await old.save(1, { Mike: 4, Dave: 5, Tom: 5, Joe: 5 }); await setStatus(old.ev.id, 'completed');
  await page.goto(`/group/${old.token}/start`); await tab(page, 'Who plays whom', '2 v 2, switch every 3').click();
  await expect(page.getByRole('group', { name: 'Who starts together' }).getByRole('button', { name: /✓/ })).toHaveCount(0); await expect(page.getByRole('button', { name: 'Start our round' })).toHaveCount(0); await expect(page.getByRole('button', { name: 'Pick who starts together' })).toBeVisible();
  await page.getByRole('group', { name: 'Who starts together' }).getByRole('button').filter({ hasText: /(Mike & Dave|Dave & Mike)/ }).click(); await expect(page.getByTestId('sides-pick')).toContainText(/First 3 holes: .*(Mike & Dave|Dave & Mike)/); await expect(page.getByTestId('sides-pick')).toContainText('Last 3 holes:'); await expect(page.getByTestId('dock-sides')).toContainText(', then they switch');
  await page.getByRole('button', { name: 'Start our round' }).click(); await expect.poll(() => tokenOf(page), { timeout: 15000 }).toBeTruthy(); await expect(onHole(page, 1)).toBeVisible();
  const token = tokenOf(page), c = await context(token); trackEvent(c.event.id); expect(c.bet_config.partners.sides).toHaveLength(3); const sides = c.bet_config.partners.sides.map((p) => p.map((s) => s.map((id) => c.teams.find((t) => t.id === id).team_name).join(' & ')));
  await expect(page.locator('.sc-turn')).toHaveText(`Holes 1 to 3: ${sides[0].join(' v ')}`); await expect(page.locator('.sc-side')).toHaveText(sides[0]);
  await tapScores(page, 1, { Mike: 3, Dave: 5, Tom: 4, Joe: 4 }); await expect(line(page)).toContainText('1 up, 2 to play'); await expect(page.getByText('Partners switch', { exact: true })).toBeVisible();
  await page.locator('.sc-card th[data-hole="2"] button').click(); await tapScores(page, 2, { Mike: 3, Dave: 5, Tom: 4, Joe: 4 }); await expect(page.getByText('This match is over, 2 and 1. The partners switch on hole 4.')).toBeVisible();
  await page.locator('.sc-card th[data-hole="3"] button').click(); await tapScores(page, 3, { Mike: 4, Dave: 4, Tom: 4, Joe: 4 }); await expect(page.getByRole('button', { name: 'Change sides' })).toHaveCount(0);
  await page.locator('.sc-card th[data-hole="4"] button').click(); await expect(page.locator('.sc-turn')).toHaveText(`Holes 4 to 6: ${sides[1].join(' v ')}`); await expect(page.locator('.sc-side')).toHaveText(sides[1]);
  await page.getByRole('button', { name: 'Press Match Play' }).click(); const sheet = page.getByRole('dialog', { name: "Who's pressing?" }); await expect(sheet).toContainText('ends on 6'); await expect(sheet.locator('.sc-pick button')).toHaveText(sides[1]); await sheet.getByRole('button', { name: sides[1][1] }).click(); await sheet.getByRole('button', { name: 'Press from hole 4' }).click(); await expect(sheet).toHaveCount(0);
  const save = (h, r) => must('POST', `/api/score/match/${token}/hole`, { body: { hole_number: h, scores: c.teams.map((t) => ({ team_id: t.id, strokes: r[t.team_name] })) } });
  for (let h = 4; h <= 9; h++) await save(h, { Mike: h === 4 || h === 7 ? 3 : 4, Dave: 5, Tom: 4, Joe: 4 });
  await page.reload(); await expect(page.getByRole('button', { name: 'Finish round' })).toBeVisible(); await finish(page); await expect(page.getByTestId('side-result')).toContainText('Mike won 3 of 3 matches');
  const ev = (await must('GET', `/owner/api/events/${c.event.id}`)).event; await page.goto(`/o/${old.org.slug}/e/${ev.slug}`); await expect(page.getByTestId('side-result').first()).toContainText('Mike won 3 of 3 matches'); await expect(page.getByTestId('side-result').first()).toContainText(/Holes 4 to 6: .*Mike.* won 1 up/); await expect(page.locator('.lb-row').first()).toContainText('3 won');
  await page.goto(`/group/${token}`); await expect(page.locator('body')).toContainText('Mike won');
});

test('PM14 switching, and rain stops it before the last match: every page names the winner', async ({ page }) => {
  const g = await round({ sides: null }); await must('PUT', `/api/score/match/${g.token}/partners`, { body: { sides: [[g.ids.Mike, g.ids.Dave], [g.ids.Tom, g.ids.Joe]], switching: true } });
  for (let h = 1; h <= 5; h++) await g.save(h, { Mike: 3, Dave: 5, Tom: 4, Joe: 4 });
  await page.goto(g.card); await tapScores(page, 6, { Mike: 3, Dave: 5, Tom: 4, Joe: 4 }); await finish(page); const says = 'Mike won 2 of 2 matches'; await expect(page.getByTestId('side-result').locator('b')).toHaveText(says);
  for (const path of [g.board, `${g.board}/results`, `${g.board}/tv`, `/embed${g.board}`]) await expect(async () => { await page.goto(path); await expect(page.getByTestId('side-result').first().locator('b'), path).toHaveText(says, { timeout: 2000 }); }).toPass({ timeout: 20000 });
  await expect(page.getByTestId('side-result').first()).toContainText(/Holes 7 to 9: .*, not played/); await page.goto(`/group/${g.token}`); await expect(page.locator('body')).toContainText('Mike won');
});

test('PM15 switching and everybody starts on 5: the card opens there, with the partners of the first match', async ({ page }) => {
  const g = await round({ sides: null, start: 5 });
  await must('PUT', `/api/score/match/${g.token}/partners`, { body: { sides: [[g.ids.Mike, g.ids.Dave], [g.ids.Tom, g.ids.Joe]], switching: true } });
  await page.goto(g.card); await expect(onHole(page, 5)).toBeVisible(); await expect(page.locator('.sc-turn')).toHaveText('Holes 5 to 7: Mike & Dave v Tom & Joe');
  await tapScores(page, 5, { Mike: 4, Dave: 5, Tom: 5, Joe: 5 }); await expect(onHole(page, 6)).toBeVisible(); await expect(page.locator('.sc-side')).toHaveText(['Mike & Dave', 'Tom & Joe']);
});

test('PM12 switching with no signal: the card changes partners by itself, and everything arrives', async ({ browser }) => {
  const g = await round({ sides: null }); await must('PUT', `/api/score/match/${g.token}/partners`, { body: { sides: [[g.ids.Mike, g.ids.Dave], [g.ids.Tom, g.ids.Joe]], switching: true } });
  const p = await Phone.start(browser, { kind: 'group', token: g.token, path: g.card });
  try {
    await p.openSeenBefore(); await p.noSignal();
    for (let h = 1; h <= 4; h++) { await p.pick(h); for (const [who, v] of Object.entries({ Mike: 4, Dave: 5, Tom: 5, Joe: h === 4 ? 4 : 5 })) { await p.page.locator(`.sc-player[data-team="${g.ids[who]}"] button[data-score="${v}"]`).click(); await expect(p.page.locator('.sc-note')).toContainText(`${who}, hole ${h}: ${v}`); } }
    await expect(p.page.locator('.sc-side')).toHaveText(['Mike & Tom', 'Dave & Joe']); await expect(line(p.page)).toHaveText('All square, 2 to play');
    await p.page.close(); await p.open(); await p.pick(3); await expect(p.page.locator('.sc-side')).toHaveText(['Mike & Dave', 'Tom & Joe']); await expect(line(p.page)).toHaveText('Mike & Dave won 2 and 1');
    await p.signalBack(); await p.settle(); await expect.poll(async () => (await context(g.token)).teams.every((t) => Object.keys(t.scores).length === 4)).toBe(true);
    await must('POST', `/api/score/match/${g.token}/round`, { headers: { 'CF-Connecting-IP': testIp() }, body: { action: 'finish' } }); const b = await must('GET', `/api/public/org/${g.org.slug}/event/${g.ev.slug}/leaderboard`); expect(b.game_results.partners.matches.map((m) => m.text)).toEqual(['2 and 1', 'halved after 1 hole', 'not played']);
  } finally { await p.end(); }
});

test('PM13 switching on a 320 wide phone with long names: fits and can be read', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 }); const long = ['Christopher Vandenberg', 'Bartholomew Montgomery', 'Maximilian Featherstone', 'Alexander Worthington'];
  const g = await round({ names: long, sides: null, strokes: { [long[1]]: 7 } }); await must('PUT', `/api/score/match/${g.token}/partners`, { body: { sides: [[g.ids[long[0]], g.ids[long[1]]], [g.ids[long[2]], g.ids[long[3]]]], switching: true } }); await g.save(1, Object.fromEntries(long.map((x, i) => [x, 4 + i])));
  for (const path of [g.card, g.board]) { await page.goto(path); await expect(page.getByText(/Christopher Vandenberg/).first()).toBeVisible(); await page.waitForTimeout(400); expect(await fits(page), path).toBe(0); if (!path.startsWith('/o/')) expect((await unreadable(page)).filter((x) => !OLD.test(x)), path).toEqual([]); }
  await page.goto(g.card); await page.getByRole('button', { name: 'Change sides' }).click(); await expect(page.getByRole('dialog', { name: 'Who plays whom' })).toContainText('Next 3 holes'); expect(await fits(page), 'the sheet').toBe(0); expect((await unreadable(page)).filter((x) => !OLD.test(x))).toEqual([]);
  await setStatus(g.ev.id, 'completed'); await results(page, g.board); expect(await fits(page), 'the results').toBe(0);
});
