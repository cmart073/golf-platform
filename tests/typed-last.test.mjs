// FL-84: the score typed last wins, whatever order the saves arrive in.
// Runs the real scorecard routes on an in-memory SQLite built from every
// migration. Run: node tests/typed-last.test.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const root = fileURLToPath(new URL('..', import.meta.url));
const route = (p) => import(`../functions/api/${p}`);
const team = { hole: await route('score/[accessToken]/hole.js'), players: await route('score/[accessToken]/players-hole.js'), ctx: await route('score/[accessToken]/context.js'), yh: await route('score/[accessToken]/your-hole.js'), mul: await route('score/[accessToken]/mulligan.js') };
const match = { hole: await route('score/match/[scorerToken]/hole.js'), bbb: await route('score/match/[scorerToken]/bbb.js'), wolf: await route('score/match/[scorerToken]/wolf.js'), press: await route('score/match/[scorerToken]/press.js'), ctx: await route('score/match/[scorerToken]/context.js') };
const override = await route('../manage/api/events/[eventId]/teams/[teamId]/override.js');
const { deleteStatements } = await import('../functions/_free_retention.js');

let passed = 0;
const t = async (name, fn) => { try { await fn(); passed += 1; } catch (e) { console.error(`FAIL ${name}`); throw e; } };

function d1({ skip = [] } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  const dir = join(root, 'migrations');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql') && !skip.includes(x)).sort()) db.exec(readFileSync(join(dir, f), 'utf8'));
  const stmt = (sql, args = []) => ({
    bind(...a) { return stmt(sql, a); },
    async first() { return db.prepare(sql).get(...args) ?? null; },
    async all() { return { results: db.prepare(sql).all(...args) }; },
    async run() { db.prepare(sql).run(...args); return {}; },
    _go() { const s = db.prepare(sql); return /^\s*SELECT/i.test(sql) ? { results: s.all(...args) } : { results: [], meta: s.run(...args) }; },
  });
  return {
    raw: db,
    prepare: (sql) => stmt(sql),
    async batch(list) {
      db.exec('BEGIN');
      try { const out = list.map((s) => s._go()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}

function seed(opts) {
  const DB = d1(opts);
  DB.raw.exec(`INSERT INTO organizations (id, slug, name, group_plan) VALUES ('o1', 'lg', 'League', 'group_free')`);
  DB.raw.exec(`INSERT INTO courses (id, org_id, name) VALUES ('c1', 'o1', 'Course')`);
  DB.raw.exec(`INSERT INTO events (id, org_id, course_id, slug, name, holes, status, created_at, scorer_token, scoring_mode, event_type, balls_counted, enabled_games_json)
               VALUES ('e1', 'o1', 'c1', 'r1', 'Round', 9, 'live', '${new Date().toISOString()}', 'MAIN', 'single', 'weekly_match', 1, '["stroke_play","bingo","bango","bongo","wolf","match_play","jeff_martin"]')`);
  for (let h = 1; h <= 9; h++) DB.raw.exec(`INSERT INTO event_holes (id, event_id, hole_number, par) VALUES ('h${h}', 'e1', ${h}, 4)`);
  for (const x of ['A', 'B']) DB.raw.exec(`INSERT INTO teams (id, event_id, team_name, access_token, players_json, created_at) VALUES ('${x}', 'e1', '${x}', 'tok${x}', '["P1","P2"]', '2026-01-01')`);
  const post = async (mod, params, body) => {
    const res = await mod.onRequestPost({ env: { DB }, params, request: new Request('https://x.test/', { method: 'POST', body: JSON.stringify(body) }) });
    return { status: res.status, ...(await res.json()) };
  };
  const get = async (mod, params) => (await mod.onRequestGet({ env: { DB }, params, request: new Request('https://x.test/') })).json();
  const A = { accessToken: 'tokA' }; const M = { scorerToken: 'MAIN' };
  const score = (h = 1, id = 'A') => DB.raw.prepare('SELECT strokes FROM hole_scores WHERE team_id = ? AND hole_number = ?').get(id, h)?.strokes ?? null;
  return { DB, post, get, A, M, score, team: (b) => post(team.hole, A, { hole_number: 1, ...b }), group: (s) => post(match.hole, M, { hole_number: 1, scores: s }) };
}

const NOW = Date.now();
const ago = (s) => NOW - s * 1000;

await t('an older score that arrives late is refused, and the answer says what stayed', async () => {
  const s = seed();
  await s.team({ strokes: 6, typed_at: ago(10) });
  const r = await s.team({ strokes: 5, typed_at: ago(60) });
  assert.equal(r.status, 200); assert.equal(s.score(), 6);
  assert.deepEqual(r.cells, { 't:A:h:1': { v: 6, t: ago(10) } });
  await s.team({ strokes: 4, typed_at: ago(5) });
  assert.equal(s.score(), 4);
});

await t('a resend after a lost answer does not undo a later correction', async () => {
  const s = seed();
  await s.team({ strokes: 5, typed_at: ago(60) });
  await s.team({ strokes: 6, typed_at: ago(30) });
  await s.team({ strokes: 5, typed_at: ago(60) });
  assert.equal(s.score(), 6);
});

await t('only the time counts: nothing else a phone says lets an older score in', async () => {
  const s = seed();
  const { cells } = await s.team({ strokes: 7, typed_at: ago(10) });
  await s.team({ strokes: 6, typed_at: ago(60), base: cells['t:A:h:1'].t });
  assert.equal(s.score(), 7);
});

await t('a score saved before this went live counts as typed when it was saved', async () => {
  const s = seed();
  const at = new Date(ago(30)).toISOString();
  s.DB.raw.exec(`INSERT INTO hole_scores (id, team_id, hole_number, strokes, updated_at, updated_by) VALUES ('x1', 'A', 1, 6, '${at}', 'team'), ('x2', 'A', 2, 9, '${at}', 'admin'), ('x3', 'A', 3, 6, 'not a time', 'team')`);
  s.DB.raw.exec(`INSERT INTO player_hole_scores (id, team_id, hole_number, player_index, strokes, updated_at) VALUES ('p1', 'A', 4, 0, 6, '${at}')`);
  const r = await s.team({ strokes: 5, typed_at: ago(60) });
  assert.deepEqual(r.cells['t:A:h:1'], { v: 6, t: ago(30) }, 'to the millisecond');
  assert.equal((await s.group([{ team_id: 'A', strokes: 5, typed_at: ago(60) }])).cells['t:A:h:1'].v, 6);
  await s.team({ strokes: 4, typed_at: ago(20) }); assert.equal(s.score(), 4, 'typed after it: goes in');
  const p = (h, b) => s.post(team.players, s.A, { hole_number: h, ...b });
  await p(2, { strokes: [3, null], typed_at: [ago(60), null] });
  assert.equal(s.score(2), 9, "an organizer's fix from before stays over an older player score");
  assert.equal((await s.team({ hole_number: 3, strokes: 5, typed_at: ago(60) })).status, 200);
  assert.equal(s.score(3), 5, 'a time nobody can read is no reason to refuse');
  assert.equal((await p(4, { strokes: [5, null], typed_at: [ago(60), null] })).cells['t:A:p:4:0'].v, 6);
  await p(4, { strokes: [5, null], typed_at: [ago(20), null] }); assert.equal(s.score(4), 5);
});

await t('a clock in the future counts as now, so the next score can still win', async () => {
  const s = seed();
  await s.team({ strokes: 5, typed_at: NOW + 9e6 });
  await new Promise((r) => setTimeout(r, 5));
  await s.team({ strokes: 6 });
  assert.equal(s.score(), 6);
});

await t('a page from before this (no times): last to arrive wins, as it was', async () => {
  const s = seed();
  await s.team({ strokes: 5 }); await s.team({ strokes: 6 }); assert.equal(s.score(), 6);
  await s.team({ strokes: 4, typed_at: 'junk' }); assert.equal(s.score(), 4);
});

await t('group card: each box is decided on its own', async () => {
  const s = seed();
  await s.group([{ team_id: 'B', strokes: 3, typed_at: ago(5) }]);
  const r = await s.group([{ team_id: 'A', strokes: 5, typed_at: ago(60) }, { team_id: 'B', strokes: 7, typed_at: ago(60) }]);
  assert.equal(s.score(1, 'A'), 5); assert.equal(s.score(1, 'B'), 3);
  assert.equal(r.saved, 1); assert.equal(r.cells['t:B:h:1'].v, 3);
  const log = s.DB.raw.prepare("SELECT after_json FROM audit_log WHERE entity_id = 'B'").all();
  assert.equal(log.length, 1, 'a refused score is not in the change log');
});

await t('best ball: two phones, a player each; the team score adds up from both', async () => {
  const s = seed();
  const p = (b) => s.post(team.players, s.A, { hole_number: 1, ...b });
  await p({ strokes: [null, 3], typed_at: [null, ago(5)] });
  const r = await p({ strokes: [5, null], typed_at: [ago(60), null] });
  assert.equal(r.team_score, 3); assert.equal(s.score(), 3);
  await p({ strokes: [null, null], typed_at: [null, ago(2)] }); // Bob cleared
  assert.equal(s.score(), 5);
  const late = await p({ strokes: [null, 3], typed_at: [null, ago(50)] }); // Bob's old 3 again
  assert.equal(late.cells['t:A:p:1:1'].v, null, 'a cleared box stays cleared');
  assert.equal(s.score(), 5);
  await p({ strokes: [6, 7] }); // a page from before this
  assert.equal(s.score(), 6);
  assert.equal((await p({ strokes: [null, null], typed_at: [null, null] })).status, 400);
});

await t("an organizer's fix is not undone by a phone's older score", async () => {
  const s = seed();
  await s.post(override, { eventId: 'e1', teamId: 'A' }, { hole_number: 1, strokes: 7 });
  await s.team({ strokes: 5, typed_at: ago(60) });
  assert.equal(s.score(), 7);
  await s.post(team.players, s.A, { hole_number: 1, strokes: [4, null], typed_at: [ago(60), null] });
  assert.equal(s.score(), 7, 'nor by an older best ball score');
  await new Promise((r) => setTimeout(r, 5));
  await s.team({ strokes: 5 });
  assert.equal(s.score(), 5, 'a newer one still goes in');
});

await t('Bingo: only the game that was tapped changes; Wolf: typed last', async () => {
  const s = seed();
  await s.post(match.bbb, s.M, { hole_number: 1, bango: 'B', typed_at: { bango: ago(5) } });
  await s.post(match.bbb, s.M, { hole_number: 1, bingo: 'A', bango: 'A', typed_at: { bingo: ago(60), bango: ago(60) } });
  await s.post(match.wolf, s.M, { hole_number: 1, wolf_team_id: 'A', partner_team_id: null, typed_at: ago(5) });
  await s.post(match.wolf, s.M, { hole_number: 1, wolf_team_id: 'A', partner_team_id: 'B', typed_at: ago(60) });
  let c = await s.get(match.ctx, s.M);
  assert.deepEqual(c.bbb[1], { bingo: 'A', bango: 'B' });
  assert.equal(c.wolf_picks[0].partner_team_id, null);
  assert.equal(c.typed['g:1:bango'], ago(5));
  await s.post(match.bbb, s.M, { hole_number: 1, bingo: 'B' }); // a page from before this sets all three
  c = await s.get(match.ctx, s.M);
  assert.deepEqual(c.bbb[1], { bingo: 'B' });
});

await t('your hole: typed last, also when cleared', async () => {
  const s = seed();
  const y = (b) => s.post(team.yh, s.A, { hole_number: 1, ...b });
  await y({ player_index: 1, typed_at: ago(60) });
  await y({ player_index: null, typed_at: ago(5) });
  const r = await y({ player_index: 1, typed_at: ago(60) });
  assert.deepEqual(r.your_holes, {});
});

await t('a press or mulligan sent twice counts once', async () => {
  const s = seed();
  const press = { team_id: 'A', game_type: 'match_play', hole_number: 1, op_id: 'press-0001' };
  await s.post(match.press, s.M, press); assert.equal((await s.post(match.press, s.M, press)).status, 200);
  assert.equal((await s.get(match.ctx, s.M)).presses.length, 1);
  const m = (op_id, delta = 1) => s.post(team.mul, s.A, { player_index: 0, hole_number: 1, delta, op_id });
  await m('mull-0001'); assert.equal((await m('mull-0001')).mulligans[0].used_count, 1);
  assert.equal((await m('mull-0002')).mulligans[0].used_count, 2);
  assert.equal((await m('mull-0003')).status, 400, 'the cap still holds');
  assert.equal((await m('mull-0002')).mulligans[0].used_count, 2, 'a resend at the cap is not an error');
});

await t('the card says when each box was typed, for this team only', async () => {
  const s = seed();
  await s.group([{ team_id: 'A', strokes: 5, typed_at: ago(9) }, { team_id: 'B', strokes: 5, typed_at: ago(9) }]);
  assert.deepEqual((await s.get(team.ctx, s.A)).typed, { 't:A:h:1': ago(9) });
});

await t('before migration 0039 everything still saves', async () => {
  const s = seed({ skip: ['0039_score_stamps.sql'] });
  await s.team({ strokes: 6, typed_at: ago(5) }); await s.team({ strokes: 5, typed_at: ago(60) });
  assert.equal(s.score(), 5);
  await s.post(team.players, s.A, { hole_number: 2, strokes: [4, null], typed_at: [ago(5), null] });
  assert.equal(s.score(2), 4);
  await s.post(match.press, s.M, { team_id: 'A', game_type: 'match_play', hole_number: 1, op_id: 'press-0009' });
  assert.equal((await s.get(match.ctx, s.M)).presses.length, 1);
  assert.deepEqual((await s.get(team.ctx, s.A)).typed, {});
  await s.DB.batch(await deleteStatements(s.DB, 'e1').then((l) => l.map((x) => x)));
});

await t('deleting a Free round takes its times with it', async () => {
  const s = seed();
  await s.team({ strokes: 6 });
  await s.DB.batch(await deleteStatements(s.DB, 'e1'));
  assert.equal(s.DB.raw.prepare('SELECT COUNT(*) AS n FROM score_stamps').get().n, 0);
});

console.log(`typed-last: ${passed} passed`);
