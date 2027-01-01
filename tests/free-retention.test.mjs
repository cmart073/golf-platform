// FL-19: Free rounds are cleared 72 hours after the last score.
// Runs the real SQL against an in-memory SQLite built from every migration.
// Run: node tests/free-retention.test.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import {
  parseTime, lastActivity, freeStatus, freeExpiredReply, findExpired, findEmptyFreeOrgs,
  deleteFreeEvent, deleteEmptyFreeOrg, runSweep, wasRemoved, maybeSweep, FREE_TTL_MS,
  heldOrgIds, heldGroups,
} from '../functions/_free_retention.js';

const root = fileURLToPath(new URL('..', import.meta.url));
let passed = 0;
const t = async (name, fn) => { await fn(); passed++; console.log('PASS', name); };

// Minimal D1 over node:sqlite (prepare/bind/first/all/run/batch).
function d1() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  const dir = join(root, 'migrations');
  for (const f of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
    db.exec(readFileSync(join(dir, f), 'utf8'));
  }
  db.exec("DELETE FROM organizations WHERE id = 'org_demo_00000001'"); // 0002 seed
  const stmt = (sql, args = []) => ({
    sql, args,
    bind(...a) { return stmt(sql, a); },
    async first() { return db.prepare(sql).get(...args) ?? null; },
    async all() { return { results: db.prepare(sql).all(...args) }; },
    async run() { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
    _run() { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
  });
  return {
    raw: db,
    prepare: (sql) => stmt(sql),
    async batch(list) {
      db.exec('BEGIN');
      try { const out = list.map(s => s._run()); db.exec('COMMIT'); return out; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}

const H = 3600 * 1000;
const NOW = Date.parse('2026-12-20T12:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();
const count = (db, sql, ...a) => db.raw.prepare(sql).get(...a).n;

function seedOrg(db, id, plan, createdMs = NOW - 500 * H) {
  db.raw.prepare("INSERT INTO organizations (id, slug, name, created_at, group_plan, season_tracking) VALUES (?, ?, ?, ?, ?, 1)")
    .run(id, `slug-${id}`, `Org ${id}`, iso(createdMs), plan);
  db.raw.prepare("INSERT INTO courses (id, org_id, name) VALUES (?, ?, 'Course')").run(`c-${id}`, id);
  db.raw.prepare("INSERT INTO course_holes (id, course_id, hole_number, par) VALUES (?, ?, 1, 4)").run(`ch-${id}`, `c-${id}`);
  db.raw.prepare("INSERT INTO seasons (id, org_id, name) VALUES (?, ?, 'Season')").run(`s-${id}`, id);
  db.raw.prepare("INSERT INTO org_members (id, org_id, email) VALUES (?, ?, ?)").run(`m-${id}`, id, `${id}@example.test`);
}

// One event with one team, a hole, a score (optional) and the side rows.
function seedEvent(db, id, orgId, { createdMs, scoreMs = null, parent = null, format = 'iso' } = {}) {
  const created = format === 'sqlite' ? iso(createdMs).replace('T', ' ').slice(0, 19) : iso(createdMs);
  db.raw.prepare(`INSERT INTO events (id, org_id, course_id, slug, name, holes, status, created_at, scorer_token, parent_event_id)
                  VALUES (?, ?, ?, ?, ?, 18, 'live', ?, ?, ?)`)
    .run(id, orgId, `c-${orgId}`, `r-${id}`, `Round ${id}`, created, `tok-${id}`, parent);
  db.raw.prepare("INSERT INTO event_holes (id, event_id, hole_number, par) VALUES (?, ?, 1, 4)").run(`eh-${id}`, id);
  db.raw.prepare("INSERT INTO teams (id, event_id, team_name, access_token) VALUES (?, ?, 'Pat', ?)").run(`t-${id}`, id, `at-${id}`);
  if (scoreMs != null) {
    db.raw.prepare("INSERT INTO hole_scores (id, team_id, hole_number, strokes, updated_at) VALUES (?, ?, 1, 4, ?)").run(`hs-${id}`, `t-${id}`, iso(scoreMs));
    db.raw.prepare("INSERT INTO game_points (id, event_id, team_id, hole_number, game_type, points) VALUES (?, ?, ?, 1, 'skins', 1)").run(`gp-${id}`, id, `t-${id}`);
  }
  db.raw.prepare("INSERT INTO audit_log (id, event_id, entity_type, action, actor) VALUES (?, ?, 'hole', 'set', 'scorer')").run(`a-${id}`, id);
  db.raw.prepare("INSERT INTO event_view_counts (event_id, day, page, n) VALUES (?, '2026-12-17', 'leaderboard', 3)").run(id);
  db.raw.prepare("INSERT INTO sponsors (id, event_id, logo_url) VALUES (?, ?, 'https://x.test/l.png')").run(`sp-${id}`, id);
}

await t('parses both D1 time formats as UTC', () => {
  assert.equal(parseTime('2026-12-16T13:54:16.067Z'), Date.parse('2026-12-16T13:54:16.067Z'));
  assert.equal(parseTime('2026-12-16 13:54:16'), Date.parse('2026-12-16T13:54:16Z'));
  assert.equal(parseTime(null), null);
  assert.equal(parseTime('nonsense'), null);
});

await t('71h59m after the last score is kept, 72h01m is expired', async () => {
  const db = d1();
  seedOrg(db, 'f1', 'group_free');
  seedEvent(db, 'e1', 'f1', { createdMs: NOW - 100 * H, scoreMs: NOW - (71 * H + 59 * 60000) });
  assert.equal((await freeStatus(db, { id: 'e1' }, NOW)).expired, false);
  seedEvent(db, 'e2', 'f1', { createdMs: NOW - 100 * H, scoreMs: NOW - (72 * H + 60000) });
  const s = await freeStatus(db, { id: 'e2' }, NOW);
  assert.equal(s.free, true);
  assert.equal(s.expired, true);
  assert.equal(s.expires_at, iso(NOW - 60000));
});

await t('a new score resets the clock', async () => {
  const db = d1();
  seedOrg(db, 'f1', 'group_free');
  seedEvent(db, 'e1', 'f1', { createdMs: NOW - 100 * H, scoreMs: NOW - 80 * H });
  assert.equal((await freeStatus(db, { id: 'e1' }, NOW)).expired, true);
  db.raw.prepare("UPDATE hole_scores SET updated_at = ? WHERE id = 'hs-e1'").run(iso(NOW - H));
  assert.equal((await freeStatus(db, { id: 'e1' }, NOW)).expired, false);
});

await t('an unscored round expires 72h after it was made (either time format)', async () => {
  const db = d1();
  seedOrg(db, 'f1', 'group_free');
  seedEvent(db, 'e1', 'f1', { createdMs: NOW - 73 * H, format: 'sqlite' });
  seedEvent(db, 'e2', 'f1', { createdMs: NOW - 71 * H });
  assert.equal((await freeStatus(db, { id: 'e1' }, NOW)).expired, true);
  assert.equal((await freeStatus(db, { id: 'e2' }, NOW)).expired, false);
});

await t('paid and upgraded groups are never free, even 400 days old', async () => {
  const db = d1();
  seedOrg(db, 'p1', 'free');
  seedOrg(db, 'p2', 'crew');
  seedEvent(db, 'e1', 'p1', { createdMs: NOW - 400 * 24 * H, scoreMs: NOW - 400 * 24 * H });
  seedEvent(db, 'e2', 'p2', { createdMs: NOW - 400 * 24 * H });
  assert.deepEqual(await freeStatus(db, { id: 'e1' }, NOW), { free: false });
  assert.equal(await freeExpiredReply(db, { id: 'e2' }, NOW), null);
  assert.deepEqual(await findExpired(db, NOW), []);
  assert.equal(await deleteFreeEvent(db, 'e1', NOW), false);
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM events'), 2);
});

await t('a child round follows its parent (shared clock)', async () => {
  const db = d1();
  seedOrg(db, 'f1', 'group_free');
  seedEvent(db, 'p', 'f1', { createdMs: NOW - 100 * H, scoreMs: NOW - 90 * H });
  seedEvent(db, 'c', 'f1', { createdMs: NOW - 99 * H, scoreMs: NOW - 2 * H, parent: 'p' });
  assert.equal((await freeStatus(db, { id: 'p' }, NOW)).expired, false);
  assert.equal((await freeStatus(db, { id: 'c' }, NOW)).expired, false);
  db.raw.prepare("UPDATE hole_scores SET updated_at = ? WHERE id = 'hs-c'").run(iso(NOW - 80 * H));
  assert.equal((await freeStatus(db, { id: 'c' }, NOW)).expired, true);
  const found = await findExpired(db, NOW);
  assert.deepEqual(found.map(f => f.id), ['p']);
  assert.equal(found[0].teams, 2);
});

await t('expired reply is a 410 with expired: true', async () => {
  const db = d1();
  seedOrg(db, 'f1', 'group_free');
  seedEvent(db, 'e1', 'f1', { createdMs: NOW - 80 * H });
  const r = await freeExpiredReply(db, { id: 'e1' }, NOW);
  assert.equal(r.status, 410);
  assert.equal((await r.json()).expired, true);
});

await t('test mode deletes nothing', async () => {
  const db = d1();
  seedOrg(db, 'f1', 'group_free');
  seedEvent(db, 'e1', 'f1', { createdMs: NOW - 80 * H, scoreMs: NOW - 79 * H });
  const out = await runSweep({ DB: db }, { nowMs: NOW });
  assert.deepEqual(out, { enabled: false, expired: 1, rounds_removed: 0, groups_removed: 0 });
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM events'), 1);
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM organizations'), 1);
});

await t('deleteFreeEvent clears every row under the round, writes a tombstone, leaves the rest', async () => {
  const db = d1();
  seedOrg(db, 'f1', 'group_free');
  seedOrg(db, 'p1', 'free');
  seedEvent(db, 'old', 'f1', { createdMs: NOW - 90 * H, scoreMs: NOW - 80 * H });
  seedEvent(db, 'kid', 'f1', { createdMs: NOW - 89 * H, scoreMs: NOW - 79 * H, parent: 'old' });
  seedEvent(db, 'new', 'f1', { createdMs: NOW - 5 * H, scoreMs: NOW - H });
  seedEvent(db, 'paid', 'p1', { createdMs: NOW - 900 * H, scoreMs: NOW - 900 * H });
  db.raw.prepare("INSERT INTO player_hole_scores (id, team_id, hole_number, player_index, strokes, updated_at) VALUES ('ph', 't-old', 1, 0, 4, ?)").run(iso(NOW - 80 * H));
  assert.equal(await deleteFreeEvent(db, 'kid', NOW), false, 'only family roots are deleted');
  assert.equal(await deleteFreeEvent(db, 'new', NOW), false, 'not expired');
  assert.equal(await deleteFreeEvent(db, 'old', NOW), true);
  for (const table of ['events', 'teams', 'event_holes', 'audit_log', 'event_view_counts', 'sponsors']) {
    const col = table === 'events' ? 'id' : 'event_id';
    assert.equal(count(db, `SELECT COUNT(*) AS n FROM ${table} WHERE ${col} IN ('old', 'kid')`), 0, table);
    assert.equal(count(db, `SELECT COUNT(*) AS n FROM ${table} WHERE ${col} IN ('new', 'paid')`), 2, table);
  }
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM hole_scores WHERE team_id IN ('t-old', 't-kid')"), 0);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM player_hole_scores"), 0);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM game_points WHERE event_id IN ('old', 'kid')"), 0);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM game_points"), 2);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM removed_rounds"), 2);
  assert.equal(await wasRemoved(db, { orgSlug: 'slug-f1', eventSlug: 'r-old' }), true);
  assert.equal(await wasRemoved(db, { scorerToken: 'tok-kid' }), true);
  assert.equal(await wasRemoved(db, { scorerToken: 'tok-new' }), false);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM organizations"), 2, 'group with a live round stays');
});

await t('an empty Free group goes with its courses, seasons and logins; a paid one never', async () => {
  const db = d1();
  seedOrg(db, 'f1', 'group_free', NOW - 100 * H);
  seedOrg(db, 'young', 'group_free', NOW - 10 * H);
  seedOrg(db, 'p1', 'free', NOW - 1000 * H);
  seedOrg(db, 'f2', 'group_free', NOW - 100 * H);
  seedEvent(db, 'live', 'f2', { createdMs: NOW - H });
  assert.deepEqual((await findEmptyFreeOrgs(db, NOW)).map(o => o.id), ['f1']);
  assert.equal(await deleteEmptyFreeOrg(db, 'p1'), false);
  assert.equal(await deleteEmptyFreeOrg(db, 'f2'), false);
  assert.equal(await deleteEmptyFreeOrg(db, 'f1'), true);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM organizations WHERE id = 'f1'"), 0);
  for (const table of ['courses', 'seasons', 'org_members']) {
    assert.equal(count(db, `SELECT COUNT(*) AS n FROM ${table} WHERE org_id = 'f1'`), 0, table);
    assert.equal(count(db, `SELECT COUNT(*) AS n FROM ${table}`), 3, table);
  }
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM course_holes"), 3);
});

await t('a group that upgrades is never deleted, even mid-sweep', async () => {
  const db = d1();
  seedOrg(db, 'f1', 'group_free');
  seedEvent(db, 'e1', 'f1', { createdMs: NOW - 90 * H, scoreMs: NOW - 80 * H });
  const found = await findExpired(db, NOW);
  assert.equal(found.length, 1);
  db.raw.prepare("UPDATE organizations SET group_plan = 'crew' WHERE id = 'f1'").run();
  assert.equal(await deleteFreeEvent(db, 'e1', NOW), false);
  // And the SQL itself refuses, even if the JS check were skipped.
  const { deleteStatements } = await import('../functions/_free_retention.js');
  await db.batch(await deleteStatements(db, 'e1'));
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM events'), 1);
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM hole_scores'), 1);
  assert.equal(await deleteEmptyFreeOrg(db, 'f1'), false);
});

await t('the switched-on sweep clears expired rounds, then the empty group', async () => {
  const db = d1();
  seedOrg(db, 'f1', 'group_free');
  seedOrg(db, 'p1', 'free');
  seedEvent(db, 'e1', 'f1', { createdMs: NOW - 90 * H, scoreMs: NOW - 80 * H });
  seedEvent(db, 'paid', 'p1', { createdMs: NOW - 900 * H });
  const out = await runSweep({ DB: db, FREE_RETENTION_ENABLED: '1' }, { nowMs: NOW });
  assert.deepEqual(out, { enabled: true, expired: 1, rounds_removed: 1, groups_removed: 1 });
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM organizations'), 1);
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM events'), 1);
  assert.equal(await wasRemoved(db, { orgSlug: 'slug-f1' }), true);
});

await t('maybeSweep runs at most once per window and never throws', async () => {
  const db = d1();
  seedOrg(db, 'f1', 'group_free');
  seedEvent(db, 'e1', 'f1', { createdMs: Date.now() - 90 * H });
  const waits = [];
  const ctx = { env: { DB: db, FREE_RETENTION_ENABLED: '1' }, request: new Request('https://preview.test/'), waitUntil: (p) => waits.push(p) };
  maybeSweep(ctx, 1e15);
  await Promise.all(waits);
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM events'), 0);
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM organizations'), 0, 'empty group went too');
  seedOrg(db, 'f2', 'group_free');
  seedEvent(db, 'e2', 'f2', { createdMs: Date.now() - 90 * H });
  maybeSweep(ctx, 1e15 + 1000); // inside the in-memory minute
  await Promise.all(waits);
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM events'), 1);
  maybeSweep({ env: { DB: db } }, 2e15); // switched off: nothing
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM events'), 1);
  maybeSweep({ env: { DB: { prepare() { throw new Error('down'); } }, FREE_RETENTION_ENABLED: '1' } }, 3e15);
});

// FL-36: an open upgrade request holds the 72-hour delete (up to 14 days).
const D = 24 * H;
function seedLead(db, id, orgId, { createdMs, status = 'new', source = 'season_upgrade' } = {}) {
  db.raw.prepare(`INSERT INTO leads (id, name, email, status, source, created_at, org_id, notes)
                  VALUES (?, 'Mike', 'mike@example.test', ?, ?, ?, ?, 'x')`)
    .run(id, status, source, iso(createdMs), orgId);
}

await t('FL-36: an open upgrade request keeps an old Free round (not found, not deleted, held)', async () => {
  const db = d1();
  seedOrg(db, 'f1', 'group_free');
  seedEvent(db, 'e1', 'f1', { createdMs: NOW - 200 * H, scoreMs: NOW - 150 * H });
  seedLead(db, 'l1', 'f1', { createdMs: NOW - 2 * D });
  assert.deepEqual(await findExpired(db, NOW), []);
  const st = await freeStatus(db, { id: 'e1' }, NOW);
  assert.equal(st.free, true);
  assert.equal(st.held, true);
  assert.equal(st.expired, false);
  assert.equal(st.expires_at, null);
  assert.equal(st.held_until, iso(NOW - 2 * D + 14 * D));
  assert.equal(await freeExpiredReply(db, { id: 'e1' }, NOW), null);
  assert.equal(await deleteFreeEvent(db, 'e1', NOW), false);
  const out = await runSweep({ DB: db, FREE_RETENTION_ENABLED: '1' }, { nowMs: NOW });
  assert.equal(out.rounds_removed, 0);
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM events'), 1);
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM hole_scores'), 1);
  const ids = await heldOrgIds(db, NOW);
  assert.deepEqual([...ids], ['f1']);
  const list = await heldGroups(db, NOW);
  assert.deepEqual(list.map(g => [g.slug, g.rounds]), [['slug-f1', 1]]);
  assert.ok(!JSON.stringify(list).includes('Pat'), 'no player names');
});

await t('FL-36: a closed or booked request, or one 15 days old, holds nothing', async () => {
  for (const [status, ageD] of [['closed', 2], ['booked', 2], ['new', 15]]) {
    const db = d1();
    seedOrg(db, 'f1', 'group_free');
    seedEvent(db, 'e1', 'f1', { createdMs: NOW - 200 * H, scoreMs: NOW - 150 * H });
    seedLead(db, 'l1', 'f1', { createdMs: NOW - ageD * D, status });
    assert.equal((await findExpired(db, NOW)).length, 1, `${status} ${ageD}d`);
    assert.equal((await freeStatus(db, { id: 'e1' }, NOW)).expired, true);
    assert.equal(await deleteFreeEvent(db, 'e1', NOW), true);
  }
});

await t('FL-36: a booking request from another source or another group holds nothing', async () => {
  const db = d1();
  seedOrg(db, 'f1', 'group_free');
  seedOrg(db, 'f2', 'group_free');
  seedEvent(db, 'e1', 'f1', { createdMs: NOW - 200 * H });
  seedLead(db, 'l1', 'f1', { createdMs: NOW - D, source: 'landing' });
  seedLead(db, 'l2', 'f2', { createdMs: NOW - D });
  assert.deepEqual((await findExpired(db, NOW)).map(e => e.id), ['e1']);
});

await t('FL-36: a second request 10 days later does not push past 14 days from the first', async () => {
  const db = d1();
  seedOrg(db, 'f1', 'group_free');
  seedEvent(db, 'e1', 'f1', { createdMs: NOW - 400 * H });
  seedLead(db, 'l1', 'f1', { createdMs: NOW - 16 * D });
  seedLead(db, 'l2', 'f1', { createdMs: NOW - 6 * D });
  assert.equal((await freeStatus(db, { id: 'e1' }, NOW)).held, undefined);
  assert.equal((await findExpired(db, NOW)).length, 1);
  // Once the first falls out of the 30-day window, a new request holds again.
  const later = NOW + 15 * D;
  seedLead(db, 'l3', 'f1', { createdMs: later - D });
  db.raw.prepare("UPDATE leads SET status = 'closed' WHERE id IN ('l1', 'l2')").run();
  assert.equal((await freeStatus(db, { id: 'e1' }, later)).held, true);
});

await t('FL-36: a request that arrives between the find and the delete keeps the whole round', async () => {
  const db = d1();
  seedOrg(db, 'f1', 'group_free');
  seedEvent(db, 'e1', 'f1', { createdMs: NOW - 90 * H, scoreMs: NOW - 80 * H });
  const { deleteStatements } = await import('../functions/_free_retention.js');
  const stmts = await deleteStatements(db, 'e1', iso(NOW));
  assert.equal((await findExpired(db, NOW)).length, 1);
  seedLead(db, 'l1', 'f1', { createdMs: NOW - H });
  await db.batch(stmts);
  for (const table of ['events', 'teams', 'hole_scores', 'game_points', 'event_holes', 'sponsors', 'audit_log']) {
    assert.equal(count(db, `SELECT COUNT(*) AS n FROM ${table}`), 1, table);
  }
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM removed_rounds'), 0, 'no tombstone');
});

await t('FL-36: a held empty Free group is not removed', async () => {
  const db = d1();
  seedOrg(db, 'f1', 'group_free');
  seedLead(db, 'l1', 'f1', { createdMs: NOW - D });
  assert.deepEqual(await findEmptyFreeOrgs(db, NOW), []);
  assert.equal(await deleteEmptyFreeOrg(db, 'f1', NOW), false);
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM organizations'), 1);
});

await t('FL-36: an upgraded group is still never deleted, request or not', async () => {
  const db = d1();
  seedOrg(db, 'f1', 'foursome');
  seedEvent(db, 'e1', 'f1', { createdMs: NOW - 900 * H });
  seedLead(db, 'l1', 'f1', { createdMs: NOW - 20 * D, status: 'booked' });
  assert.equal((await freeStatus(db, { id: 'e1' }, NOW)).free, false);
  assert.deepEqual(await findExpired(db, NOW), []);
});

await t('FL-36: before migration 0031 (no leads.org_id) the sweep works as FL-19', async () => {
  const db = d1();
  db.raw.exec('DROP INDEX idx_leads_org_source; ALTER TABLE leads DROP COLUMN org_id');
  seedOrg(db, 'f1', 'group_free');
  seedEvent(db, 'e1', 'f1', { createdMs: NOW - 90 * H, scoreMs: NOW - 80 * H });
  assert.equal((await freeStatus(db, { id: 'e1' }, NOW)).expired, true);
  assert.deepEqual(await heldGroups(db, NOW), []);
  const out = await runSweep({ DB: db, FREE_RETENTION_ENABLED: '1' }, { nowMs: NOW });
  assert.deepEqual(out, { enabled: true, expired: 1, rounds_removed: 1, groups_removed: 1 });
});

await t('FL-36: migration 0031 ties earlier upgrade requests to their group by the notes line', () => {
  const db = new DatabaseSync(':memory:');
  const dir = join(root, 'migrations');
  const files = readdirSync(dir).filter(f => f.endsWith('.sql')).sort();
  for (const f of files.filter(f => f < '0031')) db.exec(readFileSync(join(dir, f), 'utf8'));
  db.prepare("INSERT INTO organizations (id, slug, name, created_at, group_plan) VALUES ('o1', 'tue', 'Tue', '2026-01-01', 'group_free')").run();
  db.prepare("INSERT INTO organizations (id, slug, name, created_at, group_plan) VALUES ('o2', 'tue-2', 'Tue 2', '2026-01-01', 'group_free')").run();
  const lead = db.prepare("INSERT INTO leads (id, name, email, notes, source, created_at) VALUES (?, 'x', 'x@example.test', ?, ?, '2026-12-18T00:00:00Z')");
  lead.run('a', 'Upgrade request for existing group /o/tue/season\nNot sent', 'season_upgrade');
  lead.run('b', 'Upgrade request for existing group /o/tue-2/season', 'season_upgrade');
  lead.run('c', 'Upgrade request for existing group /o/tue/season', 'landing');
  // FL-59: long slugs (D1 refused the old built LIKE pattern over 50 bytes).
  const s20 = 'g-abcdefghijklmnopqr';
  const s40 = 'g-abcdefghijklmnopqrstuvwxyz0123456789ab';
  assert.equal(s20.length, 20); assert.equal(s40.length, 40);
  db.prepare(`INSERT INTO organizations (id, slug, name, created_at, group_plan) VALUES ('o3', '${s20}', 'G3', '2026-01-01', 'group_free')`).run();
  db.prepare(`INSERT INTO organizations (id, slug, name, created_at, group_plan) VALUES ('o4', '${s40}', 'G4', '2026-01-01', 'group_free')`).run();
  lead.run('d', `Upgrade request for existing group /o/${s20}/season\nNot sent`, 'season_upgrade');
  lead.run('e', `Upgrade request for existing group /o/${s40}/season\nNot sent`, 'season_upgrade');
  lead.run('f', 'Upgrade request for existing group /o/g-nobody-has-this-slug-at-all/season', 'season_upgrade');
  lead.run('g', null, 'season_upgrade');
  lead.run('h', 'Upgrade request for existing group /o/t_e/season', 'season_upgrade'); // no wildcards
  db.exec(readFileSync(join(dir, files.find(f => f.startsWith('0031'))), 'utf8'));
  const got = Object.fromEntries(db.prepare('SELECT id, org_id FROM leads ORDER BY id').all().map(r => [r.id, r.org_id]));
  assert.deepEqual(got, { a: 'o1', b: 'o2', c: null, d: 'o3', e: 'o4', f: null, g: null, h: null });
});

await t('FL-59: no migration builds a LIKE pattern with || or over 50 bytes (D1 limit)', () => {
  const dir = join(root, 'migrations');
  for (const f of readdirSync(dir).filter(f => f.endsWith('.sql'))) {
    const sql = readFileSync(join(dir, f), 'utf8').replace(/--[^\n]*/g, '');
    assert.ok(!/\bLIKE\s+'[^']*'\s*\|\|/i.test(sql), `${f}: LIKE pattern built with ||`);
    for (const m of sql.matchAll(/\bLIKE\s+'((?:[^']|'')*)'/gi)) {
      assert.ok(Buffer.byteLength(m[1]) <= 50, `${f}: LIKE pattern over 50 bytes`);
    }
  }
});

// Guard: every score route and every public read of a round checks expiry.
function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (p.endsWith('.js')) out.push(p);
  }
  return out;
}
await t('every score route and public round read checks the 72 hours', () => {
  const files = [
    ...walk(join(root, 'functions/api/score')),
    join(root, 'functions/api/public/org/[orgSlug]/event/[eventSlug]/leaderboard.js'),
    join(root, 'functions/api/public/org/[orgSlug]/event/[eventSlug]/sponsors.js'),
    join(root, 'functions/api/public/org/[orgSlug]/season.js'),
    join(root, 'functions/_group_home.js'), // the rounds /login and the group's page open (FL-101)
  ];
  assert.match(readFileSync(join(root, 'functions/api/public/group-login.js'), 'utf8'), /groupRounds\(/);
  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    if (f.endsWith('_middleware.js')) continue; // adds a header, reads no round
    if (!/export async function (onRequest|groupRounds)/.test(text)) continue;
    assert.match(text, /freeExpiredReply\(|freeStatus\(/, f.slice(root.length));
  }
});

await t('the switch in wrangler.toml is a plain "1" and the Privacy page says so', () => {
  const toml = readFileSync(join(root, 'wrangler.toml'), 'utf8');
  const on = /^FREE_RETENTION_ENABLED = "1"$/m.test(toml);
  const legal = readFileSync(join(root, 'src/pages/Legal.jsx'), 'utf8');
  assert.equal(/Free rounds are deleted 72 hours after the last score/.test(legal), on);
});

assert.ok(FREE_TTL_MS === 72 * H);
console.log(`\n${passed} passed`);
