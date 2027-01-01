// FAIR-79: 2 v 2 and 1 v 2 through the real routes on an in-memory database:
// starting one, scoring it, changing the sides, somebody taken off, presses,
// and every screen saying the same. tests/partners.test.mjs has the scoring.
// Run: node tests/partners-screens.test.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { cardRound } from '../src/lib/cardRound.js';
import { boardText, gameSections, sideLines } from '../src/lib/gameView.js';
import { gameWinners, standings } from '../src/lib/recap.js';
import { resultLine } from '../src/lib/shareResult.js';
import { embedRows } from '../src/lib/embed.js';
import { finishWords } from '../src/lib/blankWords.js';
import { wonLine } from '../src/group/helpers.js';
import { aloneNow, aloneWords, canHaveSides, cardLines, keepSides, mustPick, pickWords, startWords, overWords, sideChoices, switchNote, turnAt, turnLines } from '../src/lib/sides.js';
import { BLANK, checkStart, otherSides, sidesOf, sidesOffered, startBody } from '../src/lib/startCheck.js';
import { loadCompletedRounds, scoreRound, seasonView } from '../functions/_season.js';
import { cleanStart, createFreeGroup, createGroupRound } from '../functions/_free_start.js';
import { dayWords, turnsOf } from '../functions/_partners.js';
import { tokenHash } from '../functions/_plan_hold.js';
import * as startRound from '../functions/api/public/start-round.js';
import { SIDE_GAMES, sidesDenyBody } from '../functions/_plan_limits.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const M = '../functions/api/score/match/[scorerToken]/';
const E = '../functions/manage/api/events/[eventId]/';
const [context, press, partners, round, stakes, group, hole, board, organizer, download, clone, remove, bets, orgPartners] = await Promise.all([
  `${M}context.js`, `${M}press.js`, `${M}partners.js`, `${M}round.js`, `${M}stakes.js`, `${M}group.js`, `${M}hole.js`,
  '../functions/api/public/org/[orgSlug]/event/[eventSlug]/leaderboard.js', `${E}game-results.js`, `${E}export.js`, `${E}clone.js`, `${E}teams/[teamId]/delete.js`, `${E}bets.js`, `${E}partners.js`,
].map((f) => import(f)));

let passed = 0;
const t = async (name, fn) => { try { await fn(); passed += 1; console.log('PASS', name); } catch (e) { console.error(`FAIL ${name}`); throw e; } };

function d1() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  const dir = join(root, 'migrations');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) db.exec(readFileSync(join(dir, f), 'utf8'));
  const stmt = (sql, args = []) => ({
    bind(...a) { return stmt(sql, a); },
    async first() { return db.prepare(sql).get(...args) ?? null; },
    async all() { return { results: db.prepare(sql).all(...args) }; },
    async run() { return { meta: db.prepare(sql).run(...args) }; },
    _go() { const s = db.prepare(sql); return /^\s*SELECT/i.test(sql) ? { results: s.all(...args) } : { results: [], meta: s.run(...args) }; },
  });
  return { raw: db, prepare: (sql) => stmt(sql), async batch(list) { db.exec('BEGIN'); try { const out = list.map((s) => s._go()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
}
let seed = 20270101;
const rnd = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
const pick = (list) => list[Math.floor(rnd() * list.length)];
const some = (p) => rnd() < p;

const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];
const SI = [7, 3, 15, 1, 11, 5, 17, 9, 13, 8, 4, 16, 2, 12, 6, 18, 10, 14];
const CARDS = {
  'Mike Jones': [4, 5, 3, 5, 4, 4, 3, 5, 5, 4, 4, 4, 5, 4, 5, 3, 4, 5], 'Dave Hill': [5, 5, 4, 6, 5, 5, 3, 4, 6, 5, 6, 3, 6, 5, 4, 4, 5, 6],
  'Tom Reed': [4, 4, 4, 6, 5, 4, 4, 4, 5, 5, 5, 3, 6, 4, 5, 3, 5, 5], 'Joe Beck': [6, 5, 4, 7, 5, 6, 4, 5, 6, 5, 5, 5, 7, 5, 5, 4, 5, 7],
};
const [MIKE, DAVE, TOM, JOE] = Object.keys(CARDS); const STROKES = { [MIKE]: 4, [DAVE]: 12, [TOM]: 8, [JOE]: 18 };
const DB = d1();
const run = (sql, ...a) => DB.raw.prepare(sql).run(...a);
const get = (sql, ...a) => DB.raw.prepare(sql).get(...a);
for (const [id, plan] of [['full', 'full'], ['four', 'foursome'], ['free', 'group_free'], ['trip', 'trip'], ['crew', 'crew']]) run('INSERT INTO organizations (id, slug, name, group_plan, season_tracking) VALUES (?, ?, ?, ?, 1)', id, id, id, plan);
for (const o of ['full', 'four', 'free', 'trip', 'crew']) { run('INSERT INTO courses (id, org_id, name) VALUES (?, ?, ?)', `c-${o}`, o, 'Made-up course'); PARS.forEach((p, i) => run('INSERT INTO course_holes (id, course_id, hole_number, par, hcp_index) VALUES (?, ?, ?, ?, ?)', `${o}h${i}`, `c-${o}`, i + 1, p, SI[i])); }

let ip = 0;
const req = (body, method) => { ip += 1; return new Request('https://fairwayslive.com/x', { method: body === undefined ? 'GET' : method, body: body === undefined ? undefined : JSON.stringify(body), headers: { origin: 'https://fairwayslive.com', 'CF-Connecting-IP': `198.51.${ip >> 8}.${ip % 250}` } }); };
const call = async (fn, params, body, method = 'POST', owner = true) => { const r = await fn({ env: { DB }, params, data: { access: { owner } }, waitUntil() {}, request: req(body, method) }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
const card = async (key) => call(context.onRequestGet, { scorerToken: key });
const change = (key, sides) => call(partners.onRequestPut, { scorerToken: key }, { sides }, 'PUT');
const pressed = (key, team_id, game_type, hole_number, op_id) => call(press.onRequestPost, { scorerToken: key }, { team_id, game_type, hole_number, op_id });
const lb = (e) => call(board.onRequestGet, { orgSlug: e.org, eventSlug: e.slug });
const say = (sections) => sections.map((s) => `${s.game}: ${s.parts.map((p) => `${p.label} ${p.rows.map((r) => `${r.place} ${r.team_name} ${r.text}`).sort().join(', ')}`).sort().join(' | ')}`);

// sides: names. Returns ids by name too.
async function make({ org = 'crew', names = Object.keys(CARDS), sides = [[MIKE, DAVE], [TOM, JOE]], games = ['match_play'], strokes = STROKES, holes = 18, tally = null, switching = false } = {}) {
  const made = await createGroupRound(DB, { orgId: org, courseId: `c-${org}`, entries: names.map((n) => ({ team_name: n, players: [n], handicap_strokes: strokes[n] || 0 })), holes, pars: PARS.slice(0, holes), games, hcpIndex: SI.slice(0, holes), tally, sides: sides && sides.map((s) => s.map((n) => names.indexOf(n))), switching });
  const ids = Object.fromEntries(DB.raw.prepare('SELECT id, team_name FROM teams WHERE event_id = ?').all(made.eventId).map((x) => [x.team_name, x.id]));
  return { ...made, id: made.eventId, key: made.scorerToken, org, ids };
}
const typed = (e, name, h, v) => run('INSERT INTO hole_scores (id, team_id, hole_number, strokes, updated_at) VALUES (?, ?, ?, ?, ?)', `${e.ids[name]}-${h}`, e.ids[name], h, v, '2027-01-02T01:00:00');
const play = (e, { to = 18, from = 1, cards = CARDS, left = {} } = {}) => { for (const n of Object.keys(e.ids)) for (let h = from; h <= Math.min(to, left[n] ?? 18); h++) if (cards[n][h - 1] != null) typed(e, n, h, cards[n][h - 1]); };
const finish = (e) => call(round.onRequestPost, { scorerToken: e.key }, { action: 'finish' });
const takeOff = (e, name) => call(remove.onRequestDelete, { eventId: e.id, teamId: e.ids[name] }, {}, 'DELETE');
const off = (e) => run("UPDATE events SET status = 'archived' WHERE id = ?", e.id);

await t('E1 on every screen: Mike & Dave won 2 and 1, each golfer with the own score, the season and the partner record', async () => {
  const e = await make(); play(e, { to: 13 });
  let b = await lb(e); assert.equal(sideLines(b.game_results, 'match_play')[0].line, 'Mike Jones & Dave Hill 1 up, 5 to play');
  play(e, { from: 14 }); const done = await finish(e); assert.equal(done.status, 'completed');
  const ctx = await card(e.key), mine = cardRound(ctx); b = await lb(e);
  assert.equal(b.event.rank_by, 'match_play'); assert.deepEqual(sideLines(b.game_results, 'match_play').map((l) => l.line), ['Mike Jones & Dave Hill won 2 and 1']);
  assert.deepEqual(standings(b.teams, { holes: 18, rankBy: 'match_play' }).map((r) => `${r.label} ${r.team.team_name} ${boardText('match_play', r.team)}`), ['T1 Mike Jones Won 2 and 1', 'T1 Dave Hill Won 2 and 1', 'T3 Tom Reed Lost 2 and 1', 'T3 Joe Beck Lost 2 and 1']);
  assert.deepEqual(embedRows(b).map((r) => `${r.name} ${r.score}`)[0], 'Mike Jones Won 2 and 1');
  assert.deepEqual(gameWinners(b.game_results, { rankBy: 'match_play' }), [], 'the match is at the top, so it isn\'t a side game too');
  assert.equal(resultLine({ results: mine.results }), 'Mike J. & Dave H. won the match, 2 and 1');
  const s = scoreRound((await loadCompletedRounds(DB, 'crew')).find((x) => x.event.id === e.id), {});
  assert.deepEqual(s.entries.map((x) => [x.team_name, x.pos, x.points, x.players.map((p) => p.name)]), [['Mike Jones & Dave Hill', 1, 1, [MIKE, DAVE]], ['Tom Reed & Joe Beck', 2, 0, [TOM, JOE]]]);
  const view = seasonView((await loadCompletedRounds(DB, 'crew')).filter((x) => x.event.id === e.id), {});
  assert.deepEqual(view.standings.map((p) => [p.name, p.points, p.wins]), [[DAVE, 1, 1], [MIKE, 1, 1], [JOE, 0, 0], [TOM, 0, 0]]);
  assert.deepEqual(view.standings.find((p) => p.name === MIKE).partners.map((p) => [p.name, p.rounds, p.wins]), [[DAVE, 1, 1]]);
  off(e);
});

await t('E2: a Nassau with presses, the points tally, and both partners pressing at once', async () => {
  const e = await make({ games: ['nassau', 'skins'] }); play(e, { to: 13 });
  assert.equal((await call(stakes.onRequestPut, { scorerToken: e.key }, { values: { nassau: 5 }, unit: '$' }, 'PUT')).status, 200);
  const one = await pressed(e.key, e.ids[TOM], 'nassau_overall', 14, 'press-tom-1'); assert.equal(one.success, true); assert.ok(!one.already);
  const two = await pressed(e.key, e.ids[JOE], 'nassau_overall', 14, 'press-joe-1'); assert.deepEqual([two.status, two.already, two.note], [200, true, 'Your side already pressed this.']);
  assert.ok(!(await pressed(e.key, e.ids[TOM], 'nassau_overall', 14, 'press-tom-1')).already, 'the same press sent again is the same press, not a second one');
  assert.equal((await call(bets.onRequestPost, { eventId: e.id }, { action: 'press', team_id: e.ids[JOE], game_type: 'nassau_overall', hole_number: 14 })).status, 409);
  assert.equal(get("SELECT COUNT(*) AS n FROM event_bets WHERE event_id = ?", e.id).n, 1);
  run("INSERT INTO event_bets (id, event_id, bet_type, game_type, team_id, hole_number, value) VALUES ('race', ?, 'press', 'nassau_overall', ?, 14, 1)", e.id, e.ids[JOE]); // two phones in the same moment
  assert.ok(!(await pressed(e.key, e.ids[JOE], 'skins', 14, 'press-joe-2')).already, 'skins is each for themselves'); run("DELETE FROM event_bets WHERE game_type = 'skins'");
  play(e, { from: 14 }); await finish(e); const ctx = await card(e.key);
  assert.deepEqual(Object.fromEntries(ctx.tally.balances.map((x) => [x.team_name, x.amount])), { [MIKE]: 2000, [DAVE]: 2000, [TOM]: -2000, [JOE]: -2000 });
  assert.match(ctx.tally.rules[0], /Each golfer on the side that wins gets the value/);
  const b = await lb(e); assert.equal(b.event.rank_by, 'nassau');
  assert.deepEqual(sideLines(b.game_results, 'nassau').map((l) => `${l.label}: ${l.line}`.replaceAll('Mike Jones & Dave Hill', 'MD')), ['Front 9: MD won 1 up', 'Back 9: MD won 1 up', 'Overall: MD won 2 and 1', 'Press by Tom Reed & Joe Beck: Overall, holes 14 to 18: MD won 1 up']);
  assert.equal(resultLine({ results: cardRound(ctx).results, short: false }), 'Mike Jones & Dave Hill won the Nassau, 2 and 1');
  off(e);
});

await t('E6b: one against two. The one alone wins or loses twice the value', async () => {
  const e = await make({ names: [MIKE, DAVE, TOM], sides: [[DAVE, TOM], [MIKE]], games: ['nassau'], tally: { values: { nassau: 5 }, unit: null } });
  play(e); await finish(e); const ctx = await card(e.key);
  assert.deepEqual(Object.fromEntries(ctx.tally.balances.map((x) => [x.team_name, x.amount])), { [MIKE]: -2000, [DAVE]: 1000, [TOM]: 1000 });
  assert.match(ctx.tally.rules[0], /The one alone plays each of the two for the value/);
  assert.deepEqual(cardRound(ctx).results.partners.sides.map((s) => s.name), [MIKE, `${DAVE} & ${TOM}`]);
  off(e);
  const m = await make({ names: [MIKE, DAVE, TOM], sides: [[MIKE], [DAVE, TOM]] });
  assert.equal((await call(stakes.onRequestPut, { scorerToken: m.key }, { values: { match_play: 5 } }, 'PUT')).status, 200); play(m); await finish(m);
  assert.deepEqual((await card(m.key)).tally.balances.map((x) => x.amount), [500, 500, -1000]);
  const plain = await make({ sides: null }); assert.equal((await call(stakes.onRequestPut, { scorerToken: plain.key }, { values: { match_play: 5 } }, 'PUT')).status, 400, 'a match has a value only between sides'); off(m); off(plain);
});

await t('E19: the organizer takes the lowest golfer off after nine. Strokes, holes and presses stay in the match, and nowhere else', async () => {
  const e = await make({ games: ['match_play', 'skins'], tally: { values: { match_play: 5 }, unit: null } });
  run("UPDATE events SET bet_config_json = json_set(bet_config_json, '$.values', json('{\"match_play\":5}')) WHERE id = ?", e.id);
  play(e, { to: 9 }); await pressed(e.key, e.ids[MIKE], 'match_play', 9, 'mike-press'); assert.equal((await takeOff(e, MIKE)).success, true);
  assert.equal(get('SELECT COUNT(*) AS n FROM hole_scores WHERE team_id = ?', e.ids[MIKE]).n, 0); assert.equal(get('SELECT COUNT(*) AS n FROM event_bets WHERE event_id = ?', e.id).n, 0);
  delete e.ids[MIKE]; play(e, { from: 10 });
  const now = cardRound(await card(e.key)).results; assert.equal(now.partners.matches[0].text, '2 and 1'); assert.equal(now.partners.matches.filter((m) => m.press).length, 1);
  assert.match((await pressed(e.key, e.ids[DAVE], 'match_play', 9, 'dave-press')).note, /already pressed/);
  assert.match((await change(e.key, null)).error, /Somebody was taken off|press on/);
  await finish(e); const b = await lb(e);
  assert.equal(sideLines(b.game_results, 'match_play')[0].line, 'Tom Reed & Joe Beck won 2 and 1'); assert.ok(!b.teams.some((x) => x.team_name === MIKE)); assert.ok(!b.game_results.skins.some((x) => x.team_name === MIKE));
  const tally = (await card(e.key)).tally; assert.equal(tally.balances.reduce((a, x) => a + x.amount, 0), 0); assert.ok(tally.balances.some((x) => x.team_name === MIKE && x.amount < 0), 'who left still loses with the side');
  const s = scoreRound((await loadCompletedRounds(DB, 'crew')).find((x) => x.event.id === e.id), {}); assert.deepEqual(s.entries.map((x) => x.players.map((p) => p.name)), [[JOE, TOM].sort((a, z) => (a === JOE) - (z === JOE)), [DAVE]]);
  run("UPDATE events SET name_display = 'short' WHERE id = ?", e.id); assert.ok(!JSON.stringify(await lb(e)).includes('Jones'), 'a public page never has the full name of somebody taken off');
  off(e);
  const early = await make(); await takeOff(early, JOE); assert.equal((await card(early.key)).bet_config.partners, undefined, 'nobody had a score: no sides any more'); off(early);
  const other = await make({ sides: null }); play(other, { to: 2 }); await takeOff(other, JOE); assert.equal(get('SELECT bet_config_json AS c FROM events WHERE id = ?', other.id).c, '{}', 'without sides nothing is kept'); off(other);
});

await t('E20: changing the sides counts from hole 1, and every no is a no', async () => {
  const e = await make(); const id = e.ids; play(e, { to: 4 });
  const to = [[id[MIKE], id[TOM]], [id[JOE], id[DAVE]]];
  assert.equal((await change(e.key, to)).ok, true); assert.equal((await change(e.key, to)).ok, true, 'twice is once');
  const log = DB.raw.prepare("SELECT actor, after_json FROM audit_log WHERE event_id = ? AND action = 'partners'").all(e.id); assert.equal(log.length, 1); assert.match(log[0].after_json, /Mike Jones & Tom Reed v Joe Beck & Dave Hill/);
  const before = () => get('SELECT bet_config_json AS c FROM events WHERE id = ?', e.id).c; const was = before();
  const other = await make(); const free = await make({ org: 'free', sides: null, games: ['nassau'] });
  const no = async (key, sides, status, words) => { const r = await change(key, sides); assert.equal(r.status, status, JSON.stringify(r)); assert.match(r.error, words); };
  await no(e.key, [[id[MIKE], other.ids[TOM]], [id[JOE], id[DAVE]]], 400, /Pick who plays together again/); // another round's golfer
  await no(e.key, [[id[MIKE], id[MIKE]], [id[JOE], id[DAVE]]], 400, /again/); await no(e.key, [[id[MIKE]], [id[JOE], id[DAVE]]], 400, /again/); await no(e.key, 'x', 400, /again/); await no(e.key, { length: 2 }, 400, /again/);
  await no('NOTAKEY', to, 404, /Invalid/); await no(free.key, [[free.ids[MIKE], free.ids[TOM]], [free.ids[JOE], free.ids[DAVE]]], 403, /Nassau between sides comes with the Foursome plan/);
  assert.equal((await call(partners.onRequestPut, { scorerToken: e.key }, {}, 'PUT')).status, 400);
  run("INSERT INTO play_groups (id, event_id, label, sort, scorer_token, created_at) VALUES ('pg', ?, 'A', 0, 'GROUPKEY', 'x')", e.id); await no('GROUPKEY', to, 403, /main scorer link/);
  const r = await partners.onRequestPut({ env: { DB }, params: { scorerToken: e.key }, request: new Request('https://fairwayslive.com/x', { method: 'PUT', body: '{"sides":null}', headers: { origin: 'https://elsewhere.example' } }) }); assert.equal(r.status, 403);
  await pressed(e.key, id[TOM], 'match_play', 5, 'press-e20'); await no(e.key, null, 409, /There’s a press on/); run('DELETE FROM event_bets WHERE event_id = ?', e.id);
  assert.equal(before(), was, 'a no changes nothing');
  assert.equal((await call(orgPartners.onRequestPut, { eventId: e.id }, { sides: null }, 'PUT')).ok, true, 'the event page'); assert.equal(cardRound(await card(e.key)).results.partners, undefined);
  assert.equal((await change(e.key, to)).ok, true); play(e, { from: 5 }); await finish(e); await no(e.key, null, 409, /finished/);
  assert.equal(sideLines((await lb(e)).game_results, 'match_play')[0].line, 'Mike Jones & Tom Reed won 2 and 1');
  const five = await make({ names: [...Object.keys(CARDS), 'Eve Day'], sides: null }); await no(five.key, [[five.ids[MIKE], five.ids[TOM]], [five.ids[JOE], five.ids[DAVE]]], 400, /three or four golfers/);
  const strokes = await make({ sides: null, games: ['stroke_play'] }); await no(strokes.key, [[strokes.ids[MIKE], strokes.ids[TOM]], [strokes.ids[JOE], strokes.ids[DAVE]]], 400, /match play and Nassau/);
  for (const x of [e, other, free, five, strokes]) off(x);
});

await t('rain: the card asks before finishing, and who is up on the holes played has won', async () => {
  const e = await make({ games: ['nassau'] }); play(e, { to: 13 }); typed(e, MIKE, 14, 4);
  assert.deepEqual(finishWords(cardRound(await card(e.key))), ['Hole 14 has no score for Tom Reed and Joe Beck. It counts as lost in the match.']);
  run('DELETE FROM hole_scores WHERE team_id = ? AND hole_number = 14', e.ids[MIKE]); assert.deepEqual(finishWords(cardRound(await card(e.key))), []);
  await finish(e); const b = await lb(e);
  assert.deepEqual(sideLines(b.game_results, 'nassau').map((l) => l.line), ['Mike Jones & Dave Hill won 1 up', 'Halved after 4 holes', 'Mike Jones & Dave Hill won 1 up after 13 holes']);
  assert.equal(resultLine({ results: cardRound(await card(e.key)).results, short: false }), 'Mike Jones & Dave Hill won the Nassau, 1 up after 13 holes'); off(e);
  const h = await make({ strokes: {} }); for (const n of Object.keys(CARDS)) for (let i = 1; i <= 7; i++) typed(h, n, i, 4); await finish(h);
  const lv = await lb(h); assert.equal(resultLine({ results: cardRound(await card(h.key)).results, short: false }), 'Mike Jones & Dave Hill and Tom Reed & Joe Beck halved the match after 7 holes');
  assert.deepEqual(standings(lv.teams, { holes: 18, rankBy: 'match_play' }).map((r) => r.label), ['T1', 'T1', 'T1', 'T1']); assert.deepEqual(lv.teams.map((x) => x.side), [0, 0, 1, 1], 'partners stand together');
  const s = scoreRound((await loadCompletedRounds(DB, 'crew')).find((x) => x.event.id === h.id), {}); assert.deepEqual(s.entries.map((x) => x.points), [0.5, 0.5]); off(h);
});

const PAID = { planId: 'foursome' }; // a booked plan's first round, on the same form
// A booking with its one-time start link. As createFreeGroup gets it.
let bookings = 0;
async function booking() { bookings += 1; const id = `lead${bookings}`, token = id.padEnd(32, 'x'); run("INSERT INTO leads (id, name, email, package, organization, created_at, start_token_hash) VALUES (?, 'Mike', 'mike@example.com', 'Group: Foursome', 'Booked four', ?, ?)", id, new Date().toISOString(), await tokenHash(token)); return { id, token }; }
const booked = async () => { const b = await booking(); return { plan: 'foursome', until: '2099-01-01', leadId: b.id, tokenHash: await tokenHash(b.token) }; };
await t('the start form of a booked plan: sides and strokes by name, and what the form sends', async () => {
  const form = { ...BLANK, players: ['Mike', '', 'Dave', 'Tom', 'Joe'], game: 'match_play', sides: [['0', '3'], ['2', '4']], each: { 0: '4', 2: '12', 3: '8', 4: '18' }, strokes_count: 3, strokes_to: '2' };
  const body = startBody(form, PAID); assert.deepEqual(body.sides, [['Mike', 'Tom'], ['Dave', 'Joe']]); assert.deepEqual(body.strokes, [4, 0, 12, 8, 18]); assert.equal(body.strokes_count, undefined);
  const s = cleanStart({ ...body, players: ['Mike', 'Dave', '', 'Tom', 'Joe'], strokes: [4, 12, 0, 8, 18] }); assert.equal(s.error, undefined); assert.deepEqual(s.sides, [[0, 2], [1, 3]]); assert.deepEqual(s.handicaps, [4, 12, 8, 18]);
  const made = await createFreeGroup(DB, { ...s, pars: PARS, hcpIndex: SI }, await booked()); const r = cardRound(await card(made.scorerToken)).results.partners;
  assert.deepEqual(r.sides.map((x) => x.name), ['Mike & Tom', 'Dave & Joe']); assert.equal((await card(made.scorerToken)).sides_ok, true);
  assert.equal(sidesOf({ ...form, game: 'stroke_play' }, PAID), null); assert.equal(sidesOf({ ...form, players: ['Mike', '', 'Dave', 'Tom', ''] }, PAID), null, 'a golfer less: pick again'); assert.ok(sidesOf({ ...form, players: ['Mikey', '', 'Dave', 'Tom', 'Joe'] }, PAID), 'a typo put right changes nothing');
  for (const [more, words] of [[{ sides: [['Mike', 'Nobody'], ['Dave', 'Joe']] }, /names changed/], [{ game: 'stroke_play' }, /match play and Nassau/], [{ strokes: [4, 0, 99, 8, 18] }, /0 to 36/], [{ sides: 7 }, /again/]]) assert.match(cleanStart({ ...body, players: ['Mike', 'Dave', 'Tom', 'Joe'], strokes: [], ...more }, {}).error || '', words);
  assert.deepEqual(cleanStart({ players: ['Mike', 'Dave', 'Tom', 'Joe'], strokes_count: 3, strokes_to: 2 }).handicaps, [0, 3, 0, 0], 'the form without sides as before'); assert.equal(cleanStart({ players: ['Mike', 'Dave'] }).sides, null);
});

await t('the plans: every partner game starts at Foursome, and Free stays as it was', async () => {
  assert.deepEqual(SIDE_GAMES, { group_free: [] }); // Chris, Jan 1, 2027: "Paid only"
  for (const g of ['match_play', 'nassau']) { const no = sidesDenyBody('group_free', [g, 'skins']); assert.equal(no.upgrade, 'foursome'); assert.match(no.error, /between sides comes with the Foursome plan. You're on Group Free/); }
  for (const p of ['foursome', 'crew', 'league', 'trip', 'full', 'outing', null]) for (const g of ['match_play', 'nassau']) assert.equal(sidesDenyBody(p, [g]), null, p); assert.equal(sidesDenyBody('crew', ['match_play'], true), null);
  // The form for a Free round: no question, nothing to pick, nothing sent, and the strokes for one golfer stay.
  const form = { ...BLANK, players: ['Mike', 'Dave', 'Tom', 'Joe'], game: 'match_play', sides: [['0', '1'], ['2', '3']], each: { 1: '9' }, strokes_count: 3, strokes_to: '2' };
  for (const sides of [form.sides, [], null]) { const f = { ...form, sides }; assert.equal(sidesOffered(f), false); assert.equal(sidesOf(f), null); assert.deepEqual(checkStart(f), {}); const b = startBody(f); assert.equal(b.sides, undefined); assert.equal(b.strokes, undefined); assert.deepEqual([b.strokes_count, b.strokes_to], [3, 3]); }
  assert.equal(sidesOffered(form, PAID), true); assert.equal(sidesOffered(form, { planId: null }), true, 'a booked plan the page has no name for: the server knows it');
  // The server: a Free round with sides is refused, a booked one starts with them.
  const ask = (body) => call(startRound.onRequestPost, {}, { players: ['Mike', 'Dave', 'Tom', 'Joe'], game: 'match_play', holes: 9, ...body }, 'POST', false); const groups = () => get('SELECT COUNT(*) AS n FROM organizations').n; const was = groups(); const sides = [['Mike', 'Tom'], ['Dave', 'Joe']];
  for (const more of [{ sides }, { sides, switching: true }, { sides: [['Mike'], ['Dave', 'Tom']], players: ['Mike', 'Dave', 'Tom'] }]) { const no = await ask(more); assert.deepEqual([no.status, no.upgrade], [403, 'foursome'], JSON.stringify(no)); }
  assert.equal(groups(), was, 'nothing was made');
  const plain = await ask({}); assert.equal(plain.status, 201, JSON.stringify(plain)); const pk = plain.scorer_url.split('/').pop(); assert.equal((await card(pk)).sides_ok, false); assert.equal(cardRound(await card(pk)).results.partners, undefined);
  assert.equal((await call(group.onRequestGet, { scorerToken: pk })).start, null, 'no next round on Free, as before');
  const again = await call(group.onRequestPost, { scorerToken: pk }, { players: ['Mike', 'Dave', 'Tom', 'Joe'].map((name) => ({ name })), games: ['match_play'], sides }, 'POST', false); assert.equal(again.status, 403, JSON.stringify(again));
  const { token } = await booking();
  const paid = await ask(startBody({ ...form, sides: [['0', '2'], ['1', '3']] }, { ...PAID, heldToken: token })); assert.equal(paid.status, 201, JSON.stringify(paid)); const pc = await card(paid.scorer_url.split('/').pop()); assert.equal(pc.sides_ok, true); assert.deepEqual(cardRound(pc).results.partners.sides.map((x) => x.name), ['Mike & Tom', 'Dave & Joe']); assert.equal(pc.teams.find((x) => x.team_name === 'Dave').handicap_strokes, 9);
  // The answer got lost (FAIR-102): pressing again gives that same round, with the partners of the first press, and the page says so when others were picked since.
  const b2 = await booking(); const once = 'k'.repeat(40); const body = (pick, more = {}) => startBody({ ...form, sides: pick, ...more }, { ...PAID, heldToken: b2.token }); const AC = [['0', '2'], ['1', '3']], AB = [['0', '1'], ['2', '3']]; const rounds = () => get('SELECT COUNT(*) AS n FROM events').n;
  const one = await ask({ ...body(AC), once }); assert.equal(one.status, 201, JSON.stringify(one)); const had = rounds(); const two = await ask({ ...body(AC), once }); assert.equal(two.existing, true); assert.equal(two.scorer_url, one.scorer_url); assert.equal(otherSides(body(AC), two), false); assert.equal(otherSides({ sides: [['JOE', ' dave'], ['tom', 'mike']] }, two), false, 'the same pairs written another way');
  const other = await ask({ ...body(AB), once }); assert.equal(other.scorer_url, one.scorer_url); assert.equal(otherSides(body(AB), other), true); assert.equal(otherSides(body(null), other), true, 'each for themselves now'); assert.equal(rounds(), had, 'never a second round'); assert.deepEqual(cardRound(await card(one.scorer_url.split('/').pop())).results.partners.sides.map((x) => x.name), ['Mike & Tom', 'Dave & Joe']);
  const key2 = 'm'.repeat(40); const alone = await ask({ once: key2 }); assert.equal(alone.status, 201); const again2 = await ask({ once: key2 }); assert.equal(again2.existing, true); assert.equal(again2.sides, undefined); assert.equal(otherSides({}, again2), false, 'a Free round says nothing about partners');
  const b3 = await booking(); const sw = (switching) => startBody({ ...form, sides: AC, switching }, { ...PAID, heldToken: b3.token }); const s1 = await ask({ ...sw(true), once: 'n'.repeat(40) }); assert.equal(s1.status, 201); const s2 = await ask({ ...sw(true), once: 'n'.repeat(40) }); assert.equal(s2.switching, true); assert.equal(otherSides(sw(true), s2), false); assert.equal(otherSides(sw(false), s2), true, 'switching or not is another match');
});

await t('a partner went home and it is level on the last hole; a partner never came and it ends level', async () => {
  const flat = Object.fromEntries(Object.keys(CARDS).map((n) => [n, PARS]));
  const e = await make({ strokes: {} }); play(e, { cards: flat, left: { [JOE]: 12 } }); const line = async (x) => sideLines((await lb(x)).game_results, 'match_play')[0].line;
  assert.equal(await line(e), 'All square, hole 18 open'); await finish(e); assert.equal(await line(e), 'Halved'); off(e);
  for (const gone of Object.keys(CARDS)) { const x = await make({ strokes: {} }); play(x, { cards: flat, left: { [gone]: 0 } }); await finish(x); const rows = standings((await lb(x)).teams, { holes: 18, rankBy: 'match_play' }); assert.deepEqual(rows.map((r) => r.label), ['T1', 'T1', 'T1', '–'], `${gone} never came`); assert.equal(rows[3].team.team_name, gone); off(x); }
});

await t('sides asked for and not picked: nothing starts, and nobody is picked for them', async () => {
  const form = { ...BLANK, players: ['Mike', 'Dave', 'Tom', 'Joe'], game: 'match_play' };
  assert.deepEqual(checkStart({ ...form, sides: [] }, PAID), { sides: 'Pick who plays together.' }); assert.equal(startBody({ ...form, sides: [] }, PAID).sides, undefined);
  assert.deepEqual(checkStart({ ...form, players: ['Mike', 'Dave', 'Tom', ''], sides: [] }, PAID), { sides: 'Pick who plays alone.' });
  assert.deepEqual(checkStart({ ...form, players: ['Mike', 'Dave', 'Tom', ''], sides: [['0', '1'], ['2', '3']] }, PAID), { sides: 'Pick who plays alone.' }, 'a golfer less: pick again');
  for (const sides of [null, [['0', '1'], ['2', '3']]]) assert.deepEqual(checkStart({ ...form, sides }, PAID), {});
  assert.deepEqual(checkStart({ ...form, sides: [], switching: true }, PAID), { sides: 'Pick who starts together.' }); assert.equal(startWords([['Mike', 'Dave'], ['Tom', 'Joe']], true), 'Mike & Dave v Tom & Joe, then they switch');
  assert.deepEqual(checkStart({ ...form, game: 'stroke_play', sides: [] }, PAID), {}, 'no sides in this game'); assert.deepEqual(checkStart({ ...form, players: ['Mike', 'Dave', '', ''], sides: [] }, PAID), {});
  assert.deepEqual([mustPick(null, null), mustPick([], null), mustPick([['a'], ['b', 'c']], [['a'], ['b', 'c']])], [false, true, false]); assert.equal(pickWords(4), 'Pick who plays together');
  const e = await make({ sides: null }); const r = await change(e.key, []); assert.equal(r.status, 400, 'the server says no too'); off(e);
});

await t('the group\'s page: last time\'s sides are offered, a second tap is the same round, other sides are another; a rematch keeps them', async () => {
  const start = (key, body) => call(group.onRequestPost, { scorerToken: key }, body, 'POST', false); const home = async (key) => call(group.onRequestGet, { scorerToken: key });
  const e = await make({ org: 'four', tally: { values: { match_play: 2 }, unit: '$' } }); run("UPDATE events SET created_at = '2026-12-30T10:00:00' WHERE id = ?", e.id); play(e); await finish(e);
  const h = await home(e.key); assert.deepEqual(h.start.sides, [[MIKE, DAVE], [TOM, JOE]]); assert.deepEqual(h.start.side_games, ['match_play', 'nassau']); assert.deepEqual(h.past[0].winners, ['Mike Jones & Dave Hill']);
  const body = { players: Object.keys(CARDS).map((name) => ({ name, strokes: STROKES[name] })), games: ['match_play'], sides: [[TOM, JOE], [DAVE, MIKE]] };
  const a = await start(e.key, body); assert.equal(a.status, 201, JSON.stringify(a)); const key = (r) => r.scorer_url.split('/').pop();
  const ctx = await card(key(a)); assert.deepEqual(cardRound(ctx).results.partners.sides.map((s) => s.name), ['Tom Reed & Joe Beck', 'Dave Hill & Mike Jones']); assert.deepEqual(ctx.bet_config.values, { match_play: 2 });
  assert.equal((await start(e.key, { ...body, sides: [[MIKE, DAVE], [JOE, TOM]] })).existing, true, 'the same sides, tapped twice');
  const b = await start(e.key, { ...body, sides: [[MIKE, TOM], [JOE, DAVE]] }); assert.equal(b.status, 201); const c = await start(e.key, { ...body, sides: undefined }); assert.equal(c.status, 201); assert.equal(cardRound(await card(key(c))).results.partners, undefined); assert.equal((await card(key(c))).bet_config.values, undefined, 'no value for a match without sides');
  assert.match((await start(e.key, { ...body, players: body.players.slice(0, 3) })).error, /names changed/); assert.match((await start(e.key, { ...body, games: ['stroke_play'] })).error, /match play and Nassau/);
  run("UPDATE events SET date = '2026-12-01', created_at = '2026-12-01' WHERE org_id = 'four' AND id != ?", e.id);
  const again = await call(round.onRequestPost, { scorerToken: e.key }, { action: 'rematch' }); assert.equal(again.status, 201, JSON.stringify(again)); const rc = await card(key(again));
  assert.deepEqual(cardRound(rc).results.partners.sides.map((s) => s.name), ['Mike Jones & Dave Hill', 'Tom Reed & Joe Beck']); assert.ok(rc.teams.every((x) => !Object.values(e.ids).includes(x.id)), 'under ids of its own'); assert.deepEqual(rc.bet_config.values, { match_play: 2 });
});

await t('a trip\'s next day keeps the sides under its own ids, holes won add up; a clone has none', async () => {
  const e = await make({ org: 'trip' }); play(e); await finish(e);
  const next = await call(round.onRequestPost, { scorerToken: e.key }, { action: 'next_day' }); assert.equal(next.status, 201, JSON.stringify(next)); const key = next.scorer_url.split('/').pop();
  const two = await card(key); const r = cardRound(two).results.partners; assert.deepEqual(r.sides.map((s) => s.name), ['Mike Jones & Dave Hill', 'Tom Reed & Joe Beck']); assert.ok(r.sides.flatMap((s) => s.ids).every((id) => two.teams.some((x) => x.id === id)));
  const day2 = { ids: Object.fromEntries(two.teams.map((x) => [x.team_name, x.id])), key }; play(day2); await finish(day2);
  const b = await lb(e); assert.equal(b.combined.rank_by, 'match_play'); assert.deepEqual(b.combined.rows.map((x) => [x.team_name, x.total]).sort((a, z) => z[1] - a[1]).map((x) => x[1]), [20, 20, 16, 16]);
  const c = await call(clone.onRequestPost, { eventId: e.id }, { slug: 'copy-of-it', copy_teams: true }); assert.ok(c.id, JSON.stringify(c)); assert.equal(get('SELECT bet_config_json AS c FROM events WHERE id = ?', c.id).c, '{}');
});

await t('what the card says: lines for the hole that shows, a match over early, and a partner who went home', () => {
  const L = (m) => ({ sides: [{ ids: ['m', 'd'], names: ['Mike', 'Dave'], name: 'Mike & Dave' }, { ids: ['t', 'j'], names: ['Tom', 'Joe'], name: 'Tom & Joe' }], gone: [], matches: m });
  const over = { key: 'overall', label: 'Overall', press: false, holes: [...Array(18).keys()].map((i) => i + 1), over: true, winner: 0, up: 6, text: '6 and 5', decided: [14, 15, 16, 17, 18] };
  const back = { key: 'back', label: 'Back 9', press: false, holes: [10, 11, 12, 13, 14, 15, 16, 17, 18], over: false, up: 1, text: '1 up, 5 to play', decided: [] };
  assert.deepEqual(cardLines(L([back, over]), 13).map((l) => l.text), ['Overall: Mike & Dave won 6 and 5', 'Back 9: Mike & Dave 1 up, 5 to play']); assert.deepEqual(cardLines(L([back, over]), 3).map((l) => l.text), ['Mike & Dave won 6 and 5']); assert.deepEqual(cardLines(null, 1), []);
  assert.equal(overWords(L([back, over]), ['nassau', 'skins'], false), 'The match is over, 6 and 5. The back nine and skins are still on, so keep scoring.'); assert.equal(overWords(L([over]), ['match_play'], false), ''); assert.equal(overWords(L([back, over]), ['nassau'], true), ''); assert.equal(overWords(L([back, over]), ['nassau'], false), 'The match is over, 6 and 5. The back nine is still on, so keep scoring.');
  const place = Object.fromEntries([...Array(18).keys()].map((i) => [i + 1, i])); const upTo = (n) => Object.fromEntries([...Array(n).keys()].map((i) => [i + 1, 4]));
  const s = { m: upTo(8), d: upTo(6), t: upTo(8), j: upTo(8) };
  assert.deepEqual(aloneNow(L([]), 9, s, place, false), ['Dave has no score here. Mike plays alone, and Dave’s points still count.']); assert.deepEqual(aloneNow(L([]), 3, s, place, false), []); assert.deepEqual(aloneNow(L([]), 9, { ...s, d: upTo(7) }, place, false), [], 'a hole behind is only slow'); assert.deepEqual(aloneNow(L([]), 9, s, place, true), []);
  assert.deepEqual(aloneNow({ ...L([]), gone: [{ id: 'j' }] }, 9, { ...s, d: upTo(8), j: {} }, place, false), ['Joe has no score here. Tom plays alone, and Joe’s points still count.']);
  assert.equal(aloneWords([['Mike'], ['Dave', 'Tom']], { match_play: 5 }), 'Mike plays each of them for 5, so Mike can win or lose 10.'); assert.equal(aloneWords([['Mike'], ['Dave', 'Tom']], { nassau: 2.5 }, '$'), 'Mike plays each of them for $2.5, so Mike can win or lose $5 on each bet.'); assert.equal(aloneWords([['Mike', 'Joe'], ['Dave', 'Tom']], { nassau: 5 }), '');
  assert.deepEqual(sideChoices(['Mike', 'Dave', 'Tom', 'Joe']).map((c) => c.label), ['Mike & Dave v Tom & Joe', 'Mike & Tom v Dave & Joe', 'Mike & Joe v Dave & Tom']); assert.deepEqual(sideChoices(['Mike', 'Dave', 'Tom']).map((c) => c.label), ['Mike', 'Dave', 'Tom']);
  assert.equal(canHaveSides(['match_play'], 2), false); assert.equal(canHaveSides(['match_play'], 5), false); assert.equal(canHaveSides(['skins'], 4), false); assert.equal(canHaveSides(['match_play', 'jeff_martin'], 4), false); assert.ok(keepSides([['b', 'a'], ['c', 'd']], ['a', 'c', 'b', 'd'])); assert.equal(keepSides([['a', 'b'], ['c', 'd']], ['a', 'b', 'c']), null);
});

// The rules once more, in other words: who is up on a stretch of holes.
function up(cards, strokes, [A, B], list, holes) {
  const all = [...A, ...B]; const low = Math.min(...all.map((n) => strokes[n])); const order = [...Array(holes).keys()].sort((a, b) => SI[a] - SI[b]);
  const net = (n, h) => { const d = strokes[n] - low, at = order.indexOf(h - 1); return cards[n][h] - Math.floor(d / holes) - (at < d % holes ? 1 : 0); };
  return list.reduce((sum, h) => { const [a, b] = [A, B].map((s) => Math.min(...s.filter((n) => cards[n][h] != null).map((n) => net(n, h)), 999)); return sum + Math.sign(b - a); }, 0);
}
await t('200 random rounds with sides: the card, the leaderboard, the organizer\'s page, the season, the download and the tally agree', async () => {
  const seen = { off: 0, press: 0, early: 0, halved: 0, alone: 0 };
  for (let k = 0; k < 200; k++) {
    const three = some(0.3); const names = Object.keys(CARDS).slice(0, three ? 3 : 4); const holes = pick([9, 18, 18]); const games = [...pick([['match_play'], ['nassau'], ['match_play', 'nassau']]), ...(some(0.3) ? ['skins'] : [])];
    const sides = pick(sideChoices(names)).sides; const strokes = Object.fromEntries(names.map((n) => [n, some(0.8) ? Math.floor(rnd() * 28) : 0]));
    const e = await make({ names, sides, games, holes, strokes, tally: { values: { [pick(games.filter((g) => g !== 'skins'))]: 5 }, unit: null } });
    const to = some(0.5) ? holes : 1 + Math.floor(rnd() * holes); const left = Object.fromEntries(names.map((n) => [n, some(0.1) ? Math.floor(rnd() * to) : holes])); const cards = Object.fromEntries(names.map((n) => [n, {}])); const bet = [];
    for (let h = 1; h <= to; h++) {
      for (const n of names) if (h <= left[n] && !some(0.05)) { cards[n][h] = Math.max(1, PARS[h - 1] + pick([-1, 0, 0, 1, 1, 2])); typed(e, n, h, cards[n][h]); }
      if (some(0.1)) { const who = pick(names), g = pick(['nassau_front', 'nassau_back', 'nassau_overall', 'match_play']); const r = await pressed(e.key, e.ids[who], g, h, `k${k}h${h}press`); if (r.success && !r.already) bet.push([g, h, sides.findIndex((s) => s.includes(who))]); }
    }
    if (some(0.15) && Object.values(cards).some((c) => Object.keys(c).length)) { const who = pick(names); await takeOff(e, who); delete e.ids[who]; seen.off += 1; }
    const over = some(0.6); if (over) run("UPDATE events SET status = 'completed' WHERE id = ?", e.id);
    const what = `round ${k} ${JSON.stringify({ sides, games, holes, strokes, cards, bet, over })}`;
    const ctx = await card(e.key), mine = cardRound(ctx), b = await lb(e), admin = await call(organizer.onRequestGet, { eventId: e.id });
    assert.deepEqual(say(gameSections(mine.results)), say(gameSections(b.game_results)), `board, ${what}`); assert.deepEqual(say(gameSections(mine.results)), say(gameSections(admin.results)), `organizer, ${what}`);
    assert.deepEqual(admin.board.teams.map((x) => [x.id, x.side_text]), b.teams.map((x) => [x.id, x.side_text]), what);
    const p = mine.results.partners; assert.ok(p, what); assert.equal(p.matches.filter((m) => m.press).length, bet.length, `presses, ${what}`); seen.press += bet.length; seen.alone += three;
    const lined = p.sides.map((s) => s.names); const began = sides.every((s) => s.some((n) => Object.keys(cards[n]).length));
    for (const m of over ? p.matches : []) { const u = began ? up(cards, strokes, lined, m.holes, holes) : 0; assert.equal(m.up, u, `${m.key}, ${what}`); assert.equal(m.winner, u > 0 ? 0 : u < 0 ? 1 : null, what); seen.early += / after /.test(m.text); seen.halved += m.winner == null; }
    // The board's order is the match's order.
    const main = p.matches.find((m) => m.key === (b.event.rank_by === 'match_play' ? 'match' : 'overall'));
    const top = standings(b.teams, { holes, rankBy: b.event.rank_by }).filter((r) => r.place === 1).map((r) => r.team.side); if (main.up && p.sides[main.up > 0 ? 0 : 1].ids.some((id) => b.teams.some((x) => x.id === id && x.holes_completed))) assert.ok(top.every((s) => s === (main.up > 0 ? 0 : 1)), `top, ${what}`);
    if (ctx.tally) { assert.equal(ctx.tally.balances.reduce((a, x) => a + x.amount, 0), 0, `tally, ${what}`); const g = Object.keys(ctx.tally.values)[0]; const net = p.matches.filter((m) => m.game === g).reduce((a, m) => a + (m.over ? (m.winner == null ? 0 : m.winner ? -1 : 1) : Math.sign(m.up)), 0) * 500; for (const x of ctx.tally.balances) { const side = p.sides.findIndex((s) => s.ids.includes(x.team_id)); assert.equal(x.by_game[g], (side ? -net : net) * (three && p.sides[side].ids.length === 1 ? 2 : 1) || 0, `${x.team_name}, ${what}`); } }
    if (over) {
      const s = scoreRound((await loadCompletedRounds(DB, 'crew')).find((x) => x.event.id === e.id), {}); const won = s.entries.filter((x) => x.pos === 1).map((x) => x.team_name); if (main.winner != null) assert.deepEqual(won, [p.sides[main.winner].name], `season, ${what}`);
      const line = resultLine({ results: mine.results, short: false }); if (main.winner != null) assert.ok(line.startsWith(`${p.sides[main.winner].name} won `), `${line}, ${what}`);
    }
    const csv = await (await download.onRequestGet({ env: { DB }, params: { eventId: e.id }, request: new Request('https://x/?format=csv') })).text(); for (const m of p.matches.filter((x) => !x.press)) assert.ok(csv.includes({ match: 'match_play_pts', front: 'nassau_front', back: 'nassau_back', overall: 'nassau_overall' }[m.key]), what);
    off(e);
  }
  console.log('  ', JSON.stringify(seen)); assert.ok(seen.off > 10 && seen.press > 100 && seen.early > 40 && seen.halved > 20 && seen.alone > 30, JSON.stringify(seen));
});
// ── Partners who switch ──
const say2 = (l) => `${l.main ? '* ' : ''}${l.label ? `${l.label}: ` : ''}${l.line}`;
await t('switching every 6 on every screen: three matches, who won the day, the tally, the season and the share text', async () => {
  const e = await make({ strokes: {}, switching: true, tally: { values: { match_play: 5 }, unit: null } }); const id = e.ids; play(e, { to: 8 });
  let b = await lb(e); assert.deepEqual(sideLines(b.game_results, 'match_play').map(say2), ['Holes 1 to 6: Mike Jones & Dave Hill won 2 and 1', '* Holes 7 to 12: Mike Jones & Tom Reed v Dave Hill & Joe Beck, all square, 4 to play']);
  assert.deepEqual(b.teams.map((x) => [x.team_name, x.side_text]), [[DAVE, '1 won'], [MIKE, '1 won'], [JOE, '1 lost'], [TOM, '1 lost']].map((x) => x).sort((a, z) => b.teams.findIndex((y) => y.team_name === a[0]) - b.teams.findIndex((y) => y.team_name === z[0])));
  const one = await pressed(e.key, id[JOE], 'match_play', 9, 'sw-joe-1'); assert.ok(one.success && !one.already); const two = await pressed(e.key, id[DAVE], 'match_play', 9, 'sw-dave-1'); assert.equal(two.note, 'Your side already pressed this.'); assert.ok(!(await pressed(e.key, id[TOM], 'match_play', 9, 'sw-tom-1')).already, 'Tom plays with Mike here'); run('DELETE FROM event_bets WHERE event_id = ?', e.id);
  play(e, { from: 9 }); await finish(e); const ctx = await card(e.key); b = await lb(e); const mine = cardRound(ctx).results;
  assert.deepEqual(sideLines(b.game_results, 'match_play').map(say2), ['* Mike Jones won 3 of 3 matches', 'Holes 1 to 6: Mike Jones & Dave Hill won 2 and 1', 'Holes 7 to 12: Mike Jones & Tom Reed won 3 and 1', 'Holes 13 to 18: Mike Jones & Joe Beck won 1 up']);
  assert.deepEqual(standings(b.teams, { holes: 18, rankBy: 'match_play' }).map((r) => `${r.label} ${r.team.team_name} ${boardText('match_play', r.team)}`).sort(), ['1 Mike Jones 3 won', 'T2 Dave Hill 1 won, 2 lost', 'T2 Joe Beck 1 won, 2 lost', 'T2 Tom Reed 1 won, 2 lost']);
  assert.deepEqual(Object.fromEntries(ctx.tally.balances.map((x) => [x.team_name, x.amount])), { [MIKE]: 1500, [DAVE]: -500, [TOM]: -500, [JOE]: -500 }); assert.match(ctx.tally.rules[0], /^Match: Each of the three matches is one value/);
  assert.equal(resultLine({ results: mine }), 'Mike J. won 3 of 3 matches'); assert.deepEqual(gameWinners(b.game_results, { rankBy: 'match_play' }), []);
  assert.deepEqual(gameWinners(b.game_results, { rankBy: 'skins' }).map((w) => [w.part, w.winners, w.line])[0], ['Matches won', [MIKE], 'Mike Jones won 3 of 3 matches']);
  const s = scoreRound((await loadCompletedRounds(DB, 'crew')).find((x) => x.event.id === e.id), {}); assert.deepEqual(s.entries.map((x) => [x.team_name, x.pos, x.value, x.points]), [[MIKE, 1, 3, 3], ...s.entries.slice(1).map((x) => [x.team_name, 2, 1, 1])]); assert.equal(s.unit, 'matches');
  run("UPDATE events SET date = '2026-12-01' WHERE org_id = 'crew' AND id != ?", e.id);
  const again = await call(round.onRequestPost, { scorerToken: e.key }, { action: 'rematch' }); assert.equal(again.status, 201, JSON.stringify(again)); const rc = await card(again.scorer_url.split('/').pop()); assert.equal(cardRound(rc).results.partners.turns.length, 3); assert.deepEqual(cardRound(rc).results.partners.sides.map((x) => x.name), ['Mike Jones & Dave Hill', 'Tom Reed & Joe Beck']);
  run("UPDATE events SET status = 'archived', date = '2026-12-01' WHERE org_id = 'crew'");
});
await t('E25: switching, and the round stops before a match begins: every page names who won the day', async () => {
  const now = async (e) => { const b = await lb(e), mine = cardRound(await card(e.key)).results, admin = (await call(organizer.onRequestGet, { eventId: e.id })).results; const all = [b.game_results, mine, admin].map((r) => sideLines(r, 'match_play').map(say2)); assert.deepEqual(all[1], all[0]); assert.deepEqual(all[2], all[0]); return { lines: all[0], words: resultLine({ results: mine }), won: gameWinners(b.game_results, { rankBy: 'skins' })[0] }; };
  const e = await make({ strokes: {}, switching: true }); play(e, { to: 9 }); assert.equal((await now(e)).lines.find((l) => l.startsWith('*')).startsWith('* Holes 7 to 12: '), true, 'while it is on: the match they are in'); await finish(e);
  let r = await now(e); assert.deepEqual(r.lines, ['* Mike Jones won 2 of 2 matches', 'Holes 1 to 6: Mike Jones & Dave Hill won 2 and 1', 'Holes 7 to 12: Mike Jones & Tom Reed won 1 up after 3 holes', 'Holes 13 to 18: Mike Jones & Joe Beck v Dave Hill & Tom Reed, not played']); assert.equal(r.words, 'Mike J. won 2 of 2 matches'); assert.deepEqual(r.won.winners, [MIKE]); off(e);
  for (const [to, first] of [[12, '* Mike Jones won 2 of 2 matches'], [6, '* Mike Jones and Dave Hill won 1 of 1 match'], [4, null]]) { const x = await make({ strokes: {}, switching: true }); play(x, { to }); await finish(x); r = await now(x); if (first) assert.equal(r.lines[0], first); if (to !== 4) { run("UPDATE events SET created_at = '2027-02-01' WHERE id = ?", x.id); const past = (await call(group.onRequestGet, { scorerToken: x.key })).past.find((p) => p.slug === x.slug); assert.equal(wonLine(past), to === 6 ? 'Mike Jones and Dave Hill won' : 'Mike Jones won', 'the group\'s page'); } assert.match(r.lines[0], /^\* .*(won|level|came first)/, `stopped after ${to}`); off(x); }
  const nine = await make({ strokes: {}, switching: true, holes: 9 }); play(nine, { to: 6 }); await finish(nine); assert.match((await now(nine)).lines[0], /^\* .* of 2 matches/); off(nine);
});
await t('switching: changing it, and every no', async () => {
  const e = await make({ switching: true }); const id = e.ids; const AB = [[id[MIKE], id[DAVE]], [id[TOM], id[JOE]]], AC = [[id[MIKE], id[TOM]], [id[DAVE], id[JOE]]]; const put = (key, sides, switching) => call(partners.onRequestPut, { scorerToken: key }, { sides, switching }, 'PUT'); const turns = async () => cardRound(await card(e.key)).results.partners?.turns?.length || 0;
  play(e, { to: 5 }); assert.equal((await put(e.key, AC, true)).ok, true); assert.equal(await turns(), 3); assert.equal((await put(e.key, AC, false)).ok, true); assert.equal(await turns(), 0); assert.deepEqual((await put(e.key, AB, true)), { status: 200, ok: true, sides: AB, switching: true });
  assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event_id = ? AND action = 'partners'").get(e.id).n, 3); assert.match(get("SELECT after_json AS j FROM audit_log WHERE event_id = ? AND action = 'partners' ORDER BY rowid DESC LIMIT 1", e.id).j, /partners switch/);
  play(e, { from: 6, to: 6 }); for (const [s, sw] of [[AC, true], [AB, false], [null, false]]) { const r = await put(e.key, s, sw); assert.equal(r.status, 409); assert.equal(r.error, 'The first six holes are done, so the partners stay as they are.'); } assert.equal((await put(e.key, AB, true)).ok, true, 'the same again is fine');
  const nine = await make({ holes: 9 }); assert.equal((await put(nine.key, [[nine.ids[MIKE], nine.ids[TOM]], [nine.ids[DAVE], nine.ids[JOE]]], true)).ok, true); typed(nine, TOM, 4, 4); assert.match((await put(nine.key, null, false)).error, /first three holes/);
  const nassau = await make({ games: ['match_play', 'nassau'] }); assert.match((await put(nassau.key, [[nassau.ids[MIKE], nassau.ids[TOM]], [nassau.ids[DAVE], nassau.ids[JOE]]], true)).error, /Take the Nassau off/);
  const free = await make({ org: 'free', sides: null }); const no = await put(free.key, [[free.ids[MIKE], free.ids[TOM]], [free.ids[DAVE], free.ids[JOE]]], true); assert.deepEqual([no.status, no.upgrade], [403, 'foursome']); assert.match(no.error, /Match play between sides comes with the Foursome plan/); assert.equal((await card(free.key)).switch_ok, false); assert.equal((await card(e.key)).switch_ok, true);
  const s = cleanStart({ players: ['A', 'B', 'C', 'D'], sides: [['A', 'C'], ['B', 'D']], switching: true }); assert.equal(s.switching, true); assert.match(cleanStart({ players: ['A', 'B', 'C'], sides: [['A'], ['B', 'C']], switching: true }).error, /four golfers/); assert.equal(sidesDenyBody('foursome', ['match_play'], true), null); assert.equal(sidesDenyBody('group_free', ['match_play'], true).upgrade, 'foursome');
  const made = await createFreeGroup(DB, { ...s, pars: PARS, hcpIndex: SI }, await booked()); assert.deepEqual(cardRound(await card(made.scorerToken)).results.partners.turns.map((x) => x.sides.map((y) => y.name).join(' v ')), ['A & C v B & D', 'A & B v C & D', 'A & D v C & B']);
  const body = startBody({ ...BLANK, players: ['A', 'B', 'C', 'D'], game: 'match_play', sides: [['0', '1'], ['2', '3']], switching: true }, PAID); assert.equal(body.switching, true); assert.equal(startBody({ ...BLANK, players: ['A', 'B', 'C'], game: 'match_play', sides: [['0'], ['1', '2']], switching: true }, PAID).switching, undefined);
  for (const x of [e, nine, nassau, free]) off(x);
});
await t('switching: the group\'s page offers it again, and a trip day of it is added up in strokes', async () => {
  const e = await make({ org: 'four', switching: true }); run("UPDATE events SET created_at = '2026-12-30T12:00:00', date = '2026-12-30' WHERE id = ?", e.id); run("UPDATE events SET created_at = '2026-12-01' WHERE org_id = 'four' AND id != ?", e.id); play(e); await finish(e); const h = await call(group.onRequestGet, { scorerToken: e.key }); assert.equal(h.start.switching, true); assert.equal(h.start.may_switch, true);
  const body = { players: Object.keys(CARDS).map((name) => ({ name })), games: ['match_play'], sides: h.start.sides, switching: true }; const a = await call(group.onRequestPost, { scorerToken: e.key }, body, 'POST', false); assert.equal(a.status, 201, JSON.stringify(a)); assert.equal(cardRound(await card(a.scorer_url.split('/').pop())).results.partners.turns.length, 3);
  assert.equal((await call(group.onRequestPost, { scorerToken: e.key }, body, 'POST', false)).existing, true); assert.equal((await call(group.onRequestPost, { scorerToken: e.key }, { ...body, switching: false }, 'POST', false)).status, 201, 'the same pairs without switching is another round');
  const d = await make({ org: 'trip', switching: true }); play(d); await finish(d); const next = await call(round.onRequestPost, { scorerToken: d.key }, { action: 'next_day' }); assert.equal(next.status, 201); const two = await card(next.scorer_url.split('/').pop()); assert.equal(cardRound(two).results.partners.turns.length, 3); const day2 = { ids: Object.fromEntries(two.teams.map((x) => [x.team_name, x.id])), key: two.event.scorer_token || next.scorer_url.split('/').pop() }; play(day2); await finish(day2);
  assert.ok(['net', 'gross'].includes((await lb(d)).combined.rank_by));
});
await t('switching: what the card says as each match opens, ends early, and with somebody gone', () => {
  const S = (a, b) => [{ ids: a.map((x) => x[0]), names: a, name: a.join(' & ') }, { ids: b.map((x) => x[0]), names: b, name: b.join(' & ') }]; const R = (a) => [0, 1, 2, 3, 4, 5].map((i) => a + i);
  const turns = [{ sides: S(['Mike', 'Dave'], ['Tom', 'Joe']), holes: R(1), strokes: { M: 0, D: 4, T: 1, J: 0 } }, { sides: S(['Mike', 'Tom'], ['Dave', 'Joe']), holes: R(7), strokes: {} }, { sides: S(['Mike', 'Joe'], ['Dave', 'Tom']), holes: R(13), strokes: {} }];
  const p = { turns, sides: turns[0].sides, gone: [], matches: [{ key: 'turn-1', holes: R(1), over: true, winner: 0, text: '4 and 2', decided: [5, 6], sides: turns[0].sides }, { key: 'turn-2', holes: R(7), over: false, up: 1, text: '1 up, 5 to play', decided: [], sides: turns[1].sides }] };
  assert.equal(turnAt(p, 1).words, 'On these 6 holes Dave gets 4 and Tom gets 1.'); assert.equal(turnAt(p, 1).first, true); assert.equal(turnAt(p, 8).first, false); assert.equal(turnAt({ sides: [] }, 1), null);
  assert.equal(overWords(p, ['match_play', 'skins'], false, 5), 'This match is over, 4 and 2. The partners switch on hole 7. Skins are still on, so keep scoring.'); assert.equal(overWords(p, ['match_play'], false, 8), ''); assert.equal(overWords(p, ['match_play'], true, 5), ''); assert.deepEqual(cardLines(p, 8).map((l) => l.text), ['Mike & Tom 1 up, 5 to play']);
  const place = Object.fromEntries([...Array(18).keys()].map((i) => [i + 1, i])), to = (k) => Object.fromEntries([...Array(k).keys()].map((i) => [i + 1, 4])); assert.deepEqual(aloneNow(p, 13, { M: to(12), D: to(9), T: to(12), J: to(12) }, place, false), ['Dave has no score here. Tom plays alone, and Dave’s points still count.']);
  assert.deepEqual(turnLines([['Mike', 'Dave'], ['Tom', 'Joe']], 9), ['First 3 holes: Mike & Dave v Tom & Joe', 'Next 3 holes: Mike & Tom v Dave & Joe', 'Last 3 holes: Mike & Joe v Dave & Tom']); assert.equal(switchNote(['match_play', 'nassau'], 4, true), 'Switching partners is for match play without a Nassau.'); assert.equal(switchNote(['match_play'], 4, false), 'Switching partners every 6 holes comes with Foursome.'); assert.equal(switchNote(['match_play'], 3, false), ''); assert.equal(switchNote(['match_play'], 4, true), '');
});
await t('120 random rounds of it: every page agrees, the tally adds to zero, and each match is as the rules say', async () => {
  let pressesSeen = 0;
  for (let k = 0; k < 120; k++) {
    const names = Object.keys(CARDS), holes = pick([9, 18]), first = pick(sideChoices(names)).sides, strokes = Object.fromEntries(names.map((n) => [n, Math.floor(rnd() * 24)])), every = holes / 3;
    const e = await make({ names, sides: first, switching: true, holes, strokes, games: some(0.3) ? ['match_play', 'skins'] : ['match_play'], tally: { values: { match_play: 5 }, unit: null } }); const pairs = turnsOf(first); const to = some(0.6) ? holes : 1 + Math.floor(rnd() * holes), cards = Object.fromEntries(names.map((n) => [n, {}])), left = Object.fromEntries(names.map((n) => [n, some(0.1) ? Math.floor(rnd() * to) : holes])); const bets = [];
    for (let h = 1; h <= to; h++) { for (const n of names) if (h <= left[n] && !some(0.05)) { cards[n][h] = Math.max(1, PARS[h - 1] + pick([-1, 0, 0, 1, 1, 2])); typed(e, n, h, cards[n][h]); } if (some(0.1)) { const who = pick(names), r = await pressed(e.key, e.ids[who], 'match_play', h, `sw${k}h${h}press`); if (r.success && !r.already) bets.push([h, who]); } }
    if (some(0.15) && Object.values(cards).some((c) => Object.keys(c).length)) { const who = pick(names); await takeOff(e, who); delete e.ids[who]; }
    run("UPDATE events SET status = 'completed' WHERE id = ?", e.id); const what = `round ${k} ${JSON.stringify({ first, holes, strokes, cards, bets })}`; const ctx = await card(e.key), mine = cardRound(ctx), b = await lb(e), admin = await call(organizer.onRequestGet, { eventId: e.id }), p = mine.results.partners;
    assert.deepEqual(say(gameSections(mine.results)), say(gameSections(b.game_results)), what); assert.deepEqual(say(gameSections(mine.results)), say(gameSections(admin.results)), what); pressesSeen += bets.length; assert.equal(p.matches.filter((m) => m.press).length, bets.length, what);
    if (p.counted) assert.equal(sideLines(mine.results, 'match_play').find((l) => l.main).line, dayWords(p), `the big line, ${what}`);
    const points = Object.fromEntries(names.map((n) => [n, 0])), money = { ...points };
    for (const m of p.matches) { const i = Math.floor((m.from_hole - 1) / every), sides = pairs[i], list = m.holes; assert.equal(list.at(-1), (i + 1) * every, what); const began = sides.every((s) => s.some((n) => Object.keys(cards[n]).length)), u = began ? up(cards, strokes, sides, list, holes) : 0; assert.equal(m.up, u, `${m.key}, ${what}`); const yes = began && m.played; for (const [j, s] of sides.entries()) for (const n of s) { const w = Math.sign(u) * (j ? -1 : 1); if (!m.press && yes) points[n] += w > 0 ? 1 : w ? 0 : 0.5; money[n] += w * 500; } }
    assert.deepEqual(Object.fromEntries(p.day.map((d) => [d.team_name, d.points])), points, what); if (ctx.tally) assert.deepEqual(Object.fromEntries(ctx.tally.balances.map((x) => [x.team_name, x.amount || 0])), Object.fromEntries(Object.entries(money).map(([n, v]) => [n, v || 0])), what);
    off(e);
  }
  assert.ok(pressesSeen > 50);
});
console.log(`${passed} passed`);
