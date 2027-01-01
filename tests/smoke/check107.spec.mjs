// FAIR-107 and FAIR-108 release check, by a Test Guy who did not build it: one
// round, looked at on every page; scores typed with no signal; holes left
// blank; the page that is live now (live-0d37851) still open. Local data only.
import { test as base, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { RUN, BASE, checkServer, call, seedOrg, must, setStatus, siteHeader, trackEvent, cleanup, testIp } from './helpers.mjs';
import { Phone } from './weak-signal.mjs';
import { gameSections } from '../../src/lib/gameView.js';
import { gameWinners } from '../../src/lib/recap.js';

const OLD = fileURLToPath(new URL('./live-0d37851', import.meta.url));
const LOOKING = true;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];
let org; let who; let n = 0; let seed = 7;
const rnd = (k) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * k); };

const test = base.extend({
  page: async ({ page }, use, info) => {
    page.setDefaultTimeout(15000); await siteHeader(page, 'x-dev-email', who); await page.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
    const broke = []; page.on('pageerror', (e) => broke.push(e.message)); await use(page); if (broke.length) note(`page errors: ${broke.join(' | ')}`); end(info);
  },
  phones: async ({ browser }, use, info) => {
    const made = []; await use(async (ev) => { const p = await Phone.start(browser, { kind: 'group', token: ev.scorer_token, path: `/match/${ev.scorer_token}` }); p.ctx.setDefaultTimeout(15000); made.push(p); return p; }); for (const p of made) await p.end(); end(info);
  },
});
function end(info) {
  const id = info.title.split(':')[0]; const failed = info.errors.length > 0;
  if (failed && LOOKING) { for (const e of info.errors) console.log(`    WHY ${id} ${String(e.message).replace(/\u001b\[\d+m/g, '').replace(/\s+/g, ' ').slice(0, 900)}`); info.expectedStatus = info.status === 'timedOut' ? 'timedOut' : 'failed'; }
  console.log(`    CASE ${id} ${failed ? 'FAIL' : 'PASS'}`);
}
const note = (s) => console.log(`    RESULT ${test.info().title.split(':')[0]}: ${s}`);
test.beforeAll(async () => { await checkServer(); who = `zz-smoke-c107-${test.info().workerIndex}-${RUN}@example.com`; org = await seedOrg('c107', { plan: 'crew' }); await must('POST', '/owner/api/members', { body: { org_id: org.id, email: who } }); });
test.afterAll(cleanup);

async function round({ games, players, holes = 18, hcp = true, starts = null, groups = null, si = null }) {
  n += 1; const tag = `${test.info().workerIndex}-${n}-${RUN}`;
  const course = await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name: `zz-c107 ${tag}`, pars: Object.fromEntries(PARS.slice(0, holes).map((p, i) => [i + 1, p])), holes, force_new: true } });
  const ev = await must('POST', `/owner/api/orgs/${org.id}/events`, { body: { name: `zz-c107 ${n}`, slug: `zz-c107-${tag}`, holes, date: '2026-12-30', course_id: course.id || course.course.id, enabled_games: games, scoring_mode: 'single', use_handicaps: hcp, team_size: 1, ...(starts ? { start_type: 'shotgun' } : {}) } });
  trackEvent(ev.id); ev.teams = [];
  for (const [i, [name, strokes]] of players.entries()) ev.teams.push(await must('POST', `/owner/api/events/${ev.id}/teams`, { body: { team_name: name, players: [name], handicap_strokes: strokes || 0, ...(starts ? { starting_hole: starts[i] } : {}) } }));
  if (groups) ev.groups = (await must('POST', `/owner/api/events/${ev.id}/play-groups`, { body: { assignments: ev.teams.map((t, i) => ({ team_id: t.id, label: groups[i] })) } })).groups;
  await setStatus(ev.id, 'live'); const o = `/o/${org.slug}/e/${ev.slug}`;
  return { ...ev, card: `/match/${ev.scorer_token}`, board: o, results: `${o}/results`, tv: `${o}/tv`, embed: `/embed${o}`, event: `/manage/event/${ev.id}`, print: `/manage/event/${ev.id}/print` };
}
const save = (ev, h, row, token = ev.scorer_token) => must('POST', `/api/score/match/${token}/hole`, { body: { hole_number: h, scores: Object.entries(row).filter(([, v]) => v != null).map(([k, v]) => ({ team_id: ev.teams.find((t) => t.team_name === k).id, strokes: v })) } });
const id = (ev, name) => ev.teams.find((t) => t.team_name === name).id;
const press = (ev, name, game_type, hole_number) => call('POST', `/api/score/match/${ev.scorer_token}/press`, { body: { team_id: id(ev, name), game_type, hole_number } });
const truth = async (ev) => (await must('GET', `/owner/api/events/${ev.id}/game-results`)).results;
const flat = (s) => String(s).replace(/[🏆⛳🥊⭐💰🐺🎯🎲]/gu, '').replace(/\s+/g, ' ');
const text = async (page) => flat(await page.locator('body').innerText());
const times = (hay, needle) => hay.split(needle).length - 1;

// Every row of every part, in the words of one kind of page.
function missing(body, results, { word, games, skip = [] }) {
  const want = {}; const out = [];
  for (const s of gameSections(results)) { if (skip.includes(s.game) || (games && !games.includes(s.game))) continue; for (const p of s.parts) for (const r of p.rows) { const w = word(s.game, r); want[w] = (want[w] || 0) + 1; } }
  for (const [w, k] of Object.entries(want)) if (times(body, w) < k) out.push(`"${w}" ${times(body, w)} of ${k}`);
  return out;
}
const toPar = (v) => (v === 0 ? 'E' : v > 0 ? `+${v}` : `${v}`);
async function look(page, ev, { groups = false } = {}) {
  await sleep(6000); // the public board is kept 5 seconds
  const r = await truth(ev); const bad = []; const add = (where, l) => { if (l.length) bad.push(`${where}: ${l.slice(0, 4).join('; ')}`); }; const board = (await must('GET', `/api/public/org/${org.slug}/event/${ev.slug}/leaderboard`)); const by = board.event.rank_by; const done = board.event.status === 'completed';
  await page.goto(ev.card); await page.locator('button.sc-strip').click(); await expect(page.locator('.ms-standings')).toBeVisible();
  add('card', missing(flat(await page.locator('.ms-standings').innerText()), r, { word: (g, x) => (g === 'stroke_play' ? `${x.team_name} ${x.holes_scored ? toPar(x.net_to_par) : '—'}` : /skins/.test(g) ? `${x.team_name} ${x.skins_won}` : `${x.team_name} ${x.text}`) }));
  await page.goto(ev.board); await expect(page.locator('.lb-row').first()).toBeVisible(); add('board', missing(await text(page), r, { word: (g, x) => `${x.team_name} ${x.text}`, skip: by === 'stableford' ? ['stableford'] : [] }));
  const order = board.teams.map((t) => t.team_name); const main = { match_play: (t) => t.mp_points, stableford: (t) => t.sf_points, net: (t) => toPar(t.net_to_par), gross: (t) => toPar(t.to_par) }[by] || ((t) => (t.main_up != null ? (t.main_up === 0 ? 'All square' : `${Math.abs(t.main_up)} ${t.main_up > 0 ? 'up' : 'down'}`) : t.main_points)); const rows = (await page.locator('.lb-row').allInnerTexts()).map(flat);
  board.teams.forEach((t, i) => { if (!rows[i]?.includes(t.team_name) || (t.holes_completed && !rows[i].includes(String(main(t))))) bad.push(`board row ${i}: ${rows[i]} / ${t.team_name} ${main(t)}`); });
  await page.goto(ev.tv); await expect(page.locator('.tv-row').first()).toBeVisible(); const tv = (await page.locator('.tv-row').allInnerTexts()).map(flat); board.teams.slice(0, tv.length).forEach((t, i) => { if (!tv[i].includes(t.team_name) || (t.holes_completed && !tv[i].includes(String(main(t))))) bad.push(`tv row ${i}: ${tv[i]}`); });
  await page.goto(ev.embed); await expect(page.locator('.emb-table tbody tr').first()).toBeVisible(); const em = (await page.locator('.emb-table tbody tr').allInnerTexts()).map(flat); board.teams.slice(0, em.length).forEach((t, i) => { if (!em[i].includes(t.team_name) || (t.holes_completed && !em[i].includes(String(main(t))))) bad.push(`embed row ${i}: ${em[i]}`); });
  await page.goto(ev.event); await expect(page.locator('.evp h1')).toBeVisible(); await sleep(700); for (const b of await page.locator('.evp').getByText(/side games|Games and standings|All games|Standings/i).all()) await b.click({ timeout: 1000 }).catch(() => {}); await sleep(400); const evp = flat(await page.locator('.evp').innerText());
  if (!evp.includes(order[0])) bad.push(`event page does not name ${order[0]}`); note(`event page: ${evp.slice(0, 700)}`);
  await page.goto(ev.print); await expect(page.locator('table').first()).toBeVisible(); add('print', missing(await text(page), r, { word: (g, x) => `${x.team_name} ${x.score}`, skip: ['stroke_play', 'skins'] }));
  const csv = await call('GET', `/owner/api/events/${ev.id}/export?format=csv`); note(`csv ${csv.status}`);
  if (done) { await page.goto(ev.results); await expect(page.locator('.rr-table').first()).toBeVisible(); const t = await text(page); for (const w of gameWinners(board.game_results, { rankBy: by })) if (!t.includes(w.text === 'halved' ? 'halved' : `${w.winners.join(', ')} (${flat(w.text)})`) || (w.part && !t.includes(w.part))) bad.push(`results page: ${w.game} ${w.part || ''} ${w.winners}`); if (!flat(await page.locator('.rr-podium-spot').first().innerText()).includes(order[0])) bad.push('results podium'); }
  if (done) { await page.goto(`/o/${org.slug}/season`); await expect(page.locator('.lb-title')).toBeVisible(); await sleep(500); const t = await text(page); if (!ev.teams.every((x) => t.includes(x.team_name))) bad.push('season misses a player'); }
  if (groups) for (const g of ev.groups) { await page.goto(`/match/${g.scorer_token || g.scorer_url.split('/').pop()}`); await page.locator('button.sc-strip').click(); const t = flat(await page.locator('.ms-standings').innerText()); for (const game of ['nine_points', 'stroke_play', 'stableford']) for (const x of r[game] || []) { const mine = g.team_ids ? g.team_ids.includes(x.team_id) : t.includes(x.team_name); if (mine && !t.includes(game === 'stroke_play' ? `${x.team_name} ${x.holes_scored ? toPar(x.net_to_par) : '—'}` : `${x.team_name} ${x.points} pts`)) bad.push(`${g.label} card ${game} ${x.team_name} ${x.points ?? x.net_to_par}`); } }
  return bad;
}
async function play(ev, { to = null, gone = {}, blank = [], wolf = false, from = 1 } = {}) {
  const names = ev.teams.map((t) => t.team_name); const holes = ev.holes || 18;
  for (let h = from; h <= (to || holes); h++) { await save(ev, h, Object.fromEntries(names.map((x) => [x, (gone[x] && h > gone[x]) || blank.some(([b, k]) => b === x && k === h) ? null : PARS[h - 1] + rnd(4) - 1]))); if (wolf) { const c = await must('GET', `/api/score/match/${ev.scorer_token}/context`); const w = (h - 1) % c.teams.length; await must('POST', `/api/score/match/${ev.scorer_token}/wolf`, { body: { hole_number: h, wolf_team_id: c.teams[w].id, partner_team_id: h % 3 ? c.teams[(w + 1) % c.teams.length].id : null } }); } }
}

// ── X. One round, every page ──
const SETUPS = {
  duel: { o: { games: ['match_play', 'nassau', 'skins'], players: [['Ann', 2], ['Ben', 11]] }, p: { blank: [['Ben', 5], ['Ann', 18]] }, presses: [['Ben', 'nassau_front', 4], ['Ann', 'nassau_back', 12], ['Ben', 'match_play', 7], ['Ann', 'skins', 3], ['Ben', 'nassau_overall', 10]] },
  three: { o: { games: ['match_play', 'nassau', 'nine_points', 'net_skins'], players: [['Cat', 0], ['Ann', 7], ['Ben', 20]], holes: 9 }, p: { gone: { Ben: 3 } }, presses: [['Ann', 'nassau_overall', 5]] },
  wolf: { o: { games: ['stroke_play', 'wolf', 'net_skins'], players: [['Zed', 4], ['Amy', 0], ['Bob', 9], ['Cal', 15]] }, p: { wolf: true, blank: [['Bob', 9]] }, presses: [] },
  shotgun: { o: { games: ['stableford', 'skins', 'net_skins'], players: [['Ann', 3], ['Ben', 12], ['Cat', 0], ['Dan', 6]], starts: [16, 17, 16, 17] }, p: {}, presses: [['Ben', 'skins', 17]] },
  split: { o: { games: ['stroke_play', 'nine_points', 'skins'], players: [['Ann', 0], ['Ben', 4], ['Cat', 9], ['Dan', 6], ['Eve', 7], ['Fay', 12]], groups: ['A', 'A', 'A', 'B', 'B', 'B'] }, p: { gone: { Fay: 7 } }, presses: [['Dan', 'skins', 11]] },
  onlyskins: { o: { games: ['skins'], players: [['Ann', 0], ['Ben', 0]], holes: 9, hcp: false }, p: { blank: [['Ben', 2], ['Ann', 7], ['Ben', 9]] }, presses: [['Ben', 'skins', 4]] },
  onlywolf: { o: { games: ['wolf'], players: [['Amy', 0], ['Bob', 4], ['Cal', 9], ['Dee', 2]] }, p: { wolf: true, blank: [['Amy', 1], ['Bob', 3], ['Cal', 3], ['Dee', 12]] }, presses: [] },
  onlynines: { o: { games: ['nine_points'], players: [['Ann', 0], ['Ben', 7], ['Cat', 12]] }, p: { gone: { Cat: 5 }, blank: [['Ben', 3]] }, presses: [] },
  onlynassau: { o: { games: ['nassau'], players: [['Ann', 0], ['Ben', 7]] }, p: { blank: [['Ben', 18]] }, presses: [['Ben', 'nassau_back', 11]] },
  offten: { o: { games: ['match_play', 'nassau', 'skins'], players: [['Ann', 0], ['Ben', 5]], starts: [10, 10] }, p: {}, presses: [['Ben', 'match_play', 3], ['Ben', 'nassau_overall', 12], ['Ann', 'nassau_back', 12], ['Ann', 'nassau_front', 4], ['Ben', 'skins', 2]] },
};
for (const [k, s] of Object.entries(SETUPS)) test(`X1.${k}: part way, finished, a fix by the organizer and open again: every page says the same`, async ({ page }) => {
  test.setTimeout(300000); const ev = await round(s.o); const all = []; const half = (s.o.holes || 18) === 9 ? 5 : 11;
  await play(ev, { ...s.p, to: half }); for (const p of s.presses) { const r = await press(ev, ...p); if (r.status !== 200) all.push(`press ${p}: ${r.status} ${JSON.stringify(r.data)}`); }
  for (const b of await look(page, ev, { groups: !!s.o.groups })) all.push(`half way, ${b}`);
  await play(ev, { ...s.p, from: half + 1 }); await setStatus(ev.id, 'completed'); for (const b of await look(page, ev, { groups: !!s.o.groups })) all.push(`finished, ${b}`);
  const t = ev.teams[1]; await must('POST', `/owner/api/events/${ev.id}/teams/${t.id}/handicap`, { body: { handicap_strokes: 1 } }); for (const b of await look(page, ev)) all.push(`strokes changed after, ${b}`);
  await setStatus(ev.id, 'live'); for (const b of await look(page, ev)) all.push(`open again, ${b}`);
  expect(all).toEqual([]);
});

// ── Y. No signal ──
const stand = async (p) => { const s = p.page.locator('.ms-standings'); if (!(await s.count())) await p.page.locator('button.sc-strip').click(); return flat(await s.innerText()); };
test('Y1: no signal: nine holes typed, one fixed, one undone, a press: the standings on the phone are the ones on the board afterwards', async ({ phones }) => {
  test.setTimeout(150000); const ev = await round({ games: ['match_play', 'nassau', 'skins'], players: [['Ann', 1], ['Ben', 8]] }); const p = await phones(ev); await p.openSeenBefore(); await p.noSignal();
  for (let h = 1; h <= 6; h++) { await p.save(h, PARS[h - 1] + (h % 3 ? 0 : 1), { who: 0 }); await p.save(h, PARS[h - 1] + (h % 2), { who: 1 }); }
  await p.save(2, 6, { who: 0 }); await p.save(3, 7, { who: 1 }); await p.undo(); await sleep(300); const off = await stand(p); note(`without signal: ${off}`); await p.pick(4); await p.press('Overall', 'Ben'); const off2 = await stand(p);
  await p.signalBack(); await p.settle(); await p.page.reload(); await sleep(1500); const on = await stand(p); expect(on.replace(/Press by.*?(?=🏆|Skins|$)/, '')).toContain(off.slice(0, 60)); note(`with signal: ${on}`);
  const r = await truth(ev); expect(missing(on, r, { word: (g, x) => (/skins/.test(g) ? `${x.team_name} ${x.skins_won}` : `${x.team_name} ${x.text}`) })).toEqual([]); expect(missing(off, { ...r, nassau: { ...r.nassau, presses: [] } }, { word: (g, x) => (/skins/.test(g) ? `${x.team_name} ${x.skins_won}` : `${x.team_name} ${x.text}`) })).toEqual([]); note(`press without signal shown: ${/Press by Ben/.test(off2)}`);
});
test('Y2: only one of two has a score on the hole: nobody wins or loses it, with and without signal; the other score in: it counts', async ({ phones }) => {
  const ev = await round({ games: ['match_play', 'nassau'], players: [['Ann'], ['Ben']], holes: 9 }); const p = await phones(ev); await p.openSeenBefore(); await p.save(1, 3, { who: 0 }); expect(await stand(p)).toContain('Ann 0 holes won'); expect((await truth(ev)).match_play.map((x) => x.points)).toEqual([0, 0]);
  await p.noSignal(); await p.save(2, 3, { who: 1 }); expect(await stand(p)).toMatch(/Ann 0 holes won.*Ben 0 holes won|Ben 0 holes won.*Ann 0 holes won/); await p.save(1, 4, { who: 1 }); expect(await stand(p)).toContain('Ann 1 hole won'); note(await p.page.locator('.sc-blank').allInnerTexts().then((x) => x.join(' | ')));
  await p.signalBack(); await p.settle(); expect((await truth(ev)).match_play.find((x) => x.team_name === 'Ann').points).toBe(1);
});
test('Y3: the strokes moved to other holes: bad signal, answer lost, tapped twice, and a second phone with the card open', async ({ phones }) => {
  test.setTimeout(150000); const ev = await round({ games: ['match_play'], players: [['Ann'], ['Ben', 1]], holes: 9 }); await save(ev, 9, { Ann: 5, Ben: 5 }); await save(ev, 1, { Ann: 4, Ben: 4 }); const a = await phones(ev); const b = await phones(ev); await a.open(); await b.open();
  await a.page.getByText('Strokes: who gets them, and where').click(); await a.page.getByRole('button', { name: /Does your club/ }).click(); const s = a.page.getByRole('dialog', { name: 'Hole handicaps' }); for (let h = 1; h <= 9; h++) await s.getByLabel(`Hole ${h}`, { exact: true }).fill(String(h === 9 ? 1 : h + 1));
  await a.noSignal(); await s.getByRole('button', { name: 'Save' }).click(); await expect(s.getByRole('alert')).toBeVisible(); note(`no signal: ${await s.getByRole('alert').innerText()}`); await a.signalBack(); const lost = a.air.rule((r) => /stroke-order/.test(r.path), 'lose-reply'); await s.getByRole('button', { name: 'Save' }).click(); await expect(s.getByRole('alert')).toBeVisible(); lost.off(); expect(await s.getByLabel('Hole 9', { exact: true }).inputValue()).toBe('1'); await s.getByRole('button', { name: 'Save' }).dblclick(); await expect(s).toHaveCount(0);
  await expect(a.page.getByText('Ben gets a stroke on 9.')).toBeVisible(); expect(await stand(a)).toContain('Ben 1.5 holes won'); await b.lookAgain(); await b.nudge(); await sleep(2500); note(`second phone: ${await stand(b)}`); await b.save(2, 4, { who: 0 }); await b.save(2, 4, { who: 1 }); await b.settle(); await b.page.reload(); await sleep(1200); expect(await stand(b)).toContain('Ben 2 holes won');
});

// ── Z. Blanks at the finish ──
for (const [name, blank] of [['in the middle', 5], ['on the last hole', 9]]) test(`Z1 ${name}: finishing with a hole blank warns first, Cancel keeps it open, and then the hole is lost`, async ({ page }) => {
  const ev = await round({ games: ['match_play'], players: [['Ann'], ['Ben']], holes: 9 }); for (let h = 1; h <= 9; h++) await save(ev, h, { Ann: 4, ...(h === blank ? {} : { Ben: 4 }) });
  await page.goto(ev.card); await expect(page.locator('.sc-entry')).toBeVisible(); note(`on the card: ${(await page.locator('.sc-blank').allInnerTexts()).join(' | ') || 'nothing'}`); const said = []; let yes = false; page.on('dialog', (d) => { said.push(d.message()); return yes ? d.accept() : d.dismiss(); });
  await page.getByRole('button', { name: /Finish/ }).first().click(); await sleep(600); note(`asks: ${said.join(' | ')}`); expect(said[0]).toMatch(/8 of 9 holes/); expect(said[0]).toContain(`Hole ${blank} has no score for Ben. It counts as lost in the match.`); expect((await must('GET', `/owner/api/events/${ev.id}`)).event.status).toBe('live'); yes = true; await page.getByRole('button', { name: /Finish/ }).first().click(); await expect(page.getByText('scores are final')).toBeVisible();
  await page.locator('button.sc-strip').click(); const t = flat(await page.locator('.ms-standings').innerText()); expect(t).toContain('Ann 5 holes won'); expect(t).toContain('Ben 4 holes won'); note(`after: ${(await page.locator('.sc-blank').allInnerTexts()).join(' | ')}`);
});
test('Z2: the organizer finishes with a hole blank on the event page: what it says', async ({ page }) => {
  const ev = await round({ games: ['match_play'], players: [['Ann'], ['Ben']], holes: 9 }); for (let h = 1; h <= 9; h++) await save(ev, h, { Ann: 4, ...(h === 5 ? {} : { Ben: 4 }) }); await page.goto(ev.event); await page.getByRole('button', { name: 'Finish the event' }).click(); await expect(page.locator('.sc-sheet')).toBeVisible(); const t = flat(await page.locator('.sc-sheet').innerText()); note(t); expect(t).toMatch(/still out|8 of 9/); expect(t).toContain('Hole 5 has no score for Ben. It counts as lost in the match.');
});

// ── O. The page that is live now, still open when this goes live ──
test('O1: an old scorecard open: scores, a fix, a clear, presses, Undo; the new page and the board agree', async ({ phones }) => {
  test.setTimeout(150000); const ev = await round({ games: ['match_play', 'nassau', 'skins'], players: [['Ann', 0], ['Ben', 2]] }); const p = await phones(ev); p.air.site(OLD); const broke = []; await p.open(); p.page.on('pageerror', (e) => broke.push(e.message)); p.air.site(null);
  for (let h = 1; h <= 3; h++) { await p.save(h, PARS[h - 1], { who: 0 }); await p.save(h, PARS[h - 1] + (h === 2 ? 1 : 0), { who: 1 }); } await p.save(2, 6, { who: 0 }); await p.save(3, 5, { who: 1 }); await p.undo(); await p.settle(); const c = await must('GET', `/api/score/match/${ev.scorer_token}/context`); expect(c.teams.map((t) => [t.scores[1], t.scores[2], t.scores[3]])).toEqual([[4, 6, 3], [4, 5, 3]]);
  await p.pick(4); await p.press('Front 9', 'Ben'); await p.pick(12); const btn = p.page.getByRole('button', { name: 'Press Front 9' }); note(`old page offers a front press on 12: ${await btn.count()}`); if (await btn.count()) { await p.press('Front 9', 'Ann'); await sleep(800); note(`it says: ${await p.page.locator('.toast').first().innerText({ timeout: 2000 }).catch(() => 'nothing')} | ${await p.says()}`); } await p.press('Back 9', 'Ann'); await p.settle();
  note(`old standings: ${await stand(p).catch((e) => e.message.slice(0, 100))}; waiting ${JSON.stringify(await p.waiting())}`); expect((await must('GET', `/api/score/match/${ev.scorer_token}/context`)).presses).toHaveLength(2); await p.save(4, 5, { who: 0 }); await p.save(4, 5, { who: 1 }); expect(broke).toEqual([]); await p.page.reload(); await sleep(1500); const t = await stand(p); note(`new: ${t}`); expect(t).toContain('Press by Ben');
});
test('O2: an old wolf card and an old team card open: picks, scores and finish go in', async ({ phones, browser }) => {
  test.setTimeout(150000); const ev = await round({ games: ['stroke_play', 'wolf'], players: [['Amy', 0], ['Bob', 5], ['Cal', 9]], holes: 9 }); const p = await phones(ev); p.air.site(OLD); await p.open(); const broke = []; p.page.on('pageerror', (e) => broke.push(e.message)); p.air.site(null);
  for (const w of [0, 1, 2]) await p.save(1, 3 + w, { who: w }); await p.pick(1); await p.page.getByRole('button', { name: 'Cal', exact: true }).click(); await p.settle(); const r = await truth(ev); note(JSON.stringify(r.wolf.standings.map((x) => `${x.team_name} ${x.points}`))); note(`old card: ${await stand(p)}`); expect(r.wolf.picks).toHaveLength(1);
  await p.page.getByRole('button', { name: /Finish/ }).first().click(); await expect(p.page.getByText('scores are final')).toBeVisible(); expect(broke).toEqual([]);
});
test('O3: old leaderboard, TV, embed, results and event page open while the new answers come: nothing breaks', async ({ phones }) => {
  test.setTimeout(400000); const sets = [{ games: ['match_play', 'nassau', 'skins'], players: [['Ben', 3], ['Ann', 0]] }, { games: ['stroke_play', 'wolf', 'nine_points', 'net_skins'], players: [['Amy', 0], ['Bob', 5], ['Cal', 9]], holes: 9 }, { games: ['stableford', 'nassau'], players: [['Amy', 0], ['Bob', 5]], holes: 9 }, { games: ['nassau'], players: [['Amy', 0], ['Bob', 5]] }, { games: ['skins'], players: [['Amy', 0], ['Bob', 0]], holes: 9 }, { games: ['wolf'], players: [['Amy', 0], ['Bob', 5], ['Cal', 9]], holes: 9 }, { games: ['nine_points'], players: [['Amy', 0], ['Bob', 5], ['Cal', 9]], holes: 9 }]; const bad = [];
  for (const o of sets) { const ev = await round(o); await play(ev, { to: 7, wolf: o.games.includes('wolf') }); if (o.games.includes('nassau')) { await press(ev, o.players[0][0], 'nassau_overall', 3); if (o.games.includes('match_play')) { await press(ev, 'Ben', 'match_play', 2); await press(ev, 'Ann', 'skins', 2); } }
    for (const done of [false, true]) { if (done) await setStatus(ev.id, 'completed'); const p = await phones(ev); p.air.site(OLD); await p.ctx.setExtraHTTPHeaders({ 'x-dev-email': who }); const page = await p.ctx.newPage(); const broke = []; page.on('pageerror', (e) => broke.push(e.message));
      for (const k of ['board', 'tv', 'embed', 'results', 'event', 'print']) { await page.goto(ev[k]); await sleep(1500); const t = await text(page); if (/undefined|NaN|\[object|went wrong/.test(t) || t.length < 60 || broke.length) bad.push(`${o.games[0]} ${done ? 'finished' : 'on'} ${k}: ${broke.splice(0).join(' ')} ${(/.{0,80}(undefined|NaN|\[object|went wrong).{0,80}/.exec(t) || [t.slice(0, 200)])[0]}`); if (k === 'board') note(`${o.games[0]} ${done ? 'finished' : 'on'}: ${t.slice(0, 600)}`); } } }
  note(`odd on old pages: ${bad.join(' || ') || 'nothing'}`); expect(bad.filter((x) => /went wrong|TypeError|Cannot/.test(x))).toEqual([]);
});
test('O4: a card saved on the phone by the old page, opened by the new one with no answer from the site yet', async ({ phones }) => {
  const ev = await round({ games: ['match_play', 'nassau'], players: [['Ann', 0], ['Ben', 3]], holes: 9 }); await play(ev, { to: 3 }); const p = await phones(ev); p.air.site(OLD); await p.openSeenBefore(); await p.page.close(); p.air.site(null); const cut = p.air.rule((r) => /\/context$/.test(r.path), 'cut'); const broke = []; const page = await p.ctx.newPage(); p.page = page; page.on('pageerror', (e) => broke.push(e.message)); await page.goto(p.g.path); await expect(page.locator('.sc-hole')).toBeVisible(); await sleep(800);
  note(`new page: ${await page.locator('.sc-strokes').count()} strokes box; ${await stand(p)}`); await p.save(4, 5, { who: 0 }); await p.save(4, 5, { who: 1 }); expect(broke).toEqual([]); cut.off(); await p.settle(); await page.reload(); await sleep(1500); note(`after: ${await stand(p)}`); expect(missing(await stand(p), await truth(ev), { word: (g, x) => `${x.team_name} ${x.text}` })).toEqual([]);
});

// ── S. The switch, a player leaving, days ──
test('S1: Count strokes on the event page with bad signal and tapped again and again: on, once, and every page follows', async ({ page }) => {
  const ev = await round({ games: ['match_play'], players: [['Ann'], ['Ben', 9]], holes: 9, hcp: false }); await play(ev, {}); await page.goto(`${ev.event}?tab=teams&team=${ev.teams[1].id}`); await page.getByText(/not counted yet/).click(); let used = false; await page.route('**/use-handicaps', async (r) => { if (used) { await sleep(900); return r.fallback(); } used = true; await r.fetch(); return r.abort('connectionreset'); });
  await page.getByRole('button', { name: 'Count strokes' }).click(); await sleep(900); note(`answer lost: ${flat(await page.locator('.toast').first().innerText({ timeout: 1000 }).catch(() => 'nothing'))}; button: ${(await page.locator('.strokes-switch').innerText()).replace(/\s+/g, ' ')}`); const b = page.locator('.strokes-switch button'); if (/Count strokes/.test(await b.innerText())) for (let k = 0; k < 4; k++) { await b.click({ force: true, timeout: 2000 }).catch(() => {}); await sleep(250); } await sleep(2500);
  const now = (await must('GET', `/owner/api/events/${ev.id}`)).event.use_handicaps; note(`now ${now}, says ${(await page.locator('.strokes-switch').innerText()).replace(/\s+/g, ' ')}`); expect(now).toBe(1); expect(await look(page, ev)).toEqual([]);
});
test('S2: a player who pressed and was the wolf is taken out mid round: every page still works and agrees', async ({ page }) => {
  test.setTimeout(150000); const ev = await round({ games: ['match_play', 'skins', 'wolf', 'nassau'], players: [['Ann', 2], ['Ben', 9], ['Cat', 0], ['Dan', 5]], holes: 9 }); await play(ev, { to: 6, wolf: true }); await press(ev, 'Cat', 'match_play', 2); await press(ev, 'Ann', 'skins', 3); const gone = id(ev, 'Cat'); await must('DELETE', `/owner/api/events/${ev.id}/teams/${gone}/delete`); ev.teams = ev.teams.filter((t) => t.id !== gone); expect(await look(page, ev)).toEqual([]); await play(ev, { from: 7, wolf: true }); await setStatus(ev.id, 'completed'); expect(await look(page, ev)).toEqual([]);
});
test('S3: a small phone, 320 wide: card, strokes sheet, board and results fit', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 }); const ev = await round({ games: ['match_play', 'nassau', 'skins', 'net_skins'], players: [['Christopher Longname', 2], ['Bartholomew Otherlong', 27]] }); await play(ev, { to: 12 }); await press(ev, 'Christopher Longname', 'nassau_back', 11); const bad = []; for (const u of [ev.card, ev.board, ev.embed, ev.event]) { await page.goto(u); await sleep(1200); if (u === ev.card) { await page.locator('button.sc-strip').click(); await page.getByText('Strokes: who gets them, and where').click(); note(flat(await page.locator('.sc-strokes').innerText())); await page.getByRole('button', { name: /Does your club/ }).click(); await sleep(300); } const w = await page.evaluate(() => document.documentElement.scrollWidth); if (w > 321) bad.push(`${u} ${w}`); if (u === ev.card) await page.getByRole('button', { name: 'Not now' }).click(); } expect(bad).toEqual([]);
});

test('N1: somebody watches the leaderboard and the organizer finishes a match with two holes blank: who wins, on the event page, now and a while later', async ({ page, browser }) => {
  const ev = await round({ games: ['match_play'], players: [['Ann'], ['Ben']], holes: 9 }); for (let h = 1; h <= 9; h++) await save(ev, h, { Ann: h < 5 ? 5 : 4, ...(h === 8 || h === 9 ? {} : { Ben: h < 5 ? 4 : 5 }) }); // Ben 4, Ann 3, and two holes blank for Ben
  const other = await browser.newContext(); const w = await other.newPage(); await w.goto(BASE + ev.board); await w.evaluate(() => 1); let on = true; const watch = (async () => { while (on) { await call('GET', `/api/public/org/${org.slug}/event/${ev.slug}/leaderboard`); await sleep(1500); } })();
  await page.goto(ev.event); await page.getByRole('button', { name: 'Finish the event' }).click(); await expect(page.locator('.sc-sheet .ev-yes')).toBeEnabled(); await sleep(300); await page.locator('.sc-sheet .ev-yes').click(); await expect(page.getByText('Pass it on')).toBeVisible(); const h = async () => flat(await page.locator('.evp h2').first().innerText()); const now = await h(); await sleep(15000); const later = await h(); on = false; await watch; await page.reload(); await sleep(1500); const fresh = await h(); note(`right away "${now}", 15 seconds later "${later}", after a reload "${fresh}"`); await other.close(); expect(fresh).toContain('Ann wins'); expect(later).toContain('Ann wins');
});
test('N2: a trip with a match on day one and stroke play on day two: what the total counts', async ({ page }) => {
  const ev = await round({ games: ['match_play'], players: [['Ann'], ['Ben']], holes: 9 }); await play(ev, {}); const r = await call('POST', `/owner/api/events/${ev.id}/rounds`, { body: { date: '2026-12-31' } }); note(`day two: ${r.status} ${JSON.stringify(r.data).slice(0, 300)}`); const d2 = (r.data.event || r.data.round || r.data).id; const g = await call('POST', `/owner/api/events/${d2}/game-settings`, { body: { enabled_games: ['stroke_play'], event_type: 'weekly_match' } }); note(`games changed: ${g.status} ${JSON.stringify(g.data).slice(0, 200)}`); trackEvent(d2);
  const e2 = (await must('GET', `/owner/api/events/${d2}`)); const two = { ...ev, scorer_token: e2.event.scorer_token, teams: e2.teams, id: d2 }; await setStatus(d2, 'live'); await play(two, {}); await sleep(6000); await page.goto(ev.board); await sleep(1500); const tabT = page.getByRole('tab', { name: 'Total' }); await tabT.click(); await sleep(500); const t = await text(page.locator('.lb-table-wrap').first().page()); note(t.slice(0, 900)); note(`day two: ${JSON.stringify((await must('GET', `/api/public/org/${org.slug}/event/${r.data.slug}/leaderboard`)).teams.map((x) => [x.team_name, x.to_par, x.holes_completed]))}`); expect(t).not.toContain('holes won'); const sum = (r, id_) => r.teams.find((x) => x.team_name === id_).to_par; const b1 = await must('GET', `/api/public/org/${org.slug}/event/${ev.slug}/leaderboard`); const b2 = await must('GET', `/api/public/org/${org.slug}/event/${r.data.slug}/leaderboard`); for (const x of ['Ann', 'Ben']) expect(b1.combined.rows.find((y) => y.team_name === x).total).toBe(sum(b1, x) + sum(b2, x));
});

// ── P. 16f7bf6: picked-up balls, presses off 10, days missed, going home, the ready-made games ──
const say = async (page) => (await page.locator('.sc-blank').allInnerTexts()).join(' | ');
const rows = (list, f = 'points') => Object.fromEntries((list || []).map((x) => [x.team_name, x[f]]));
async function finishByCard(page, ev, { yes = true } = {}) { let said = ''; page.once('dialog', (d) => { said = d.message(); return yes ? d.accept() : d.dismiss(); }); await page.getByRole('button', { name: /^Finish/ }).first().click(); await sleep(900); return said.replace(/\s+/g, ' '); }
test('P1: Ben picks up in skins: waits while the round is on, the question names it, then it counts; a score typed after all takes it back', async ({ page }) => {
  const ev = await round({ games: ['skins'], players: [['Ann'], ['Ben']], holes: 9, hcp: false }); await save(ev, 1, { Ann: 5 }); await save(ev, 2, { Ann: 5, Ben: 4 }); for (let h = 3; h <= 8; h++) await save(ev, h, { Ann: 4, Ben: 4 }); await save(ev, 9, { Ann: 4 });
  expect(rows((await truth(ev)).skins, 'skins_won')).toEqual({ Ann: 0, Ben: 1 }); await page.goto(ev.card); await expect(page.locator('.sc-entry')).toBeVisible(); note(`card: ${await say(page)}; strip: ${flat(await page.locator('button.sc-strip').innerText())}`); const q = await finishByCard(page, ev, { yes: false }); note(q); expect(q).toContain('Holes 1 and 9 have no score for Ben'); expect(q).toMatch(/worst score in Skins/);
  await page.evaluate(() => 1); await finishByCard(page, ev); await expect(page.getByText('scores are final')).toBeVisible(); expect(rows((await truth(ev)).skins, 'skins_won')).toEqual({ Ann: 8, Ben: 1 }); await setStatus(ev.id, 'live'); await save(ev, 9, { Ben: 3 }); await setStatus(ev.id, 'completed'); expect(rows((await truth(ev)).skins, 'skins_won')).toEqual({ Ann: 1, Ben: 8 }); await page.reload(); await page.locator('button.sc-strip').click(); note(flat(await page.locator('.ms-standings').innerText()));
});
test('P2: Wolf: the wolf picks up and the partner has a ball, a lone wolf picks up, a whole side picks up', async ({ page }) => {
  const ev = await round({ games: ['wolf'], players: [['Amy'], ['Bob'], ['Cal'], ['Dee']], holes: 9, hcp: false }); const wolfIs = (h, w, p) => must('POST', `/api/score/match/${ev.scorer_token}/wolf`, { body: { hole_number: h, wolf_team_id: id(ev, w), partner_team_id: p ? id(ev, p) : null } });
  await wolfIs(1, 'Amy', 'Bob'); await save(ev, 1, { Bob: 4, Cal: 5, Dee: 5 }); await wolfIs(2, 'Bob', null); await save(ev, 2, { Amy: 5, Cal: 5, Dee: 5 }); await wolfIs(3, 'Cal', 'Dee'); await save(ev, 3, { Cal: 5, Dee: 6 }); await save(ev, 4, { Amy: 4, Bob: 4, Cal: 4, Dee: 4 });
  const live = rows((await truth(ev)).wolf.standings); await page.goto(ev.card); await expect(page.locator('.sc-entry')).toBeVisible(); note(`on: ${JSON.stringify(live)}; card: ${await say(page)}`); expect(live).toEqual({ Amy: 2, Bob: 2, Cal: 0, Dee: 0 }); const q = await finishByCard(page, ev); note(q); await expect(page.getByText('scores are final')).toBeVisible(); const done = rows((await truth(ev)).wolf.standings); expect(done).toEqual({ Amy: 4, Bob: 2, Cal: 4, Dee: 4 }); await page.locator('button.sc-strip').click(); note(flat(await page.locator('.ms-standings').innerText()));
});
test('P3: nine points and Cat goes home after 3: what the card says while on, in the question and afterwards', async ({ page }) => {
  const ev = await round({ games: ['nine_points'], players: [['Ann'], ['Ben'], ['Cat']], holes: 9, hcp: false }); for (let h = 1; h <= 9; h++) await save(ev, h, { Ann: 4, Ben: 5, ...(h < 4 ? { Cat: 3 } : {}) }); await page.goto(ev.card); await expect(page.locator('.sc-entry')).toBeVisible(); note(`on: ${JSON.stringify(rows((await truth(ev)).nine_points))}; card: ${await say(page)}`);
  const q = await finishByCard(page, ev); note(q); expect(q).toContain('Holes 4 to 9 have no score for Cat'); const done = rows((await truth(ev)).nine_points); note(JSON.stringify(done)); expect(done).toEqual({ Ann: 39, Ben: 21, Cat: 21 }); await page.goto(ev.event); await sleep(1200); note(flat(await page.locator('.evp h2').first().innerText())); 
});
test('P4: a shotgun off 10: the press question and the label say where it ends, and it counts only what is left', async ({ page }) => {
  const ev = await round({ games: ['match_play', 'nassau'], players: [['Ann'], ['Ben']], starts: [10, 10], hcp: false }); for (const h of [10, 11, 12]) await save(ev, h, { Ann: 3, Ben: 4 }); await page.goto(ev.card); await expect(page.locator('.sc-entry')).toBeVisible(); const at = async (h) => { await page.locator(`.sc-card th[data-hole="${h}"] button`).first().click(); await expect(page.locator('.sc-hole')).toHaveAttribute('data-hole', String(h)); };
  const ask = async (h, g, who_) => { await at(h); await page.getByRole('button', { name: `Press ${g}` }).click(); const s = page.getByRole('dialog', { name: "Who's pressing?" }); await s.getByRole('button', { name: who_ }).click(); const t = flat(await s.locator('.sc-press-what').innerText()); await s.getByRole('button', { name: /^Press from hole/ }).click(); await expect(s).toHaveCount(0); return t; };
  const a = await ask(3, 'Match Play', 'Ben'); const b = await ask(12, 'Back 9', 'Ben'); const c = await ask(13, 'Overall', 'Ann'); note(`${a} / ${b} / ${c}`); expect(a).toContain('ends on 9'); expect(b).toContain('ends on 18'); expect(c).toContain('ends on 9'); for (let h = 3; h <= 9; h++) await save(ev, h, { Ann: 4, Ben: h === 5 ? 3 : 4 }); await sleep(6000); await page.goto(ev.board); await sleep(1200); const t = await text(page); note(t.slice(t.indexOf('Side Games'), t.indexOf('Side Games') + 800)); expect(t).toContain('Press by Ben: holes 3 to 9 1. Ben 4 holes won 2. Ann 3 holes won');
});
test('P5: a trip of three days, Ben misses day two: last without a place on the board and the results, and a day still on is not missed', async ({ page }) => {
  test.setTimeout(150000); const ev = await round({ games: ['stroke_play'], players: [['Ann'], ['Ben'], ['Cat']], holes: 9, hcp: false }); const all = [ev]; const go3 = async (e, r) => { for (let h = 1; h <= 9; h++) await save(e, h, Object.fromEntries(Object.entries(r).map(([k, v]) => [k, PARS[h - 1] + (h <= v ? 1 : 0)]))); };
  await go3(ev, { Ann: 2, Ben: 1, Cat: 3 }); await setStatus(ev.id, 'completed'); for (const d of ['2026-12-31', '2027-01-01']) { const r = await must('POST', `/owner/api/events/${ev.id}/rounds`, { body: { date: d } }); const e2 = await must('GET', `/owner/api/events/${r.id}`); trackEvent(r.id); await setStatus(r.id, 'live'); all.push({ ...ev, id: r.id, slug: r.slug, scorer_token: e2.event.scorer_token, teams: e2.teams }); }
  const total = async () => { await sleep(6000); await page.goto(ev.board); await page.getByRole('tab', { name: 'Total' }).click(); await sleep(400); return (await page.locator('.lb-table-wrap').first().innerText()).replace(/\s+/g, ' '); };
  await save(all[1], 1, { Ann: 4, Cat: 4 }); const on = await total(); note(`day two on: ${on}`); expect(on).not.toContain('missed a day'); await go3(all[1], { Ann: 2, Cat: 3 }); await setStatus(all[1].id, 'completed'); const two = await total(); note(`day two over: ${two}`); expect(two).toMatch(/1 Ann.*2 Cat.*Ben.*missed a day/); await go3(all[2], { Ann: 2, Ben: 0, Cat: 3 }); await setStatus(all[2].id, 'completed'); const three = await total(); note(`all over: ${three}`); expect(three).toMatch(/1 Ann.*\+6.*2 Cat.*\+9.*Ben/); await page.goto(ev.results); await sleep(1500); const r = await text(page); note(r.slice(0, 500)); expect(r).toMatch(/missed a day/);
});
test('P6: Finish with no signal and a ball picked up: nothing is finished, the scores wait, and with signal it goes', async ({ phones }) => {
  test.setTimeout(120000); const ev = await round({ games: ['match_play', 'skins'], players: [['Ann'], ['Ben']], holes: 9, hcp: false }); for (let h = 1; h <= 7; h++) await save(ev, h, { Ann: 4, Ben: 4 }); const p = await phones(ev); await p.openSeenBefore(); await p.noSignal(); await p.save(8, 4, { who: 0 }); await p.save(9, 4, { who: 0 }); await p.save(9, 5, { who: 1 }); p.page.removeAllListeners('dialog'); const said = []; p.page.on('dialog', (d) => { said.push(d.message()); return d.accept(); });
  const fin = () => p.page.getByRole('button', { name: /^Finish/ }).first().click(); await fin(); await sleep(2500); note(`asks: ${said[0]}; says: ${await p.page.locator('.toast').first().innerText({ timeout: 1500 }).catch(() => 'nothing')}`); expect(said[0]).toContain('Hole 8 has no score for Ben'); expect((await must('GET', `/owner/api/events/${ev.id}`)).event.status).toBe('live'); await expect(p.page.getByText('scores are final')).toHaveCount(0); expect((await p.waiting()).length).toBeGreaterThan(0);
  await p.signalBack(); const lost = p.air.rule((r) => /\/round$/.test(r.path), 'lose-reply'); await p.settle(); await fin(); await sleep(2500); lost.off(); await p.settle(); await p.page.reload(); await expect(p.page.getByText('scores are final')).toBeVisible(); expect(rows((await truth(ev)).match_play)).toEqual({ Ann: 5.5, Ben: 3.5 }); expect(rows((await truth(ev)).skins, 'skins_won')).toEqual({ Ann: 9, Ben: 0 }); note(await say(p.page));
});
test('P7: the group page after a round of only Nassau, then the next one of only skins: who won, on the group page, the board, the season and what is shared', async ({ page }) => {
  test.setTimeout(150000); const ev = await round({ games: ['nassau'], players: [['Mike'], ['Dave']], holes: 9, hcp: false }); for (let h = 1; h <= 9; h++) await save(ev, h, { Mike: PARS[h - 1], Dave: h < 4 ? PARS[h - 1] - 1 : h === 7 ? 9 : PARS[h - 1] }); await page.goto(ev.card); const q = await finishByCard(page, ev); note(q); await expect(page.getByText('scores are final')).toBeVisible(); const share = page.getByRole('button', { name: /Share|Send|Copy/ }); note(`buttons: ${(await share.allInnerTexts()).join(', ')}`);
  await page.evaluate(() => { navigator.share = undefined; }); if (await page.getByRole('button', { name: /result/i }).count()) { await page.getByRole('button', { name: /result/i }).first().click(); await sleep(400); note(`shared: ${await page.evaluate(() => navigator.clipboard.readText()).catch((e) => e.message)}`); }
  await page.goto(`/group/${ev.scorer_token}`); await sleep(1200); const g = flat(await page.locator('.evp').innerText()); note(g.slice(0, 500)); expect(g).toContain('Dave won'); await page.goto(`/group/${ev.scorer_token}/start`); await sleep(800); const s = flat(await page.locator('.evp').innerText()); note(s.slice(0, 500)); await page.getByRole('button', { name: /^Start (our round|with)/ }).click(); await expect.poll(() => page.url(), { timeout: 15000 }).toMatch(/\/match\//); const t = /match\/([^/?]+)/.exec(page.url())[1]; const c = await must('GET', `/api/score/match/${t}/context`); trackEvent(c.event.id); note(`next games: ${c.event.enabled_games}`); expect(c.event.enabled_games).toEqual(['nassau']);
  await page.goto(`/o/${org.slug}/season`); await sleep(1200); note((await text(page)).slice(0, 500));
});
test('P8: the leaderboard hidden and two holes blank: the event page tells nobody the order, and finishes', async ({ page }) => {
  const ev = await round({ games: ['skins'], players: [['Ann'], ['Ben']], holes: 9, hcp: false }); for (let h = 1; h <= 9; h++) await save(ev, h, { Ann: 4, ...(h > 7 ? {} : { Ben: 4 }) }); await must('POST', `/owner/api/events/${ev.id}/leaderboard-visibility`, { body: { visible: false } }); await page.goto(ev.event); await page.getByRole('button', { name: 'Finish the event' }).click(); const t = flat(await page.locator('.sc-sheet').innerText()); note(t); await expect(page.locator('.sc-sheet .ev-yes')).toBeEnabled(); await sleep(1200); await page.locator('.sc-sheet .ev-yes').click(); await expect(page.getByText('Pass it on')).toBeVisible(); const w = flat(await page.locator('.evp').innerText()); note(w.slice(0, 400)); expect(w).toContain('The leaderboard is hidden'); expect(w).not.toMatch(/Ann wins|Ben wins/);
});
test('P9: small phone, long names, every game with blanks: card and boards fit', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 }); const ev = await round({ games: ['nassau', 'skins', 'net_skins'], players: [['Christopher Longname', 2], ['Bartholomew Otherlong', 9]] }); await play(ev, { blank: [['Christopher Longname', 2], ['Bartholomew Otherlong', 7], ['Bartholomew Otherlong', 18]] }); await press(ev, 'Christopher Longname', 'nassau_back', 11); const bad = []; const fit = async (k) => { const w = await page.evaluate(() => document.documentElement.scrollWidth); if (w > 321) bad.push(`${k} ${w}`); };
  for (const d of [0, 1]) { if (d) { await setStatus(ev.id, 'completed'); await sleep(6000); } for (const k of ['card', 'board', 'embed', 'event', ...(d ? ['results'] : [])]) { await page.goto(ev[k]); await sleep(1200); if (k === 'card') { await page.locator('button.sc-strip').click(); note(await say(page)); } await fit(`${d} ${k}`); } } expect(bad).toEqual([]);
});

test('P10: eighteen teams in a shotgun with skins, one hole played each, Finish tapped too early: the question can be read and answered', async ({ page }) => {
  test.setTimeout(150000); const names = ['The Longest Yard', 'Bogey Brothers', 'Sand Trap Kings', 'Weekend Warriors', 'Mulligan Men', 'Tee Time Tigers', 'Birdie Hunters', 'Rough Riders', 'Par Three Pals', 'Fairway Friends', 'Green Giants', 'Divot Diggers', 'Eagle Eyes', 'Slice and Dice', 'Hook Line Sinker', 'The Back Nine', 'Putt Pirates', 'Chip Shots'];
  const ev = await round({ games: ['stroke_play', 'skins'], players: names.map((x) => [x, 0]), starts: names.map((_, i) => i + 1), hcp: false }); for (const [i, x] of names.entries()) await save(ev, i + 1, { [x]: 4 });
  for (const w of [412, 320]) { await page.setViewportSize({ width: w, height: w === 412 ? 839 : 568 }); await page.goto(ev.event); await page.getByRole('button', { name: 'Finish the event' }).click(); const sh = page.locator('.sc-sheet'); await expect(sh).toBeVisible(); const t = flat(await sh.innerText()); const b = await sh.boundingBox(); const y = await sh.locator('.ev-yes').boundingBox(); note(`${w}: ${t.length} letters, sheet ${Math.round(b.height)} high at ${Math.round(b.y)}, yes at ${Math.round(y.y)} of ${page.viewportSize().height}; ${t.slice(0, 700)}`); await sh.getByRole('button', { name: 'Wait for them' }).tap(); await expect(sh).toHaveCount(0); }
  await page.goto(ev.card); await sleep(1200); const q = await finishByCard(page, ev, { yes: false }); note(`card, ${q.length} letters: ${q.slice(0, 900)}`); note(`lines on the card: ${(await say(page)).length} letters`);
});
test('P11: the next day of a trip on nine holes, strokes changed, the answer lost and tapped again: one day, with the new strokes', async ({ page }) => {
  const t = await seedOrg('c107t', { plan: 'trip' }); const keep = org; org = t; try { await must('POST', '/owner/api/members', { body: { org_id: t.id, email: who } }); const ev = await round({ games: ['match_play'], players: [['Mike', 0], ['Dave', 14]] }); await save(ev, 1, { Mike: 4, Dave: 5 }); await setStatus(ev.id, 'completed'); await page.goto(ev.card); await page.getByLabel('Playing a different course').check(); await page.getByLabel('Course name').fill('zz Short nine'); await page.getByLabel('Day 2 holes').selectOption('9');
  await page.getByLabel('Dave strokes').fill('-'); await page.getByLabel('Dave strokes').fill(''); await page.getByLabel('Dave strokes').fill('6'); let used = false; await page.route('**/round', async (r) => { if (used || r.request().method() !== 'POST') return r.fallback(); used = true; await r.fetch(); return r.abort('connectionreset'); }); const go_ = page.getByRole('button', { name: 'Start Day 2' }); await go_.click(); await sleep(1200); note(`lost: ${await page.getByRole('alert').innerText({ timeout: 1000 }).catch(() => 'nothing')}`); if (await go_.count()) await go_.click(); await page.waitForURL((u) => u.pathname.startsWith('/match/') && !u.pathname.includes(ev.scorer_token), { timeout: 15000 }); const c = await must('GET', `/api/score/match/${/match\/([^/?#]+)/.exec(page.url())[1]}/context`); trackEvent(c.event.id); expect([c.event.holes, c.teams.find((x) => x.team_name === 'Dave').handicap_strokes]).toEqual([9, 6]); const all = await must('GET', `/owner/api/orgs/${t.id}/events`); expect((all.events || all).length).toBe(2); } finally { org = keep; }
});
