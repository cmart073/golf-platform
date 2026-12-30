// FL-26: skins ties carry over or not. Run: node tests/skins-carryover.test.mjs
import assert from 'node:assert/strict';
import { computeGameResults, getHoleOrder, readSkinsCarryover, setSkinsCarryover } from '../functions/_game_scoring.js';
import { cleanStart, createGroupRound } from '../functions/_free_start.js';
import { GAME_GUIDE, guideFor } from '../functions/_game_guide.js';
import { onRequestPost as saveGameSettings } from '../functions/manage/api/events/[eventId]/game-settings.js';

let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('PASS', name); }
  catch (e) { failed++; console.log('FAIL', name, '\n  ', e.message); }
}

const T = (id, hcp = 0) => ({ id, team_name: id.toUpperCase(), handicap_strokes: hcp });
const sc = (team_id, hole_number, strokes) => ({ team_id, hole_number, strokes });
const ev = (games, holes, cfg) => ({
  enabled_games_json: JSON.stringify(games), holes,
  ...(cfg === undefined ? {} : { bet_config_json: JSON.stringify(cfg) }),
});
const won = (rows) => Object.fromEntries(rows.map((x) => [x.team_id, x.skins_won]));

// Tie on 1, A wins 2, tie on 3.
const SCORES = [sc('a', 1, 4), sc('b', 1, 4), sc('a', 2, 3), sc('b', 2, 4), sc('a', 3, 5), sc('b', 3, 5)];

await test('missing setting = carry over (older events score as before)', () => {
  const r = computeGameResults({ event: ev(['skins'], 3), teams: [T('a'), T('b')], scores: SCORES, manualPoints: [] });
  assert.deepEqual(won(r.skins), { a: 2, b: 0 });
  assert.equal(r.skins_unresolved_carry, 1);
  assert.equal(r.skins_detail[0].is_carryover, true);
  const r2 = computeGameResults({ event: ev(['skins'], 3, { multipliers: {} }), teams: [T('a'), T('b')], scores: SCORES, manualPoints: [] });
  assert.deepEqual(won(r2.skins), { a: 2, b: 0 });
});

await test('carry over on: tie then win collects 2', () => {
  const r = computeGameResults({ event: ev(['skins'], 3, { skins_carryover: true }), teams: [T('a'), T('b')], scores: SCORES, manualPoints: [] });
  assert.deepEqual(won(r.skins), { a: 2, b: 0 });
  assert.deepEqual(r.skins_detail[1].holes_collected, [1, 2]);
});

await test('carry over off: a tied hole pays nobody', () => {
  const r = computeGameResults({ event: ev(['skins'], 3, { skins_carryover: false }), teams: [T('a'), T('b')], scores: SCORES, manualPoints: [] });
  assert.deepEqual(won(r.skins), { a: 1, b: 0 });
  assert.equal(r.skins_unresolved_carry, 0);
  const [h1, h2, h3] = r.skins_detail;
  assert.equal(h1.status, 'tied'); assert.equal(h1.is_carryover, false); assert.equal(h1.carry_pot, 1);
  assert.equal(h2.carry_pot, 1); assert.deepEqual(h2.holes_collected, [2]); assert.equal(h2.is_carryover, false);
  assert.equal(h3.status, 'tied'); assert.equal(h3.carry_pot, 1);
});

await test('carry over off: an all-tied round gives no skins and nothing unresolved', () => {
  const scores = [1, 2, 3].flatMap((h) => [sc('a', h, 4), sc('b', h, 4)]);
  const off = computeGameResults({ event: ev(['skins'], 3, { skins_carryover: false }), teams: [T('a'), T('b')], scores, manualPoints: [] });
  assert.deepEqual(won(off.skins), { a: 0, b: 0 });
  assert.equal(off.skins_unresolved_carry, 0);
  const on = computeGameResults({ event: ev(['skins'], 3), teams: [T('a'), T('b')], scores, manualPoints: [] });
  assert.equal(on.skins_unresolved_carry, 3);
});

await test('net skins follow the same rule', () => {
  const on = computeGameResults({ event: ev(['net_skins'], 3), teams: [T('a'), T('b')], scores: SCORES, manualPoints: [] });
  const off = computeGameResults({ event: ev(['net_skins'], 3, { skins_carryover: false }), teams: [T('a'), T('b')], scores: SCORES, manualPoints: [] });
  assert.deepEqual(won(on.net_skins), { a: 2, b: 0 });
  assert.deepEqual(won(off.net_skins), { a: 1, b: 0 });
  assert.equal(off.net_skins_detail[0].is_carryover, false);
});

await test('shotgun play order with carry over off', () => {
  // Play order starting on hole 2: 2, 3, 1. Tie on 2, tie on 3, B wins 1.
  const scores = [sc('a', 2, 4), sc('b', 2, 4), sc('a', 3, 4), sc('b', 3, 4), sc('a', 1, 5), sc('b', 1, 4)];
  const order = getHoleOrder(2, 3);
  const off = computeGameResults({ event: ev(['skins'], 3, { skins_carryover: false }), teams: [T('a'), T('b')], scores, manualPoints: [], holeOrder: order });
  const on = computeGameResults({ event: ev(['skins'], 3), teams: [T('a'), T('b')], scores, manualPoints: [], holeOrder: order });
  assert.equal(won(off.skins).b, 1);
  assert.equal(won(on.skins).b, 3);
});

await test('setting helpers: true removes the key, false stores it, other settings kept', () => {
  assert.equal(readSkinsCarryover({}), true);
  assert.equal(readSkinsCarryover({ bet_config_json: 'not json' }), true);
  assert.equal(readSkinsCarryover({ bet_config_json: '{"skins_carryover":false}' }), false);
  const off = setSkinsCarryover('{"multipliers":{"skins":2}}', false);
  assert.deepEqual(JSON.parse(off), { multipliers: { skins: 2 }, skins_carryover: false });
  assert.deepEqual(JSON.parse(setSkinsCarryover(off, true)), { multipliers: { skins: 2 } });
  assert.equal(setSkinsCarryover(null, true), '{}');
});

await test('game guide shows the rule the event uses', () => {
  assert.equal(guideFor('skins'), GAME_GUIDE.skins);
  assert.equal(guideFor('skins', { skinsCarryover: true }), GAME_GUIDE.skins);
  assert.equal(guideFor('stroke_play', { skinsCarryover: false }), GAME_GUIDE.stroke_play);
  const off = guideFor('skins', { skinsCarryover: false });
  assert.ok(off.scoring.some((l) => /does not move/.test(l)));
  assert.ok(!off.scoring.some((l) => /carryover/i.test(l)));
  assert.ok(guideFor('net_skins', { skinsCarryover: false }).scoring.some((l) => /nobody gets the skin/.test(l)));
  assert.ok(GAME_GUIDE.skins.scoring.some((l) => /carryover/.test(l)), 'default guide unchanged');
});

await test('Free start: only a plain false with skins on turns carry over off', () => {
  assert.equal(cleanStart({ player1: 'A', player2: 'B' }).skinsCarryover, true);
  assert.equal(cleanStart({ player1: 'A', player2: 'B', skins: true }).skinsCarryover, true);
  assert.equal(cleanStart({ player1: 'A', player2: 'B', skins: true, skins_carryover: 'no' }).skinsCarryover, true);
  assert.equal(cleanStart({ player1: 'A', player2: 'B', skins: false, skins_carryover: false }).skinsCarryover, true);
  assert.equal(cleanStart({ player1: 'A', player2: 'B', skins: true, skins_carryover: false }).skinsCarryover, false);
});

// Minimal D1 stand-in that records statements.
function fakeDb(row = null) {
  const ran = [];
  const stmt = (sql) => ({
    sql, args: [],
    bind(...a) { this.args = a; return this; },
    async first() { return row; },
    async all() { return { results: [] }; },
    async run() { ran.push({ sql, args: this.args }); return {}; },
  });
  return { ran, prepare: stmt, async batch(list) { list.forEach((s) => ran.push({ sql: s.sql, args: s.args })); } };
}

await test('Free round: off stores the rule, default stores nothing', async () => {
  const base = { orgId: 'org_1', courseId: 'crs_1', entries: [{ team_name: 'A', players: ['A'] }, { team_name: 'B', players: ['B'] }], holes: 9, pars: Array(9).fill(4), games: ['match_play', 'skins'] };
  const db1 = fakeDb();
  await createGroupRound(db1, base);
  assert.ok(!db1.ran.some((s) => /bet_config_json/.test(s.sql)));
  const db2 = fakeDb();
  await createGroupRound(db2, { ...base, skinsCarryover: false });
  const upd = db2.ran.find((s) => /bet_config_json/.test(s.sql));
  assert.ok(upd, 'bet_config_json written');
  assert.deepEqual(JSON.parse(upd.args[0]), { skins_carryover: false });
});

const req = (body) => ({ json: async () => body });
const ctx = (db, body) => ({ env: { DB: db }, params: { eventId: 'evt_1' }, request: req(body) });
const EVENT = { id: 'evt_1', scorer_token: null, bet_config_json: '{"multipliers":{"skins":2}}' };

await test('game settings: a non-boolean is refused before any write', async () => {
  const db = fakeDb(EVENT);
  const res = await saveGameSettings(ctx(db, { enabled_games: ['stroke_play', 'skins'], skins_carryover: 'yes' }));
  assert.equal(res.status, 400);
  assert.equal(db.ran.length, 0);
});

await test('game settings: false saved, other bet settings kept; missing leaves it alone', async () => {
  const db = fakeDb(EVENT);
  const res = await saveGameSettings(ctx(db, { enabled_games: ['stroke_play', 'skins'], skins_carryover: false }));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.skins_carryover, false);
  const upd = db.ran.find((s) => /SET bet_config_json/.test(s.sql));
  assert.deepEqual(JSON.parse(upd.args[0]), { multipliers: { skins: 2 }, skins_carryover: false });
  assert.equal(upd.args[1], 'evt_1');

  const db2 = fakeDb({ ...EVENT, bet_config_json: '{"skins_carryover":false}' });
  const res2 = await saveGameSettings(ctx(db2, { enabled_games: ['stroke_play', 'skins'] }));
  assert.equal((await res2.json()).skins_carryover, false);
  assert.ok(!db2.ran.some((s) => /SET bet_config_json/.test(s.sql)));
});

if (failed) { console.log(`${failed} failed`); process.exitCode = 1; }
