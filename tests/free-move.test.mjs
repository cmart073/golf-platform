// FL-115: a paid group set to Free. The owner is asked first and told what goes,
// its rounds from before get 30 days, and back on a paid plan nothing was lost.
// A group that started on Free still clears after 72 hours. Runs the real
// routes and the real clean-up on an in-memory SQLite built from every migration.
// Run: node tests/free-move.test.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { onRequestPatch } from '../functions/manage/api/orgs/[orgId]/season.js';
import { onRequestGet as summary } from '../functions/manage/api/orgs/[orgId]/summary.js';
import { onRequestGet as card } from '../functions/api/score/match/[scorerToken]/context.js';
import * as free from '../functions/_free_retention.js';

const root = fileURLToPath(new URL('..', import.meta.url));
let passed = 0;
const t = async (name, fn) => { try { await fn(); passed += 1; console.log('PASS', name); } catch (e) { console.error(`FAIL ${name}`); throw e; } };
const H = 3600000; const DAY = 24 * H; const iso = (ms) => new Date(ms).toISOString();

function d1({ without = null } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  const dir = join(root, 'migrations');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql') && !(without && x.startsWith(without))).sort()) db.exec(readFileSync(join(dir, f), 'utf8'));
  db.exec("DELETE FROM organizations WHERE id = 'org_demo_00000001'");
  const go = (sql, a) => ({ meta: { changes: Number(db.prepare(sql).run(...a).changes) } });
  const stmt = (sql, a = []) => ({ bind: (...b) => stmt(sql, b), first: async () => db.prepare(sql).get(...a) ?? null, all: async () => ({ results: db.prepare(sql).all(...a) }), run: async () => go(sql, a), _go: () => go(sql, a) });
  return { raw: db, prepare: (sql) => stmt(sql), async batch(l) { db.exec('BEGIN'); try { const o = l.map((s) => s._go()); db.exec('COMMIT'); return o; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
}
function world(opts) {
  const DB = d1(opts); const now = Date.now();
  const org = (id, plan, age = 400 * DAY) => DB.raw.prepare('INSERT INTO organizations (id, slug, name, group_plan, season_tracking, created_at) VALUES (?, ?, ?, ?, 1, ?)').run(id, id, `Group ${id}`, plan, iso(now - age));
  const round = (id, o, age, { scored = age, parent = null } = {}) => {
    DB.raw.prepare("INSERT INTO events (id, org_id, slug, name, holes, status, created_at, scorer_token, parent_event_id) VALUES (?, ?, ?, ?, 9, 'completed', ?, ?, ?)").run(id, o, id, id, iso(now - age), `tok${id}`.padEnd(32, 'x'), parent);
    DB.raw.prepare("INSERT INTO teams (id, event_id, team_name, players_json, access_token) VALUES (?, ?, 'Ann', '[\"Ann\"]', ?)").run(`t${id}`, id, `a${id}`);
    if (scored != null) DB.raw.prepare('INSERT INTO hole_scores (id, team_id, hole_number, strokes, updated_at) VALUES (?, ?, 1, 4, ?)').run(`h${id}`, `t${id}`, iso(now - scored));
  };
  const ask = async (route, id, body, user = { isOwner: true }) => {
    const data = { user: { email: 'x@example.test', ...user }, access: { owner: !!user.isOwner } };
    const r = await route({ request: new Request('https://owner.fairwayslive.com/x', { method: body ? 'PATCH' : 'GET', body: body && JSON.stringify(body) }), env: { DB }, params: { orgId: id }, data });
    return { ...(await r.json()), status: r.status };
  };
  const set = (id, plan, yes = true, user) => ask(onRequestPatch, id, { group_plan: plan, ...(yes ? { confirm_free: true } : {}) }, user);
  const sweep = (at = Date.now()) => free.runSweep({ DB, FREE_RETENTION_ENABLED: '1' }, { nowMs: at, limit: 50 });
  const rounds = (id) => DB.raw.prepare('SELECT id FROM events WHERE org_id = ? ORDER BY id').all(id).map((r) => r.id);
  const scores = () => Number(DB.raw.prepare('SELECT COUNT(*) AS n FROM hole_scores').get().n);
  const open = async (id) => (await card({ request: new Request('https://fairwayslive.com/x'), env: { DB }, params: { scorerToken: `tok${id}`.padEnd(32, 'x') }, data: {}, waitUntil() {} })).status;
  const plan = (id) => DB.raw.prepare('SELECT group_plan, free_since FROM organizations WHERE id = ?').get(id);
  return { DB, now, org, round, ask, set, sweep, rounds, scores, open, plan };
}

await t('a paid group with old rounds set to Free by mistake and set back: nothing is lost', async () => {
  for (const was of ['foursome', 'crew', 'league', 'trip', 'full', 'outing', 'free']) {
    const w = world(); w.org('g', was); w.round('r1', 'g', 7 * DAY); w.round('r2', 'g', 200 * DAY); w.round('r3', 'g', 90 * DAY, { scored: null });
    assert.equal((await w.set('g', 'group_free')).status, 200);
    for (const at of [0, H, 73 * H, 29 * DAY]) assert.equal((await w.sweep(w.now + at)).rounds_removed, 0, `${was} ${at}`);
    assert.equal(await w.open('r1'), 200, 'the card still opens'); assert.equal(await w.open('r3'), 200);
    assert.equal((await w.set('g', was === 'free' ? 'full' : was)).status, 200); assert.equal(w.plan('g').free_since, null);
    await w.sweep(w.now + 400 * DAY); assert.deepEqual(w.rounds('g'), ['r1', 'r2', 'r3']); assert.equal(w.scores(), 2);
  }
});

await t('the owner is asked first and told what goes; nothing at all is saved before the yes', async () => {
  const w = world(); w.org('g', 'crew'); w.round('r1', 'g', 7 * DAY); w.round('r2', 'g', 8 * DAY); w.round('r2b', 'g', 8 * DAY, { parent: 'r2' });
  w.DB.raw.exec("INSERT INTO courses (id, org_id, name) VALUES ('c', 'g', 'Muni'); INSERT INTO org_members (id, org_id, email) VALUES ('m', 'g', 'a@example.test')");
  const r = await w.ask(onRequestPatch, 'g', { group_plan: 'group_free', season_tracking: false, aliases: 'A = B' });
  assert.equal(r.status, 409); const { kept_until, ...goes } = r.free_check; assert.deepEqual(goes, { name: 'Group g', rounds: 2, courses: 1, logins: 1, keep_days: 30 });
  assert.ok(Math.abs(Date.parse(kept_until) - w.now - 30 * DAY) < 5000);
  const row = w.DB.raw.prepare('SELECT * FROM organizations').get(); assert.equal(row.group_plan, 'crew'); assert.equal(row.season_tracking, 1); assert.equal(row.player_aliases_json, null);
  for (const yes of ['true', 1, null]) assert.equal((await w.ask(onRequestPatch, 'g', { group_plan: 'group_free', confirm_free: yes })).status, 409);
  assert.equal((await w.set('g', 'group_free', true, {})).status, 403, 'an organizer can\u2019t, and isn\u2019t told'); assert.equal((await w.set('g', 'group_free', false, {})).free_check, undefined);
  // No question between paid plans, from Free to Free, or for a new empty one.
  for (const p of ['foursome', 'full']) assert.equal((await w.set('g', p, false)).status, 200);
  await w.set('g', 'group_free'); assert.equal((await w.set('g', 'group_free', false)).status, 200);
  w.org('new', 'free', 0); assert.equal((await w.set('new', 'group_free', false)).status, 200);
});

await t('after 30 days the old rounds go, and then the group; each round has at least its 72 hours', async () => {
  const w = world(); w.org('g', 'crew'); w.round('old', 'g', 7 * DAY); await w.set('g', 'group_free');
  await w.sweep(w.now + 30 * DAY - 60000); assert.deepEqual(w.rounds('g'), ['old']);
  // Somebody scores on it on day 29: 72 hours from then.
  w.DB.raw.prepare("UPDATE hole_scores SET updated_at = ? WHERE id = 'hold'").run(iso(w.now + 29 * DAY));
  await w.sweep(w.now + 31 * DAY); assert.deepEqual(w.rounds('g'), ['old']);
  const out = await w.sweep(w.now + 32 * DAY + H); assert.deepEqual([out.rounds_removed, out.groups_removed], [1, 1]); assert.equal(w.plan('g'), undefined);
});

await t('a round made on Free after the move has 72 hours, like any other', async () => {
  const w = world(); w.org('g', 'crew'); w.round('old', 'g', 20 * DAY); await w.set('g', 'group_free');
  w.DB.raw.prepare('UPDATE organizations SET free_since = ?').run(iso(w.now - 10 * DAY)); // it moved ten days ago
  w.round('new', 'g', 80 * H); w.round('day2', 'g', 80 * H, { parent: 'old' });
  assert.equal(await w.open('new'), 410); assert.equal(await w.open('old'), 200); assert.equal(await w.open('day2'), 200, 'a day of an older event goes with it');
  await w.sweep(); assert.deepEqual(w.rounds('g'), ['day2', 'old']);
});

await t('a round made in the very second of the move is kept, however its time is written', async () => {
  for (const at of ['2026-12-01T10:00:00.900Z', '2026-12-01T10:00:00.100Z', '2026-12-01 10:00:00']) {
    const w = world(); w.org('g', 'group_free'); w.round('r', 'g', 7 * DAY); w.DB.raw.prepare('UPDATE events SET created_at = ?').run(at);
    w.DB.raw.exec("UPDATE organizations SET free_since = '2026-12-01T10:00:00.500Z'; UPDATE hole_scores SET updated_at = '2026-12-01T10:00:00.000Z'");
    const now = Date.parse('2026-12-20T00:00:00Z'); assert.equal((await free.freeStatus(w.DB, { id: 'r' }, now)).expired, false, at); await w.sweep(now); assert.deepEqual(w.rounds('g'), ['r'], at);
  }
});

await t('a group that started on Free still clears after 72 hours, also when Free is saved again', async () => {
  const w = world(); w.org('f', 'group_free', 100 * H); w.round('r', 'f', 73 * H); w.org('e', 'group_free', 73 * H); w.org('young', 'group_free', 71 * H); w.round('fresh', 'young', 71 * H);
  await w.set('f', 'group_free'); assert.equal(w.plan('f').free_since, null); assert.equal(await w.open('r'), 410);
  const out = await w.sweep(); assert.deepEqual([out.rounds_removed, out.groups_removed], [1, 2]); assert.deepEqual(w.rounds('young'), ['fresh']);
});

await t('a paid group with no rounds set to Free keeps its courses and logins for the 30 days', async () => {
  const w = world(); w.org('g', 'crew'); w.DB.raw.exec("INSERT INTO courses (id, org_id, name) VALUES ('c', 'g', 'Muni')");
  const ask = await w.set('g', 'group_free', false); assert.equal(ask.status, 409); assert.equal(ask.free_check.rounds, 0);
  await w.set('g', 'group_free'); await w.sweep(w.now + 29 * DAY); assert.ok(w.plan('g')); await w.sweep(w.now + 31 * DAY); assert.equal(w.plan('g'), undefined);
});

await t('set to paid and to Free again while the clean-up is running: the delete itself looks again', async () => {
  const w = world(); w.org('g', 'group_free'); w.round('r', 'g', 7 * DAY);
  const gone = await free.deleteStatements(w.DB, 'r', iso(w.now)); assert.ok(gone.length > 10);
  await w.set('g', 'crew'); await w.set('g', 'group_free'); // between the look and the delete
  await w.DB.batch(await free.deleteStatements(w.DB, 'r', iso(w.now))); assert.deepEqual(w.rounds('g'), ['r']); assert.equal(w.scores(), 1);
  assert.equal(w.DB.raw.prepare('SELECT COUNT(*) AS n FROM removed_rounds').get().n, 0);
  assert.equal(await free.deleteFreeEvent(w.DB, 'r', w.now), false); assert.equal(await free.deleteEmptyFreeOrg(w.DB, 'g', w.now), false);
});

await t('the owner sees until when they are kept, on the organization\u2019s page', async () => {
  const w = world(); w.org('g', 'crew'); w.round('a', 'g', 7 * DAY); w.round('b', 'g', 9 * DAY); assert.equal((await w.ask(summary, 'g')).free_kept, null);
  await w.set('g', 'group_free'); w.round('later', 'g', -2000);
  const s = await w.ask(summary, 'g'); assert.equal(s.free_kept.rounds, 2); assert.ok(Math.abs(Date.parse(s.free_kept.until) - w.now - 30 * DAY) < 5000);
  await w.set('g', 'foursome'); assert.equal((await w.ask(summary, 'g')).free_kept, null);
  w.org('f', 'group_free'); w.round('x', 'f', H); assert.equal((await w.ask(summary, 'f')).free_kept, null);
});

await t('before migration 0040: no paid group can be set to Free, all else works as it did', async () => {
  const w = world({ without: '0040' }); w.org('g', 'crew'); w.round('r', 'g', 7 * DAY); w.org('f', 'group_free'); w.round('x', 'f', 73 * H);
  const r = await w.set('g', 'group_free'); assert.equal(r.status, 503); assert.match(r.error, /Nothing was changed/);
  assert.equal((await w.set('g', 'league')).status, 200); assert.equal((await w.set('f', 'group_free')).status, 200); assert.equal((await w.ask(summary, 'f')).free_kept, null);
  assert.equal(await w.open('x'), 410); await w.sweep(); assert.deepEqual(w.rounds('g'), ['r']); assert.deepEqual(w.rounds('f'), []);
});

await t('600 made-up groups: what is hidden, listed and deleted all follow one rule', async () => {
  let seed = 115; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const w = world(); const keep = [];
  for (let i = 0; i < 600; i++) {
    const g = `g${i}`; const plan = ['group_free', 'group_free', 'crew'][rnd(3)]; const moved = rnd(2) ? rnd(40 * 24) * H + 1800000 : null;
    w.org(g, plan); if (moved != null) w.DB.raw.prepare('UPDATE organizations SET free_since = ? WHERE id = ?').run(iso(w.now - moved), g);
    const age = rnd(50 * 24) * H; const scored = rnd(4) ? rnd(age / H + 1) * H : null; w.round(`r${i}`, g, age, { scored });
    const last = Math.min(age, scored ?? age); // hours since anything happened
    const stays = plan === 'crew' || last < 72 * H || (moved != null && age > moved && moved < 30 * DAY);
    keep.push([`r${i}`, stays]);
  }
  for (const [id, stays] of keep.slice(0, 200)) assert.equal(await w.open(id), stays ? 200 : 410, id);
  for (let n = 0; n < 20; n++) await w.sweep(w.now);
  const left = new Set(w.DB.raw.prepare('SELECT id FROM events').all().map((r) => r.id));
  for (const [id, stays] of keep) assert.equal(left.has(id), stays, id);
  assert.ok(keep.some(([, s]) => s) && keep.some(([, s]) => !s));
});
console.log(`${passed} checks`);
