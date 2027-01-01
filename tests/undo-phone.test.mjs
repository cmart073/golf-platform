// FL-93: the phone's own code (src/offline/outbox.js) against the real
// scorecard routes, with signal that comes and goes, for every way a tap, a
// waiting tap and an Undo can cross with another phone or the organizer.
//
// The right answer is always the same: the newest score nobody took back.
// Run: node tests/undo-phone.test.mjs [seconds of random play per card]
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import './fake-idb.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const load = (p) => import(`../functions/${p}`);
const routes = {
  hole: await load('api/score/[accessToken]/hole.js'),
  'players-hole': await load('api/score/[accessToken]/players-hole.js'),
  'match/hole': await load('api/score/match/[scorerToken]/hole.js'),
};
const override = await load('manage/api/events/[eventId]/teams/[teamId]/override.js');
const SECONDS = Number(process.argv[2] || 2);

function d1() {
  const db = new DatabaseSync(':memory:');
  const dir = join(root, 'migrations');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) db.exec(readFileSync(join(dir, f), 'utf8'));
  const stmt = (sql, a = []) => ({
    bind: (...b) => stmt(sql, b),
    async first() { return db.prepare(sql).get(...a) ?? null; },
    async all() { return { results: db.prepare(sql).all(...a) }; },
    async run() { return { meta: db.prepare(sql).run(...a) }; },
    go() { const s = db.prepare(sql); return /^\s*SELECT/i.test(sql) ? { results: s.all(...a) } : { results: [], meta: s.run(...a) }; },
  });
  return {
    raw: db, prepare: (s) => stmt(s),
    async batch(l) { db.exec('BEGIN'); try { const o = l.map((s) => s.go()); db.exec('COMMIT'); return o; } catch (e) { db.exec('ROLLBACK'); throw e; } },
  };
}

function round(balls) {
  const DB = d1(); const x = (s) => DB.raw.exec(s);
  x("INSERT INTO organizations (id, slug, name, group_plan) VALUES ('o1','lg','League','group_free')");
  x("INSERT INTO courses (id, org_id, name) VALUES ('c1','o1','C')");
  x(`INSERT INTO events (id, org_id, course_id, slug, name, holes, status, created_at, scorer_token, scoring_mode, event_type, balls_counted, enabled_games_json)
     VALUES ('e1','o1','c1','r1','R',9,'live','${new Date().toISOString()}','MAIN','single','weekly_match',${balls},'["stroke_play"]')`);
  for (let h = 1; h <= 9; h++) x(`INSERT INTO event_holes (id, event_id, hole_number, par) VALUES ('h${h}','e1',${h},4)`);
  for (const t of ['A', 'B']) x(`INSERT INTO teams (id, event_id, team_name, access_token, players_json, created_at) VALUES ('${t}','e1','${t}','tok${t}','["P1","P2"]','2026-01-01')`);
  const call = async (mod, params, body) => {
    const res = await mod.onRequestPost({ env: { DB }, params, request: new Request('https://x.test/', { method: 'POST', body: JSON.stringify(body) }) });
    return { status: res.status, body: await res.json() };
  };
  const post = (path, body) => {
    const m = /score\/(match\/)?([^/]+)\/(.+)$/.exec(path);
    return call(routes[(m[1] || '') + m[3]], { accessToken: m[2], scorerToken: m[2] }, body);
  };
  const team = () => DB.raw.prepare("SELECT strokes FROM hole_scores WHERE team_id='A' AND hole_number=1").get()?.strokes ?? null;
  const player = (i = 0) => DB.raw.prepare("SELECT strokes FROM player_hole_scores WHERE team_id='A' AND hole_number=1 AND player_index=?").get(i)?.strokes ?? null;
  return { DB, post, team, player, fix: (strokes) => call(override, { eventId: 'e1', teamId: 'A' }, { hole_number: 1, strokes }) };
}

// ── The air between the phone and the server ──
const air = { mode: 'up', on: null, sent: [] };
globalThis.fetch = async (path, o) => {
  if (air.mode === 'down') throw new TypeError('Failed to fetch');
  const b = o?.body ? JSON.parse(o.body) : null;
  if (!b) return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  air.sent.push(b);
  const r = await air.on.post(String(path), b);
  if (air.mode === 'lose') throw new TypeError('the answer was lost');
  return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'Content-Type': 'application/json' } });
};
const box = await import('../src/offline/outbox.js');
const store = await import('../src/offline/store.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ids = 0;
const newId = () => `phone-tap-${String(++ids).padStart(6, '0')}`;

const KINDS = {
  team: { api: 'hole', cell: 't:A:h:1', token: 'tokA', body: (c) => ['/api/score/tokA/hole', { hole_number: 1, ...c }] },
  'best ball': {
    api: 'players', cell: 't:A:p:1:0', token: 'tokA', size: 2,
    body: (c) => ['/api/score/tokA/players-hole', Object.fromEntries(Object.entries({ strokes: null, typed_at: null, tap: null, undo: null, before: null, ...c }).map(([k, v]) => [k, [v, null]]).concat([['hole_number', 1]]))],
  },
  group: { api: 'hole', cell: 't:A:h:1', token: 'MAIN', group: true, body: (c) => ['/api/score/match/MAIN/hole', { hole_number: 1, scores: [{ team_id: 'A', ...c }] }] },
};

async function table(kind) {
  const k = KINDS[kind];
  const s = round(k.api === 'players' ? 1 : 0);
  await store.editRows((rows) => ({ del: rows.map((r) => r.id) }));
  air.on = s; air.mode = 'up'; air.sent = [];
  const card = { token: k.token, group: !!k.group, event_id: 'e1', team_id: k.group ? null : 'A' };
  const g = {
    s, k,
    now: () => (k.api === 'players' ? s.player() : s.team()),
    // This phone. was: what it showed before the tap, as the page tells it.
    async tap(v, { was = null, again } = {}) {
      await sleep(2); const id = newId(); let ok; const kept = new Promise((r) => { ok = r; });
      const answer = box.save({ card, api: k.api, hole: 1, size: k.size, cells: { [k.cell]: { v, id, ...(again ? { again } : {}) } }, onStored: ok });
      await kept; return { id, was, answer };
    },
    async undo(l) {
      await sleep(2); let ok; const kept = new Promise((r) => { ok = r; });
      box.takeBack({ card, api: k.api, hole: 1, size: k.size, cell: k.cell, ids: l.ids || [l.id], was: l.was, onStored: ok }); await kept;
    },
    // The other phone: typed now, arrives when send() is called.
    async types(v) { await sleep(2); const c = { strokes: v, typed_at: Date.now(), tap: newId() }; return { ...c, send: () => s.post(...k.body(c)) }; },
    async other(v) { const c = await g.types(v); const r = await c.send(); assert.equal(r.status, 200); return c; },
    async takesBack(c) { const r = await s.post(...k.body({ strokes: null, typed_at: -1, undo: [c.tap] })); assert.equal(r.status, 200); },
    async organizer(v) { await sleep(2); assert.equal((await s.fix(v)).status, 200); await sleep(2); },
    signal(mode) { air.mode = mode; if (mode === 'up') box.drain({ now: true }); },
    async settle() {
      for (let i = 0; i < 600 && (await store.listRows()).length; i++) { if (i % 20 === 0) box.drain({ now: true, refused: true }); await sleep(3); }
      assert.equal((await store.listRows()).length, 0, 'everything went in');
    },
    async ends(v, why) { g.signal('up'); await g.settle(); assert.equal(g.now(), v, why); },
  };
  return g;
}

let passed = 0; const failed = [];
const t = async (name, fn) => { try { await fn(); passed += 1; } catch (e) { failed.push(name); console.error(`FAIL ${name}: ${String(e.message).split('\n')[0]}`); } };

for (const kind of Object.keys(KINDS)) {
  const it = (name, fn) => t(`${kind}: ${name}`, async () => fn(await table(kind)));

  // One phone.
  for (const undoIn of ['before the signal is back', 'after the 5 went in', 'after the 5 went in but its answer was lost']) {
    await it(`8, then 5 with no signal, Undo ${undoIn}: the 8`, async (g) => {
      g.signal('down'); await g.tap(8); const l = await g.tap(5, { was: 8 });
      if (undoIn !== 'before the signal is back') { g.signal(/lost/.test(undoIn) ? 'lose' : 'up'); await sleep(40); if (!/lost/.test(undoIn)) await g.settle(); assert.equal(g.now(), 5); }
      await g.undo(l); await g.ends(8);
    });
  }
  await it('8 in, 5 with no signal, Undo: the 8', async (g) => { await g.tap(8); await g.settle(); g.signal('down'); await g.undo(await g.tap(5, { was: 8 })); await g.ends(8); });
  await it('8, 5, 3 with no signal, Undo: the 5', async (g) => { g.signal('down'); await g.tap(8); await g.tap(5); await g.undo(await g.tap(3, { was: 5 })); await g.ends(5); });
  await it('8, 5, Undo, 3, Undo with no signal: the 8', async (g) => {
    g.signal('down'); await g.tap(8); await g.undo(await g.tap(5, { was: 8 })); await g.undo(await g.tap(3, { was: 8 })); await g.ends(8);
  });
  await it('5, Undo, 6 with no signal: the 6', async (g) => { g.signal('down'); await g.undo(await g.tap(5)); await g.tap(6); await g.ends(6); });
  await it('the same number twice, Undo: what was there before both', async (g) => {
    await g.tap(8); await g.settle();
    for (const mode of ['up', 'down', 'lose']) {
      g.signal(mode); const a = await g.tap(5, { was: 8 }); const b = await g.tap(5, { was: 8, again: [a.id] });
      if (mode === 'up') await g.settle();
      await g.undo({ ...b, ids: [a.id, b.id] }); await g.ends(8, mode);
    }
  });

  // With another phone.
  await it("their 6 not seen here, my 5 got in but its answer was lost, Undo: the 6", async (g) => {
    await g.other(6); g.signal('lose'); const l = await g.tap(5); await sleep(30); assert.equal(g.now(), 5); await g.undo(l); await g.ends(6);
  });
  await it('their 6 waits for signal, my 5 and Undo go first: the 6 still goes in', async (g) => {
    const six = await g.types(6); await g.undo(await g.tap(5)); await g.settle(); assert.equal(g.now(), null); await six.send(); await g.ends(6);
  });
  await it('the same, and the Undo comes after the 6', async (g) => {
    const six = await g.types(6); const l = await g.tap(5); await g.settle(); await six.send(); assert.equal(g.now(), 5, 'typed last'); await g.undo(l); await g.ends(6);
  });
  await it('the same with no signal here either', async (g) => {
    const six = await g.types(6); g.signal('down'); await g.undo(await g.tap(5)); g.signal('up'); await g.settle(); await six.send(); await g.ends(6);
  });
  await it('5 waits here, they say 7, then 6 and Undo here: the 7', async (g) => {
    g.signal('down'); await g.tap(5); await g.other(7); await g.undo(await g.tap(6, { was: 5 })); await g.ends(7);
  });
  await it('5 waits here, they say 7, the 6 goes in, then Undo: the 7', async (g) => {
    g.signal('down'); await g.tap(5); await g.other(7); const l = await g.tap(6, { was: 5 }); g.signal('up'); await g.settle(); await g.undo(l); await g.ends(7);
  });
  await it('they say 7, then 5 waits here, then 6 and Undo here: the 5', async (g) => {
    g.signal('down'); await g.other(7); await g.tap(5); await g.undo(await g.tap(6, { was: 5 })); await g.ends(5);
  });
  await it('their score after my tap stays, Undo or not', async (g) => { const l = await g.tap(5); await g.other(7); await g.undo(l); await g.ends(7); });
  await it('an Undo of a tap that never got in leaves their score, and their own Undo still works', async (g) => {
    const four = await g.other(4); g.signal('down'); await g.undo(await g.tap(5)); await g.ends(4); await g.takesBack(four); assert.equal(g.now(), null);
  });
  await it('both take theirs back: blank, and an earlier score of anyone comes back', async (g) => {
    await g.other(3); const six = await g.other(6); const l = await g.tap(5, { was: 6 }); await g.settle(); await g.takesBack(six); await g.undo(l); await g.ends(3);
  });
  if (kind !== 'best ball') {
    await it("the organizer's 4 stays under 5, 6 and Undo with no signal", async (g) => {
      g.signal('down'); await g.tap(5); await g.organizer(4); await g.undo(await g.tap(6, { was: 5 })); await g.ends(4);
    });
    await it("my tap over the organizer's 4, Undo: the 4", async (g) => { await g.organizer(4); g.signal('lose'); const l = await g.tap(6); await sleep(30); await g.undo(l); await g.ends(4); });
  }

  // The page put back to the one from before while an Undo waits: it sends the
  // waiting box with its value and time only.
  await it('an Undo sent by the page from before takes nobody\'s score away', async (g) => {
    await g.other(6); g.signal('down'); await g.undo(await g.tap(5)); await sleep(5);
    const [row] = await store.listRows(); const c = row.cells[g.k.cell];
    const r = await g.s.post(...g.k.body({ strokes: c.v, typed_at: c.t })); assert.equal(r.status, 200);
    assert.equal(g.now(), 6); assert.equal(r.body.cells[g.k.cell].v, 6, 'and it is told what stands');
  });

  await it('and it still takes back the tap it was about', async (g) => {
    await g.other(6); const l = await g.tap(5); await g.settle(); assert.equal(g.now(), 5); g.signal('down'); await g.undo(l); await sleep(5);
    const [row] = await store.listRows(); const c = row.cells[g.k.cell];
    await g.s.post(...g.k.body({ strokes: c.v, typed_at: c.t })); assert.equal(g.now(), 6);
  });

  // Anything, in any order, for a while.
  await it('random play, 0 wrong', async () => {
    let x = 7 + kind.length; const rnd = (n) => { x = (x * 1103515245 + 12345) % 2147483648; return Math.floor((x / 2147483648) * n); };
    const end = Date.now() + SECONDS * 1000; let rounds = 0;
    while (Date.now() < end) {
      const g = await table(kind); const log = []; const all = []; const late = []; let last = null; rounds += 1;
      const mine = (v, id) => all.push({ v, id, at: Date.now() });
      for (let i = 0; i < 12; i++) {
        const w = rnd(12); const v = 1 + rnd(9);
        if (w < 3) { last = await g.tap(v); mine(v, last.id); log.push(`A${v}`); }
        else if (w < 5 && last) { await g.undo(last); all.find((e) => e.id === last.id).gone = true; last = null; log.push('undo'); }
        else if (w < 7) { const c = await g.types(10 + v); mine(10 + v, c.tap); if (rnd(2)) { late.push(c); log.push(`(B${10 + v})`); } else { await c.send(); log.push(`B${10 + v}`); } }
        else if (w === 7 && late.length) { await late.splice(rnd(late.length), 1)[0].send(); log.push('B lands'); }
        else if (w === 8 && kind !== 'best ball') { await g.organizer(v); mine(v, 'org'); log.push(`org${v}`); }
        else { g.signal(['up', 'down', 'lose'][rnd(3)]); log.push(air.mode); await sleep(rnd(6)); }
      }
      g.signal('up'); await g.settle(); for (const c of late) await c.send();
      const want = all.filter((e) => !e.gone).at(-1)?.v ?? null;
      assert.equal(g.now(), want, `${log.join(' ')}: ${g.now()}, right is ${want}`);
      if (kind === 'best ball') assert.equal(g.s.team(), want, `the team score: ${log.join(' ')}`);
    }
    assert.ok(rounds > 5);
  });
}

// ── Best ball: the team score ──
const players = async (balls) => {
  const s = round(balls); let at = Date.now() - 60_000;
  const p = (i, v, more = {}) => { at += 1000; const two = (y) => [0, 1].map((k) => (k === i ? y ?? null : null)); return s.post('/api/score/tokA/players-hole', { hole_number: 1, strokes: two(v), typed_at: two(more.undo ? -1 : at), tap: two(more.undo ? null : more.id), undo: two(more.undo) }); };
  return { s, p };
};
await t("best ball: Undo of the score that made the team score gives the organizer's own back", async () => {
  const { s, p } = await players(2); s.DB.raw.exec("INSERT INTO hole_scores (id, team_id, hole_number, strokes, updated_at, updated_by) VALUES ('x','A',1,7,'2026-12-01T00:00:00.000Z','admin')");
  await p(0, 4, { id: newId() }); assert.equal(s.team(), 7); const id = newId(); await p(1, 5, { id }); assert.equal(s.team(), 9);
  await p(1, null, { undo: [id] }); assert.equal(s.team(), 7); assert.equal(s.player(0), 4); assert.equal(s.player(1), null);
});
await t("best ball: an organizer's score that was already the same number is theirs too", async () => {
  const { s, p } = await players(1); const id = newId(); await p(0, 5, { id }); await s.fix(5); await p(0, null, { undo: [id] }); assert.equal(s.team(), 5);
});
await t('best ball: an Undo that changes no box leaves a team score made some other way', async () => {
  const { s, p } = await players(2); await s.post('/api/score/tokA/hole', { hole_number: 1, strokes: 4 });
  await p(0, null, { undo: ['never-here-01'] }); assert.equal(s.team(), 4);
});
await t('best ball: two players, two phones, one Undo: the other player and the count stay right', async () => {
  const { s, p } = await players(1); const id = newId(); await p(0, 6); await p(1, 4, { id }); assert.equal(s.team(), 4); await p(1, null, { undo: [id] }); assert.equal(s.team(), 6);
});

if (failed.length) { console.error(`undo-phone: ${passed} passed, ${failed.length} FAILED`); process.exit(1); }
console.log(`undo-phone: ${passed} passed`);
process.exit(0);
