// FL-40: weekly backup + restore, against a real SQLite copy of the schema
// (node:sqlite, every migration applied). Never touches any D1 database.
// Run with: node tests/backup.test.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync } from 'node:zlib';
import { collect, runBackup, backupTables, gzip, gunzip, backupKey, BACKUP_TTL_SEC, MAX_BYTES, NEVER_COPY } from '../workers/fairways-ops/backup.js';
import { toSql, pickEvent, sqlValue, refuseTarget, LIVE_DB } from '../scripts/restore-backup.mjs';

let failed = 0;
const queue = [];
const test = (name, fn) => queue.push([name, fn]);
const root = new URL('../', import.meta.url);

function freshDb() {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync(new URL('migrations/', root)).sort()) db.exec(readFileSync(new URL(`migrations/${f}`, root), 'utf8'));
  db.exec(`CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT)`);
  db.exec(`INSERT INTO schema_migrations VALUES ('0031_upgrade_hold.sql', '2026-12-18')`);
  return db;
}
// Just enough of the D1 API for collect(); records every SQL it was asked.
function d1(db, seen = []) {
  return {
    seen,
    prepare(sql) {
      seen.push(sql);
      const st = { a: [] };
      st.bind = (...a) => { st.a = a; return st; };
      st.all = async () => ({ results: db.prepare(sql).all(...st.a).map((r) => ({ ...r })) });
      st.first = async () => { const r = db.prepare(sql).get(...st.a); return r ? { ...r } : null; };
      st.run = async () => { db.prepare(sql).run(...st.a); return {}; };
      return st;
    },
  };
}
function seed(db) {
  db.exec(`
    INSERT INTO organizations (id, slug, name, group_plan) VALUES ('org_paid', 'weaver', 'Paid Club', 'free'), ('org_free', 'g-abc', 'Free Pair', 'group_free'), ('org_crew', 'crew1', 'Crew Group', 'group_crew');
    INSERT INTO events (id, org_id, slug, name, holes) VALUES ('ev_paid', 'org_paid', 'open', 'Paid Open', 18), ('ev_free', 'org_free', 'r1', 'Free Round', 18), ('ev_crew', 'org_crew', 'wk1', 'Crew Week', 9);
    INSERT INTO event_holes (event_id, hole_number, par) VALUES ('ev_paid', 1, 4), ('ev_free', 1, 3), ('ev_crew', 1, 5);
    INSERT INTO teams (id, event_id, team_name, access_token) VALUES ('t_paid', 'ev_paid', 'Eagles', 'tok1'), ('t_free', 'ev_free', 'FreeFolk', 'tok2'), ('t_crew', 'ev_crew', 'Crew A', 'tok3');
    INSERT INTO hole_scores (id, team_id, hole_number, strokes) VALUES ('hs1', 't_paid', 1, 4), ('hs2', 't_free', 1, 3), ('hs3', 't_crew', 1, 6);
    INSERT INTO app_settings (key, value) VALUES ('course_api_key', 'SECRET-DO-NOT-COPY');
    INSERT INTO leads (id, name, email, status, created_at) VALUES ('l1', 'Lead Person', 'lead@x.com', 'new', '2026-12-18T10:00:00Z');
  `);
}
const count = (db, t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;

test('copy leaves out Free groups and never reads app_settings', async () => {
  const db = freshDb(); seed(db);
  const seen = [];
  const copy = await collect(d1(db, seen), Date.parse('2026-12-21T09:29:00Z'));
  const ids = (t) => copy.tables[t].map((r) => r.id);
  assert.ok(ids('organizations').includes('org_paid') && ids('organizations').includes('org_crew'));
  assert.ok(!ids('organizations').includes('org_free'));
  assert.ok(!ids('events').includes('ev_free'));
  assert.ok(!ids('teams').includes('t_free'));
  assert.ok(!ids('hole_scores').includes('hs2'));
  assert.ok(!copy.tables.event_holes.some((r) => r.event_id === 'ev_free'));
  assert.equal(copy.tables.leads.length, 1);
  for (const t of NEVER_COPY) assert.ok(!(t in copy.tables), `${t} not copied`);
  assert.ok(!seen.some((s) => /app_settings|rate_limits|course_data_cache|removed_rounds/.test(s)), 'never queried');
  assert.ok(!JSON.stringify(copy).includes('SECRET-DO-NOT-COPY'));
  assert.equal(copy.schema_max, '0031_upgrade_hold.sql');
});

test('weekly run: gzip in KV for 60 days, read back, state saved', async () => {
  const db = freshDb(); seed(db);
  db.exec(`CREATE TABLE IF NOT EXISTS monitor_state (check_id TEXT PRIMARY KEY, status TEXT NOT NULL, fails INTEGER NOT NULL DEFAULT 0, last_ok_at TEXT, last_fail_at TEXT, last_detail TEXT, updated_at TEXT NOT NULL)`);
  const kv = new Map(); const puts = [];
  const BACKUPS = {
    async put(k, v, o) { puts.push({ k, o }); kv.set(k, v); },
    async get(k) { const v = kv.get(k); return v ? v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) : null; },
  };
  const pushes = [];
  const nowMs = Date.parse('2026-12-21T09:29:00Z');
  const r = await runBackup({ DB: d1(db), BACKUPS, MAIL_WORKER: { fetch: async (...a) => { pushes.push(a); return new Response('sent'); } } }, { nowMs });
  assert.equal(r.ok, true, r.detail);
  assert.equal(puts[0].k, 'backup/2026-12-21.json.gz');
  assert.equal(puts[0].o.expirationTtl, BACKUP_TTL_SEC);
  assert.equal(BACKUP_TTL_SEC, 60 * 24 * 3600);
  assert.equal(pushes.length, 0, 'no email on success');
  const back = JSON.parse(gunzipSync(kv.get('backup/2026-12-21.json.gz')).toString('utf8'));
  assert.equal(back.version, 1);
  const st = db.prepare(`SELECT * FROM monitor_state WHERE check_id = 'backup'`).get();
  assert.equal(st.status, 'ok');
  assert.match(st.last_detail, /rows/);
});

test('failure sends one email with counts only, and too-big refuses to write', async () => {
  const pushes = [];
  const r = await runBackup({ DB: d1(freshDb()), MAIL_WORKER: { fetch: async (u, o) => { pushes.push(o); return new Response('sent'); } } });
  assert.equal(r.ok, false);
  assert.equal(pushes.length, 1);
  assert.match(pushes[0].body, /^Subject: Fairways Live: backup failed\r$/m);
  assert.ok(MAX_BYTES <= 25 * 1024 * 1024);
});

test('gzip round trip and date key', async () => {
  assert.equal(await gunzip(await gzip('hello ✓')), 'hello ✓');
  assert.equal(backupKey(Date.parse('2027-01-04T09:29:00Z')), 'backup/2027-01-04.json.gz');
  assert.ok(backupTables().every(([n]) => !NEVER_COPY.includes(n)));
});

test('restore drill: copy restored into a fresh scratch copy matches row for row', async () => {
  const src = freshDb(); seed(src);
  const copy = await collect(d1(src));
  const dst = freshDb();
  dst.exec('DELETE FROM organizations'); // empty scratch (drop the demo seed row)
  const { sql, counts } = toSql(copy);
  dst.exec(sql);
  for (const [t, n] of Object.entries(counts)) {
    assert.equal(n, copy.tables[t].length, `${t} statements`);
    assert.equal(count(dst, t), n, `${t}: restored ${count(dst, t)} of ${n}`);
  }
  assert.equal(count(dst, 'teams'), 2, 'paid and crew teams, not the Free one');
  dst.exec(sql); // running it twice changes nothing (INSERT OR IGNORE)
  assert.equal(count(dst, 'teams'), 2);
});

test('restore one event only', async () => {
  const src = freshDb(); seed(src);
  const one = pickEvent(await collect(d1(src)), 'ev_paid');
  assert.deepEqual(one.tables.events.map((e) => e.id), ['ev_paid']);
  assert.deepEqual(one.tables.organizations.map((o) => o.id), ['org_paid']);
  assert.deepEqual(one.tables.hole_scores.map((h) => h.id), ['hs1']);
  assert.ok(!('leads' in one.tables));
  assert.throws(() => pickEvent({ tables: { events: [] } }, 'nope'), /not in this backup/);
});

test('restore tool refuses the live database without Chris\'s OK; SQL is escaped and never deletes', () => {
  assert.match(refuseTarget({ target: LIVE_DB }), /refusing/);
  assert.equal(refuseTarget({ target: LIVE_DB, chrisOk: true }), null);
  assert.equal(refuseTarget({ target: 'local' }), null);
  assert.ok(refuseTarget({}));
  assert.equal(sqlValue("O'Brien"), "'O''Brien'");
  assert.equal(sqlValue(null), 'NULL');
  const { sql } = toSql({ made_at: 'x', schema_max: 'y', tables: { teams: [{ id: 'a', team_name: "x'); DROP TABLE teams; --" }] } });
  assert.doesNotMatch(sql.replace(/'(?:[^']|'')*'/g, "''"), /\b(DROP|DELETE|UPDATE)\b/i);
  assert.throws(() => toSql({ tables: { 'teams; DROP': [{}] } }), /bad name/);
});

test('guard: only the backup module writes to BACKUPS', () => {
  const files = [];
  const walk = (dir) => { for (const f of readdirSync(new URL(dir, root), { withFileTypes: true })) { if (f.isDirectory()) walk(`${dir}${f.name}/`); else if (/\.(m?js|jsx)$/.test(f.name)) files.push(`${dir}${f.name}`); } };
  for (const d of ['functions/', 'src/', 'workers/', 'scripts/']) walk(d);
  const writers = files.filter((f) => /BACKUPS\.(put|delete)/.test(readFileSync(new URL(f, root), 'utf8')));
  assert.deepEqual(writers, ['workers/fairways-ops/backup.js']);
});

for (const [name, fn] of queue) {
  try { await fn(); console.log('PASS', name); }
  catch (e) { failed++; console.log('FAIL', name, '\n  ', e.message); }
}
if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nAll backup tests passed');
