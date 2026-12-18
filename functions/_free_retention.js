// FL-19: Free rounds keep their data for 72 hours.
//
// A Free round (an event whose group is on group_plan 'group_free') expires
// 72 hours after its last score, or 72 hours after it was made if nobody
// scored. A multi-day child round shares its parent's clock: the newest
// activity anywhere in the family counts. A Free group with no rounds left,
// made more than 72 hours ago, goes too.
//
// Expired rounds are hidden at once: every public read and score write for
// one answers 410 { expired: true }. Deleting is a separate step that only
// runs when FREE_RETENTION_ENABLED is "1" (wrangler.toml). It runs from
// ordinary traffic at most once per 10 minutes (maybeSweep), or from the
// Access-protected admin (api/admin/free-retention). Every delete statement
// re-checks group_plan = 'group_free' in SQL, so a paid or upgraded group
// is never touched, even if it upgraded a second ago.
//
// What is kept after a delete: one tombstone row in removed_rounds (group
// and round slugs, a hash of the scorer link, the time), so an old link can
// say "this Free round was cleared" instead of "not found". Tombstones go
// after 90 days. Counts go to the Worker log only (ntfy is for errors).

import { json, err, now } from './_shared.js';
import { hit } from './_rate_limit.js';

export const FREE_TTL_HOURS = 72;
export const FREE_TTL_MS = FREE_TTL_HOURS * 3600 * 1000;
export const SWEEP_EVERY_SEC = 600;
export const SWEEP_LIMIT = 10;
export const TOMBSTONE_DAYS = 90;
export const FREE_PLAN = 'group_free';

export const EXPIRED_MESSAGE = 'This Free round was cleared 72 hours after the last score. Start a new one free on fairwayslive.com.';

const FREE_ORGS = `SELECT id FROM organizations WHERE group_plan = '${FREE_PLAN}'`;

export function retentionEnabled(env = {}) {
  return String(env.FREE_RETENTION_ENABLED || '') === '1';
}

// D1 holds two time formats: ISO ("2026-12-16T13:54:16.067Z") and SQLite's
// datetime('now') ("2026-12-16 13:54:16", UTC). Returns ms or null.
export function parseTime(v) {
  if (v == null || v === '') return null;
  let s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s)) s = s.replace(' ', 'T');
  if (/^\d{4}-\d{2}-\d{2}T[\d:.]+$/.test(s)) s += 'Z';
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : null;
}

export function rootId(event) {
  return event?.parent_event_id || event?.id;
}

// Newest activity in the round's family: when each round was made, and
// every team and player score.
export async function lastActivity(db, event) {
  const root = rootId(event);
  const fam = 'SELECT id FROM events WHERE id = ?1 OR parent_event_id = ?1';
  const [made, team, player] = await Promise.all([
    db.prepare(`SELECT created_at AS t FROM events WHERE id = ?1 OR parent_event_id = ?1`).bind(root).all(),
    db.prepare(`SELECT MAX(hs.updated_at) AS t FROM hole_scores hs JOIN teams tm ON tm.id = hs.team_id WHERE tm.event_id IN (${fam})`).bind(root).all(),
    db.prepare(`SELECT MAX(p.updated_at) AS t FROM player_hole_scores p JOIN teams tm ON tm.id = p.team_id WHERE tm.event_id IN (${fam})`).bind(root).all(),
  ]);
  let last = parseTime(event?.created_at);
  for (const r of [...(made.results || []), ...(team.results || []), ...(player.results || [])]) {
    const ms = parseTime(r?.t);
    if (ms != null && (last == null || ms > last)) last = ms;
  }
  return last;
}

export function expiresAtMs(lastMs) {
  return lastMs == null ? null : lastMs + FREE_TTL_MS;
}

export function isExpiredAt(lastMs, nowMs = Date.now()) {
  const exp = expiresAtMs(lastMs);
  return exp != null && nowMs >= exp;
}

// { free, expires_at, expired } for one event (only its id is needed).
// Paid events: { free: false }.
export async function freeStatus(db, event, nowMs = Date.now()) {
  if (!event?.id) return { free: false };
  const ev = await db.prepare(
    `SELECT e.id, e.parent_event_id, e.created_at, o.group_plan
       FROM events e JOIN organizations o ON o.id = e.org_id WHERE e.id = ?`
  ).bind(event.id).first();
  if (!ev || ev.group_plan !== FREE_PLAN) return { free: false };
  const last = await lastActivity(db, ev);
  const exp = expiresAtMs(last);
  return {
    free: true,
    expires_at: exp == null ? null : new Date(exp).toISOString(),
    expired: isExpiredAt(last, nowMs),
  };
}

export function expiredReply(extraHeaders = {}) {
  return json({ error: EXPIRED_MESSAGE, expired: true }, 410, { 'Cache-Control': 'no-store', ...extraHeaders });
}

// For routes: returns a 410 Response when this is an expired Free round,
// otherwise null. Never throws (a database hiccup must not block scoring).
export async function freeExpiredReply(db, event, nowMs = Date.now()) {
  try {
    const s = await freeStatus(db, event, nowMs);
    return s.free && s.expired ? expiredReply() : null;
  } catch (e) {
    console.error('[free-retention] check', e?.message || e);
    return null;
  }
}

async function sha(text) {
  const bytes = new TextEncoder().encode(String(text));
  const d = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// After a delete, an old link can still say what happened. Table missing
// (before 0030) or a miss: false.
export async function wasRemoved(db, { orgSlug, eventSlug, scorerToken } = {}) {
  try {
    if (scorerToken) {
      const r = await db.prepare('SELECT 1 AS x FROM removed_rounds WHERE scorer_hash = ? LIMIT 1').bind(await sha(scorerToken)).first();
      return !!r;
    }
    if (orgSlug && eventSlug) {
      const r = await db.prepare('SELECT 1 AS x FROM removed_rounds WHERE org_slug = ? AND event_slug = ? LIMIT 1').bind(orgSlug, eventSlug).first();
      return !!r;
    }
    if (orgSlug) {
      const r = await db.prepare('SELECT 1 AS x FROM removed_rounds WHERE org_slug = ? LIMIT 1').bind(orgSlug).first();
      return !!r;
    }
  } catch { /* no table yet */ }
  return false;
}

// Not-found replies for a public link: 410 "cleared" when we removed it,
// otherwise the usual 404.
export async function goneOrNotFound(db, keys, message, status = 404) {
  if (await wasRemoved(db, keys)) return expiredReply();
  return err(message, status);
}

// Expired Free rounds (family roots), oldest first. created_at more than
// 72h ago is a cheap first cut (activity can't be older than creation);
// lastActivity decides.
export async function findExpired(db, nowMs = Date.now(), limit = 50) {
  const cutoff = new Date(nowMs - FREE_TTL_MS).toISOString();
  const { results } = await db.prepare(
    `SELECT e.id, e.slug, e.org_id, e.created_at, e.parent_event_id, e.status, o.slug AS org_slug, o.group_plan AS org_group_plan
       FROM events e JOIN organizations o ON o.id = e.org_id
      WHERE o.group_plan = '${FREE_PLAN}' AND e.parent_event_id IS NULL AND e.created_at < ?
      ORDER BY e.created_at LIMIT 400`
  ).bind(cutoff).all();
  const out = [];
  for (const e of results || []) {
    const last = await lastActivity(db, e);
    if (!isExpiredAt(last, nowMs)) continue;
    const teams = await db.prepare(
      'SELECT COUNT(*) AS n FROM teams WHERE event_id IN (SELECT id FROM events WHERE id = ?1 OR parent_event_id = ?1)'
    ).bind(e.id).first();
    out.push({
      id: e.id, slug: e.slug, org_id: e.org_id, org_slug: e.org_slug, status: e.status,
      last_activity: new Date(last).toISOString(), expired_at: new Date(expiresAtMs(last)).toISOString(),
      teams: Number(teams?.n || 0),
    });
    if (out.length >= limit) break;
  }
  return out;
}

// Free groups with no rounds, made more than 72h ago.
export async function findEmptyFreeOrgs(db, nowMs = Date.now(), limit = 50) {
  const cutoff = new Date(nowMs - FREE_TTL_MS).toISOString();
  const { results } = await db.prepare(
    `SELECT o.id, o.slug, o.created_at FROM organizations o
      WHERE o.group_plan = '${FREE_PLAN}' AND o.created_at < ?
        AND NOT EXISTS (SELECT 1 FROM events e WHERE e.org_id = o.id)
      ORDER BY o.created_at LIMIT 400`
  ).bind(cutoff).all();
  return (results || [])
    .filter(o => { const t = parseTime(o.created_at); return t != null && nowMs - t >= FREE_TTL_MS; })
    .slice(0, limit)
    .map(o => ({ id: o.id, slug: o.slug, created_at: o.created_at }));
}

// Statements that erase one Free round family. Every statement is limited
// to events of Free groups, so nothing else can match.
export async function deleteStatements(db, rootEventId, nowIso = now()) {
  const fam = `SELECT id FROM events WHERE (id = ?1 OR parent_event_id = ?1) AND org_id IN (${FREE_ORGS})`;
  const famTeams = `SELECT id FROM teams WHERE event_id IN (${fam})`;
  const s = (sql, ...extra) => db.prepare(sql).bind(rootEventId, ...extra);
  const scorer = await db.prepare(
    `SELECT e.slug, e.scorer_token, o.slug AS org_slug FROM events e JOIN organizations o ON o.id = e.org_id
      WHERE (e.id = ?1 OR e.parent_event_id = ?1) AND o.group_plan = '${FREE_PLAN}'`
  ).bind(rootEventId).all();
  const tomb = [];
  for (const r of scorer.results || []) {
    tomb.push(db.prepare(
      'INSERT OR IGNORE INTO removed_rounds (org_slug, event_slug, scorer_hash, removed_at) VALUES (?, ?, ?, ?)'
    ).bind(r.org_slug, r.slug, r.scorer_token ? await sha(r.scorer_token) : null, nowIso));
  }
  return [
    ...tomb,
    s(`DELETE FROM hole_scores WHERE team_id IN (${famTeams})`),
    s(`DELETE FROM player_hole_scores WHERE team_id IN (${famTeams})`),
    s(`DELETE FROM hole_your_holes WHERE team_id IN (${famTeams})`),
    s(`DELETE FROM team_mulligans WHERE team_id IN (${famTeams})`),
    s(`DELETE FROM game_points WHERE event_id IN (${fam})`),
    s(`DELETE FROM event_bets WHERE event_id IN (${fam})`),
    s(`DELETE FROM wolf_picks WHERE event_id IN (${fam})`),
    s(`DELETE FROM event_holes WHERE event_id IN (${fam})`),
    s(`DELETE FROM sponsors WHERE event_id IN (${fam})`),
    s(`DELETE FROM audit_log WHERE event_id IN (${fam})`),
    s(`DELETE FROM event_view_counts WHERE event_id IN (${fam})`),
    s(`DELETE FROM teams WHERE event_id IN (${fam})`),
    // Children first, then the root (no foreign key on parent_event_id).
    s(`DELETE FROM events WHERE parent_event_id = ?1 AND org_id IN (${FREE_ORGS})`),
    s(`DELETE FROM events WHERE id = ?1 AND org_id IN (${FREE_ORGS})`),
  ];
}

// Erases one expired Free round family. Re-checks expiry first.
export async function deleteFreeEvent(db, rootEventId, nowMs = Date.now()) {
  const ev = await db.prepare(
    `SELECT e.*, o.group_plan AS org_group_plan FROM events e JOIN organizations o ON o.id = e.org_id WHERE e.id = ?`
  ).bind(rootEventId).first();
  if (!ev || ev.org_group_plan !== FREE_PLAN || ev.parent_event_id) return false;
  if (!isExpiredAt(await lastActivity(db, ev), nowMs)) return false;
  await db.batch(await deleteStatements(db, rootEventId, new Date(nowMs).toISOString()));
  return true;
}

// Removes a Free group that has no rounds. courses and events have no
// cascade to organizations, so courses go first.
export async function deleteEmptyFreeOrg(db, orgId) {
  const guard = `?1 IN (SELECT id FROM organizations WHERE id = ?1 AND group_plan = '${FREE_PLAN}')
                 AND NOT EXISTS (SELECT 1 FROM events WHERE org_id = ?1)`;
  const s = (sql) => db.prepare(sql).bind(orgId);
  const res = await db.batch([
    s(`DELETE FROM course_holes WHERE course_id IN (SELECT id FROM courses WHERE org_id = ?1) AND ${guard}`),
    s(`DELETE FROM courses WHERE org_id = ?1 AND ${guard}`),
    s(`DELETE FROM seasons WHERE org_id = ?1 AND ${guard}`),
    s(`DELETE FROM org_members WHERE org_id = ?1 AND ${guard}`),
    s(`DELETE FROM organizations WHERE id = ?1 AND group_plan = '${FREE_PLAN}' AND NOT EXISTS (SELECT 1 FROM events WHERE org_id = ?1)`),
  ]);
  return Number(res?.[res.length - 1]?.meta?.changes || 0) > 0;
}

// One pass: up to `limit` expired rounds, then empty Free groups, then old
// tombstones. Returns counts. Deletes only when enabled.
export async function runSweep(env, { nowMs = Date.now(), limit = SWEEP_LIMIT } = {}) {
  const db = env.DB;
  const expired = await findExpired(db, nowMs, limit);
  const out = { enabled: retentionEnabled(env), expired: expired.length, rounds_removed: 0, groups_removed: 0 };
  if (!out.enabled) return out;
  for (const e of expired) {
    try { if (await deleteFreeEvent(db, e.id, nowMs)) out.rounds_removed++; }
    catch (x) { console.error('[free-retention] round', x?.message || x); }
  }
  const empty = await findEmptyFreeOrgs(db, nowMs, limit);
  for (const o of empty) {
    try { if (await deleteEmptyFreeOrg(db, o.id)) out.groups_removed++; }
    catch (x) { console.error('[free-retention] group', x?.message || x); }
  }
  try {
    const old = new Date(nowMs - TOMBSTONE_DAYS * 86400 * 1000).toISOString();
    await db.prepare('DELETE FROM removed_rounds WHERE removed_at < ?').bind(old).run();
  } catch { /* table missing */ }
  return out;
}

// Counts only, in the Worker log (FL-31: ntfy is for errors only).
export function logCounts(counts) {
  if (counts.rounds_removed || counts.groups_removed) {
    console.log(`[free-retention] cleared ${counts.rounds_removed} Free round(s) and ${counts.groups_removed} empty Free group(s)`);
  }
}

// A quick in-memory gate first, so a busy leaderboard doesn't add a
// database write on every request; the D1 slot is the real once-per-10-min.
let lastTry = 0;
export function maybeSweep(context, nowMs = Date.now()) {
  const env = context?.env || {};
  if (!env.DB || !retentionEnabled(env)) return;
  if (nowMs - lastTry < 60 * 1000) return;
  lastTry = nowMs;
  const work = (async () => {
    try {
      const slot = await hit(env.DB, 'free_sweep', 1, SWEEP_EVERY_SEC);
      if (!slot.allowed || slot.count === 0) return;
      logCounts(await runSweep(env));
    } catch (e) {
      console.error('[free-retention] sweep', e?.message || e);
    }
  })();
  if (context?.waitUntil) context.waitUntil(work);
  return work;
}
