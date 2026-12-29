// FL-40: weekly backup of golf-db into Workers KV (binding BACKUPS).
//
// Runs from the fairways-ops Worker's weekly cron ("29 9 * * 1", Monday
// 3:29 AM CT). Copies paid organizations' data plus the shared tables,
// gzips it and stores it as backup/YYYY-MM-DD.json.gz for 60 days (KV
// deletes old copies itself, so about 8 weekly copies are kept).
//
// Left out on purpose:
//   - Free groups' rows (same rule as the 72-hour sweep, PAID_ORGS_SQL).
//   - rate_limits, course_data_cache, removed_rounds: throwaway.
//   - app_settings: may hold an API key. Never copy secrets.
//
// Restore: scripts/restore-backup.mjs, steps in docs/operations.md
// "Backups and restore". The ntfy push carries counts only, no names.
import { PAID_ORGS_SQL } from '../../functions/_free_retention.js';
import { alertTopic } from '../../functions/_secrets.js';

export const BACKUP_TTL_SEC = 60 * 24 * 3600;
export const MAX_BYTES = 20 * 1024 * 1024; // KV values cap at 25 MiB
export const PAGE = 500;
export const NEVER_COPY = ['app_settings', 'rate_limits', 'course_data_cache', 'removed_rounds'];

const PAID_EVENTS = `SELECT id FROM events WHERE org_id IN (${PAID_ORGS_SQL})`;
const PAID_TEAMS = `SELECT id FROM teams WHERE event_id IN (${PAID_EVENTS})`;

// name -> WHERE clause (null = whole table). Order = restore order
// (parents before children).
export function backupTables(nowMs = Date.now()) {
  const auditSince = new Date(nowMs - 90 * 24 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
  return [
    ['schema_migrations', null],
    ['admin_users', null],
    ['courses', null],
    ['course_holes', null],
    ['leads', null],
    ['organizations', `id IN (${PAID_ORGS_SQL})`],
    ['org_members', `org_id IN (${PAID_ORGS_SQL})`],
    ['seasons', `org_id IN (${PAID_ORGS_SQL})`],
    ['events', `org_id IN (${PAID_ORGS_SQL})`],
    ['event_holes', `event_id IN (${PAID_EVENTS})`],
    ['teams', `event_id IN (${PAID_EVENTS})`],
    ['hole_scores', `team_id IN (${PAID_TEAMS})`],
    ['player_hole_scores', `team_id IN (${PAID_TEAMS})`],
    ['hole_your_holes', `team_id IN (${PAID_TEAMS})`],
    ['team_mulligans', `team_id IN (${PAID_TEAMS})`],
    ['sponsors', `event_id IN (${PAID_EVENTS})`],
    ['event_bets', `event_id IN (${PAID_EVENTS})`],
    ['game_points', `event_id IN (${PAID_EVENTS})`],
    ['wolf_picks', `event_id IN (${PAID_EVENTS})`],
    ['event_view_counts', `event_id IN (${PAID_EVENTS})`],
    ['audit_log', `created_at >= '${auditSince}'`],
  ];
}

const missingTable = (e) => /no such table/i.test(String(e?.message || e));

async function readTable(db, name, where) {
  const rows = [];
  for (let offset = 0; ; offset += PAGE) {
    const sql = `SELECT * FROM ${name}${where ? ` WHERE ${where}` : ''} ORDER BY rowid LIMIT ${PAGE} OFFSET ${offset}`;
    const { results } = await db.prepare(sql).all();
    rows.push(...(results || []));
    if (!results || results.length < PAGE) return rows;
  }
}

export async function collect(db, nowMs = Date.now()) {
  const tables = {};
  const skipped = [];
  for (const [name, where] of backupTables(nowMs)) {
    if (NEVER_COPY.includes(name)) throw new Error(`refusing to copy ${name}`);
    try { tables[name] = await readTable(db, name, where); }
    catch (e) { if (missingTable(e)) skipped.push(name); else throw e; }
  }
  let schemaMax = null;
  const mig = tables.schema_migrations || [];
  for (const r of mig) if (r.name && (!schemaMax || r.name > schemaMax)) schemaMax = r.name;
  return { version: 1, made_at: new Date(nowMs).toISOString(), schema_max: schemaMax, skipped, tables };
}

export async function gzip(text) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function gunzip(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}

export function backupKey(nowMs = Date.now()) {
  return `backup/${new Date(nowMs).toISOString().slice(0, 10)}.json.gz`;
}

async function ntfy(env, title, body, fetchFn) {
  const topic = alertTopic(env);
  if (!topic) return;
  try {
    await fetchFn(`https://ntfy.sh/${encodeURIComponent(topic)}`, { method: 'POST', headers: { Title: title, Tags: 'floppy_disk' }, body });
  } catch { /* alerting must never break the job */ }
}

async function saveState(db, ok, detail, nowIso) {
  try {
    await db.prepare(
      `INSERT INTO monitor_state (check_id, status, fails, last_ok_at, last_fail_at, last_detail, updated_at)
       VALUES ('backup', ?, ?, ?, ?, ?, ?)
       ON CONFLICT(check_id) DO UPDATE SET status = excluded.status,
         fails = CASE WHEN excluded.status = 'ok' THEN 0 ELSE monitor_state.fails + 1 END,
         last_ok_at = COALESCE(excluded.last_ok_at, monitor_state.last_ok_at),
         last_fail_at = COALESCE(excluded.last_fail_at, monitor_state.last_fail_at),
         last_detail = excluded.last_detail, updated_at = excluded.updated_at`
    ).bind(ok ? 'ok' : 'down', ok ? 0 : 1, ok ? nowIso : null, ok ? null : nowIso, String(detail).slice(0, 200), nowIso).run();
  } catch (e) {
    console.warn('backup: monitor_state not written', String(e?.message || e)); // before FL-38's migration
  }
}

// One weekly run. A weekly job pushes on every failure (a missed week is
// worth knowing about), never on success.
export async function runBackup(env, { nowMs = Date.now(), fetchFn = fetch } = {}) {
  const nowIso = new Date(nowMs).toISOString();
  try {
    if (!env.DB || !env.BACKUPS) throw new Error('DB or BACKUPS binding missing');
    const copy = await collect(env.DB, nowMs);
    const rows = Object.values(copy.tables).reduce((n, t) => n + t.length, 0);
    const bytes = await gzip(JSON.stringify(copy));
    if (bytes.byteLength > MAX_BYTES) {
      const detail = `backup too big: ${bytes.byteLength} bytes, ${rows} rows, nothing written`;
      await saveState(env.DB, false, detail, nowIso);
      await ntfy(env, 'Fairways Live: backup too big', detail, fetchFn);
      return { ok: false, detail };
    }
    const key = backupKey(nowMs);
    const metadata = { tables: Object.keys(copy.tables).length, rows, bytes: bytes.byteLength, schema_max: copy.schema_max };
    await env.BACKUPS.put(key, bytes, { expirationTtl: BACKUP_TTL_SEC, metadata });
    const back = await env.BACKUPS.get(key, { type: 'arrayBuffer' });
    if (!back || back.byteLength !== bytes.byteLength) throw new Error('read-back size did not match');
    const detail = `ok: ${rows} rows, ${bytes.byteLength} bytes, ${key}`;
    await saveState(env.DB, true, detail, nowIso);
    return { ok: true, key, ...metadata };
  } catch (e) {
    const detail = `backup failed: ${String(e?.message || e).slice(0, 150)}`;
    if (env.DB) await saveState(env.DB, false, detail, nowIso);
    await ntfy(env, 'Fairways Live: backup failed', detail, fetchFn);
    return { ok: false, detail };
  }
}
