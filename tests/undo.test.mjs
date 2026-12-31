// FL-93: Undo takes back one tap and nothing else, whatever order things
// arrive in. Runs the real scorecard routes on an in-memory SQLite built from
// every migration, then the pure rules for which hole a card is on.
// Run: node tests/undo.test.mjs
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


const { playOrder, nextOpenHole, openingHole, padNumbers, scoreName } = await import('../src/scorecard/holes.js');
let ids = 0;
const id = () => `tap-id-${String(++ids).padStart(6, '0')}`;

// The same story on all three cards. tap(v, at, id), undo(ids, was, at).
const CARDS = {
  team: (s) => ({
    send: (b) => s.team(b),
    box: (r) => r.cells['t:A:h:1'], now: () => s.score(),
  }),
  'best ball': (s) => ({
    send: ({ strokes, typed_at, tap, undo }) => s.post(team.players, s.A, { hole_number: 1, strokes: [strokes, null], typed_at: [typed_at, null], tap: [tap, null], undo: [undo ?? null, null] }),
    box: (r) => r.cells['t:A:p:1:0'], now: () => s.DB.raw.prepare("SELECT strokes FROM player_hole_scores WHERE team_id = 'A' AND hole_number = 1 AND player_index = 0").get()?.strokes ?? null,
  }),
  group: (s) => ({
    send: (b) => s.group([{ team_id: 'A', ...b }]),
    box: (r) => r.cells['t:A:h:1'], now: () => s.score(),
  }),
};
for (const [name, make] of Object.entries(CARDS)) {
  const card = () => {
    const s = seed(); const c = make(s);
    return { s, ...c, tap: (strokes, at, tap = id()) => c.send({ strokes, typed_at: at, tap }), undo: (undo, was) => c.send({ strokes: was, typed_at: -1, undo }) };
  };

  await t(`${name}: Undo of the first score goes back to blank`, async () => {
    const c = card(); const a = id();
    const r = await c.tap(5, ago(20), a);
    assert.equal(c.box(r).was, null, 'the answer says the box was empty');
    const u = await c.undo([a], null);
    assert.equal(u.status, 200); assert.equal(c.now(), null); assert.equal(c.box(u).v, null);
  });

  await t(`${name}: Undo of a change gives the number before it`, async () => {
    const c = card(); const a = id();
    await c.tap(4, ago(30)); const r = await c.tap(7, ago(20), a);
    assert.equal(c.box(r).was, 4);
    await c.undo([a], 4); assert.equal(c.now(), 4);
  });

  await t(`${name}: someone else scored after the tap: Undo leaves that alone`, async () => {
    const c = card(); const a = id();
    await c.tap(5, ago(20), a); await c.tap(7, ago(10));
    const u = await c.undo([a], null);
    assert.equal(c.now(), 7); assert.equal(c.box(u).v, 7, 'and the phone is told so');
  });

  await t(`${name}: the tap never got here: Undo changes nothing, and the tap can't come in late`, async () => {
    const c = card(); const a = id();
    await c.tap(6, ago(40));
    await c.undo([a], null); assert.equal(c.now(), 6);
    await c.tap(5, ago(20), a); assert.equal(c.now(), 6);
    await c.tap(3, ago(5)); assert.equal(c.now(), 3, 'a newer score still goes in');
  });

  await t(`${name}: the same on an empty box`, async () => {
    const c = card(); const a = id();
    await c.undo([a], null); await c.tap(5, ago(20), a);
    assert.equal(c.now(), null);
  });

  await t(`${name}: a late copy of the tap, or of the Undo, does nothing`, async () => {
    const c = card(); const a = id();
    await c.tap(4, ago(30)); await c.tap(5, ago(20), a);
    const undo = () => c.send({ strokes: 4, typed_at: -1, undo: [a] });
    await undo(); await c.tap(5, ago(20), a); await undo(); assert.equal(c.now(), 4);
    await c.tap(8, ago(5)); await undo(); await c.tap(5, ago(20), a); assert.equal(c.now(), 8);
  });

  await t(`${name}: a resend of the tap still says what an Undo would give back`, async () => {
    const c = card(); const a = id();
    await c.tap(4, ago(30)); await c.tap(5, ago(20), a);
    assert.equal(c.box(await c.tap(5, ago(20), a)).was, 4);
  });

  await t(`${name}: Undo from a phone whose clock is ahead still works, and the next score wins`, async () => {
    const c = card(); const a = id();
    await c.tap(5, NOW + 9e6, a); await c.undo([a], null);
    assert.equal(c.now(), null);
    await new Promise((r) => setTimeout(r, 5));
    await c.tap(6, Date.now()); assert.equal(c.now(), 6);
  });

  await t(`${name}: junk in tap or undo is an ordinary save, never an error`, async () => {
    for (const junk of [5, {}, 'x', '; DROP TABLE teams', ['a'], [], [{}], Array(500).fill('zzzzzzzzz')]) {
      const c = card();
      assert.equal((await c.send({ strokes: 5, typed_at: ago(5), tap: junk })).status, 200, JSON.stringify(junk)); assert.equal(c.now(), 5);
      assert.equal((await c.send({ strokes: 6, typed_at: ago(4), undo: junk })).status, 200, JSON.stringify(junk));
    }
  });

  await t(`${name}: a finished round refuses an Undo`, async () => {
    const c = card(); const a = id(); await c.tap(5, ago(20), a);
    c.s.DB.raw.exec("UPDATE events SET status = 'completed'");
    assert.ok((await c.undo([a], null)).status >= 400); assert.equal(c.now(), 5);
  });

  await t(`${name}: any order, any copies: Undo never costs a score typed later, and its tap never comes back`, async () => {
    let x = 7; const rnd = (n) => { x = (x * 1103515245 + 12345) % 2147483648; return Math.floor((x / 2147483648) * n); };
    for (let round = 0; round < 60; round++) {
      const c = card(); const a = id(); const later = [];
      const mine = [() => c.tap(5, ago(50), a), () => c.undo([a], null), () => c.tap(5, ago(50), a)];
      if (rnd(2)) mine.splice(0, 1); // the tap comes only after its Undo
      const theirs = Array.from({ length: rnd(3) }, (_, i) => { const v = 7 + i; const at = ago(40 - i); later.push([at, v]); const tap = id(); return () => c.tap(v, at, tap); });
      const all = [...mine];
      for (const f of theirs) for (let k = 0; k <= rnd(2); k++) all.splice(rnd(all.length + 1), 0, f);
      for (const f of all) await f();
      const want = later.length ? later.sort((p, q) => q[0] - p[0])[0][1] : null;
      assert.equal(c.now(), want, `round ${round}`);
    }
  });
}

await t('best ball: Undo takes the team score with it when too few are left', async () => {
  const s = seed(); const a = id();
  const p = (b) => s.post(team.players, s.A, { hole_number: 1, ...b });
  await p({ strokes: [5, null], typed_at: [ago(20), null], tap: [a, null] }); assert.equal(s.score(), 5);
  await p({ strokes: [null, null], typed_at: [-1, null], undo: [[a], null] });
  assert.equal(s.score(), null, 'no team score from nobody');
});

await t("best ball: that never takes away the organizer's own team score", async () => {
  const s = seed(); const a = id();
  const p = (b) => s.post(team.players, s.A, { hole_number: 1, ...b });
  await p({ strokes: [5, null], typed_at: [ago(20), null], tap: [a, null] });
  await s.post(override, { eventId: 'e1', teamId: 'A' }, { hole_number: 1, strokes: 7 });
  await p({ strokes: [null, null], typed_at: [-1, null], undo: [[a], null] });
  assert.equal(s.score(), 7);
});

await t("an organizer's fix after the tap is not undone", async () => {
  const s = seed(); const a = id();
  await s.team({ strokes: 5, typed_at: ago(20), tap: a });
  await s.post(override, { eventId: 'e1', teamId: 'A' }, { hole_number: 1, strokes: 7 });
  await s.team({ strokes: null, typed_at: -1, undo: [a] });
  assert.equal(s.score(), 7);
});

await t('a card can only undo its own boxes', async () => {
  const s = seed(); const a = id();
  await s.post(team.hole, { accessToken: 'tokB' }, { hole_number: 1, strokes: 4, typed_at: ago(20), tap: a });
  await s.team({ strokes: null, typed_at: -1, undo: [a] });
  assert.equal(s.score(1, 'B'), 4);
});

await t('a deleted team leaves its name, players and number of scores in the change log, and no taps', async () => {
  const del = await route('../manage/api/events/[eventId]/teams/[teamId]/delete.js'); const s = seed(); const gone = (p) => del.onRequestDelete({ env: { DB: s.DB }, params: p });
  await s.team({ strokes: 5, typed_at: ago(20), tap: id() }); await s.team({ hole_number: 2, strokes: 4, typed_at: ago(10), tap: id() });
  assert.equal((await gone({ eventId: 'other', teamId: 'A' })).status, 404); assert.equal((await gone({ eventId: 'e1', teamId: 'A' })).status, 200);
  const rows = s.DB.raw.prepare("SELECT actor, before_json FROM audit_log WHERE entity_type = 'team' AND action = 'delete'").all();
  assert.deepEqual(rows.map((r) => [r.actor, JSON.parse(r.before_json)]), [['admin', { team_name: 'A', players: ['P1', 'P2'], scores: 2 }]]);
  assert.equal(s.DB.raw.prepare("SELECT COUNT(*) AS n FROM score_stamps WHERE cell LIKE '%t:A:%'").get().n, 0);
});

await t('an Undo is in the change log', async () => {
  const s = seed(); const a = id();
  await s.group([{ team_id: 'A', strokes: 5, typed_at: ago(20), tap: a }]);
  await s.group([{ team_id: 'A', strokes: null, typed_at: -1, undo: [a] }]);
  const log = s.DB.raw.prepare("SELECT action, before_json FROM audit_log WHERE entity_id = 'A' ORDER BY rowid").all();
  assert.deepEqual(log.map((l) => l.action), ['create', 'delete']);
  assert.match(log[1].before_json, /5/);
});

await t('a page from before this can still not blank a box by accident', async () => {
  const s = seed();
  await s.team({ strokes: 5, typed_at: ago(9) });
  for (const strokes of [null, undefined, '', 0]) assert.equal((await s.team({ strokes })).status, 400, String(strokes));
  assert.equal(s.score(), 5);
});

// ── Which hole ──
const at = (...full) => (h) => full.includes(h);
await t('play order from any starting hole', () => {
  assert.deepEqual(playOrder(7, 9), [7, 8, 9, 1, 2, 3, 4, 5, 6]);
  for (const bad of [0, null, undefined, 19, 'x']) assert.equal(playOrder(bad, 18)[0], 1);
});
await t('a card opens where play is', () => {
  const o = playOrder(1, 9);
  assert.equal(openingHole(o, at(), at()), 1, 'nothing yet');
  assert.equal(openingHole(o, at(1, 2), at(1, 2)), 3);
  assert.equal(openingHole(o, at(1, 2), at(1, 2, 3)), 3, 'someone still missing on 3');
  assert.equal(openingHole(o, at(1, 3), at(1, 2, 3)), 4, 'a pick-up on 2 does not pull it back');
  assert.equal(openingHole(o, at(...o), at(...o)), 9, 'all done');
  assert.equal(openingHole(o, at(9), at(9)), 1, 'only the last one: from the start');
  assert.equal(openingHole(playOrder(7, 9), at(7, 8, 9), at(7, 8, 9)), 1, 'shotgun: round the turn');
  assert.equal(openingHole(playOrder(7, 9), at(), at()), 7);
});
await t('the next hole is the next open one, round to the start, or none', () => {
  const o = playOrder(1, 9);
  assert.equal(nextOpenHole(o, 3, at(3, 4)), 5); assert.equal(nextOpenHole(o, 9, at(9, 1)), 2);
  assert.equal(nextOpenHole(o, 9, () => true), null);
});
await t('the pad has the likely numbers, none under 1', () => {
  assert.deepEqual(padNumbers(4), [3, 4, 5, 6]); assert.deepEqual(padNumbers(4, true), [2, 3, 4, 5, 6]);
  assert.deepEqual(padNumbers(3, true), [1, 2, 3, 4, 5]); assert.deepEqual(padNumbers(undefined), [3, 4, 5, 6]);
  assert.deepEqual([[1, 3], [2, 5], [3, 4], [4, 4], [6, 4], [9, 4]].map(([s, p]) => scoreName(s, p)), ['Ace', 'Albatross', 'Birdie', 'Par', 'Double', '+5']);
});

const { slip } = await import('../src/scorecard/doubleTap.js');
await t('a second tap of the same thumb counts only on the same thing', () => {
  const a = { x: 100, y: 200, at: 1000, on: 'panel', by: 'touch' }; const b = (o) => ({ x: 104, y: 205, at: 1200, on: 'Dan 4', by: 'touch', ...o });
  assert.equal(slip(a, b()), true, 'what was behind the panel');
  assert.equal(slip(a, b({ on: 'panel' })), false, 'the same button again');
  assert.equal(slip(a, b({ at: 1501 })), false, 'half a second later');
  assert.equal(slip(a, b({ y: 260 })), false, 'the next player down');
  assert.equal(slip(a, b({ by: 'mouse' })), false, 'a finger and a mouse are two');
  const m = { ...a, by: 'mouse' };
  assert.equal(slip(m, b({ by: 'mouse', count: 2 })), true, 'a double click with a mouse');
  assert.equal(slip(m, b({ by: 'mouse', count: 1 })), false, 'two clicks of their own');
  assert.equal(slip(null, b()), false, 'the first tap of all');
});

console.log(`undo: ${passed} passed`);
