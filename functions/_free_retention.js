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
// owner area (owner/api/free-retention). Every delete statement
// re-checks group_plan = 'group_free' in SQL, so a paid or upgraded group
// is never touched, even if it upgraded a second ago.
//
// What is kept after a delete: one tombstone row in removed_rounds (group
// and round slugs, a hash of the scorer link, the time), so an old link can
// say "this Free round was cleared" instead of "not found". Tombstones go
// after 90 days. Counts go to the Worker log only (alerts are for errors).
//
// FL-36: a Free group that asked to upgrade is "held". While it has an open
// upgrade request (lead source season_upgrade, status new or contacted), its
// rounds don't expire and the sweep skips it, for up to HOLD_DAYS from its
// FIRST open request in the last HOLD_WINDOW_DAYS (so sending a new request
// every two weeks can't keep data forever). When Chris books or closes the
// lead, or the days run out, the normal 72-hour clock applies again, from
// the last score. Leads only carry org_id after migration 0031; before it
// nothing is held, same as FL-19.
//
// FL-115: a paid group set to Free keeps what it paid for a while. Rounds made
// before the move (organizations.free_since, migration 0040) stay KEEP_DAYS
// from the move, or 72 hours after their last score when that is later. So does
// the group itself when it has no rounds. Rounds made on Free, and every group
// that started on Free, have the 72 hours and nothing else. Back on a paid plan
// the date is emptied and nothing was lost.

import { json, err, now, newId } from './_shared.js';
import { stampsReady } from './_typed.js';
import { hit } from './_rate_limit.js';
import { playGroupsReady } from './_scorer.js';
import { PRIVATE } from './_courses.js';

export const FREE_TTL_HOURS = 72;
export const FREE_TTL_MS = FREE_TTL_HOURS * 3600 * 1000;
export const SWEEP_EVERY_SEC = 600;
export const SWEEP_LIMIT = 10;
const MAX_STUCK = 20; // groups one pass may fail on before it stops
export const TOMBSTONE_DAYS = 90;
export const FREE_PLAN = 'group_free';
export const HOLD_DAYS = 14;
export const HOLD_WINDOW_DAYS = 30;
export const KEEP_DAYS = 30;
const DAY_MS = 86400 * 1000;

export const EXPIRED_MESSAGE = 'This Free round was cleared. Start a new one free on fairwayslive.com.';

const FREE_ORGS = `SELECT id FROM organizations WHERE group_plan = '${FREE_PLAN}'`;

// FL-40: the same rule turned around, for the weekly backup. Every
// organization the sweep would NOT treat as Free (paid, upgraded, or no
// group plan at all). Backups copy only these, so Free rounds never leave
// D1 and the 72-hour promise holds.
export const PAID_ORGS_SQL = `SELECT id FROM organizations WHERE group_plan IS NULL OR group_plan != '${FREE_PLAN}'`;
export const isFreeOrg = (org) => org?.group_plan === FREE_PLAN;

// FL-36: groups held by an open upgrade request. a = the window cutoff
// (now - 30 days), b = the hold cutoff (now - 14 days), both ISO. A group
// is held when its first open request in the window is newer than b.
export function heldOrgsSql(a, b) {
  return `SELECT org_id FROM leads
           WHERE source = 'season_upgrade' AND status IN ('new', 'contacted')
             AND org_id IS NOT NULL AND created_at > ${a}
           GROUP BY org_id HAVING MIN(created_at) > ${b}`;
}

export function holdCutoffs(nowMs = Date.now()) {
  return [
    new Date(nowMs - HOLD_WINDOW_DAYS * DAY_MS).toISOString(),
    new Date(nowMs - HOLD_DAYS * DAY_MS).toISOString(),
  ];
}

// True once migration 0031 (leads.org_id) is in. Only a yes is cached: a no
// may turn into a yes after the migration runs.
const holdReady = new WeakSet();
export async function holdSupported(db) {
  if (db && typeof db === 'object' && holdReady.has(db)) return true;
  try {
    await db.prepare('SELECT org_id FROM leads LIMIT 1').all();
    if (db && typeof db === 'object') holdReady.add(db);
    return true;
  } catch {
    return false;
  }
}

// ISO time the hold on this group ends, or null when it isn't held.
export async function holdUntil(db, orgId, nowMs = Date.now()) {
  if (!orgId) return null;
  try {
    const [a] = holdCutoffs(nowMs);
    const r = await db.prepare(
      `SELECT MIN(created_at) AS t FROM leads
        WHERE org_id = ? AND source = 'season_upgrade' AND status IN ('new', 'contacted') AND created_at > ?`
    ).bind(orgId, a).first();
    const first = parseTime(r?.t);
    if (first == null) return null;
    const until = first + HOLD_DAYS * DAY_MS;
    return until > nowMs ? new Date(until).toISOString() : null;
  } catch {
    return null; // before 0031
  }
}

// Ids of every held group (Set). Empty before 0031.
export async function heldOrgIds(db, nowMs = Date.now()) {
  try {
    const [a, b] = holdCutoffs(nowMs);
    const { results } = await db.prepare(heldOrgsSql('?1', '?2')).bind(a, b).all();
    return new Set((results || []).map(r => r.org_id));
  } catch {
    return new Set();
  }
}

// Held groups for the admin list: slug, hold end, round count. No names.
export async function heldGroups(db, nowMs = Date.now(), limit = 50) {
  try {
    const [a, b] = holdCutoffs(nowMs);
    const { results } = await db.prepare(
      `SELECT o.id, o.slug, MIN(l.created_at) AS first_request,
              (SELECT COUNT(*) FROM events e WHERE e.org_id = o.id AND e.parent_event_id IS NULL) AS rounds
         FROM leads l JOIN organizations o ON o.id = l.org_id
        WHERE o.group_plan = '${FREE_PLAN}' AND l.source = 'season_upgrade'
          AND l.status IN ('new', 'contacted') AND l.created_at > ?1
        GROUP BY o.id HAVING MIN(l.created_at) > ?2
        ORDER BY first_request LIMIT ${Number(limit) || 50}`
    ).bind(a, b).all();
    return (results || []).map(r => ({
      id: r.id, slug: r.slug, rounds: Number(r.rounds || 0),
      held_until: new Date(parseTime(r.first_request) + HOLD_DAYS * DAY_MS).toISOString(),
    }));
  } catch {
    return [];
  }
}

// FL-115: true once migration 0040 (organizations.free_since) is in.
const keepReady = new WeakSet();
export async function keepSupported(db) {
  if (keepReady.has(db)) return true;
  try {
    await db.prepare('SELECT free_since FROM organizations LIMIT 1').all();
    keepReady.add(db);
    return true;
  } catch {
    return false;
  }
}

// When the rounds from before a move to Free may go (ms), or null.
export function keptUntilMs(freeSince) {
  const moved = parseTime(freeSince);
  return moved == null ? null : moved + KEEP_DAYS * DAY_MS;
}

// SQL: this organization (o) moved to Free less than KEEP_DAYS ago. The time
// is our own clock's, so it can stand in the text.
const justMoved = (o, nowMs) => `(${o}.free_since IS NOT NULL AND datetime(${o}.free_since) > datetime('${new Date(nowMs - KEEP_DAYS * DAY_MS).toISOString()}'))`;
// SQL: and this round (e, the first of its days) was made before that. To the
// second: two times in one second count as before.
const keptRound = (e, o, nowMs) => `(${justMoved(o, nowMs)} AND datetime(${e}.created_at) <= datetime(${o}.free_since))`;

// What moving this organization to Free would delete in the end, or null when
// there is nothing to lose (a new, empty one).
export async function freeWouldTake(db, orgId, nowMs = Date.now()) {
  const r = await db.prepare(
    `SELECT (SELECT COUNT(*) FROM events WHERE org_id = ?1 AND parent_event_id IS NULL) AS rounds,
            (SELECT COUNT(*) FROM courses WHERE org_id = ?1) AS courses,
            (SELECT COUNT(*) FROM org_members WHERE org_id = ?1) AS logins`
  ).bind(orgId).first();
  const [rounds, courses, logins] = [r?.rounds, r?.courses, r?.logins].map(Number);
  return rounds || courses || logins ? { rounds, courses, logins, keep_days: KEEP_DAYS, kept_until: new Date(nowMs + KEEP_DAYS * DAY_MS).toISOString() } : null;
}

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
// Paid events: { free: false }. A held Free group (FL-36):
// { free: true, held: true, held_until, expires_at: null, expired: false }.
export async function freeStatus(db, event, nowMs = Date.now()) {
  if (!event?.id) return { free: false };
  const ev = await db.prepare(
    `SELECT e.id, e.org_id, e.parent_event_id, e.created_at, o.group_plan${await keepSupported(db) ? `, o.free_since,
            (SELECT r.created_at FROM events r WHERE r.id = e.parent_event_id) AS root_created_at` : ''}
       FROM events e JOIN organizations o ON o.id = e.org_id WHERE e.id = ?`
  ).bind(event.id).first();
  if (!ev || ev.group_plan !== FREE_PLAN) return { free: false };
  const held = await holdUntil(db, ev.org_id, nowMs);
  if (held) return { free: true, held: true, held_until: held, expires_at: null, expired: false };
  const last = await lastActivity(db, ev);
  let exp = expiresAtMs(last);
  // FL-115: made before the group moved to Free.
  const sec = (v) => { const ms = parseTime(v); return ms == null ? NaN : Math.floor(ms / 1000); };
  if (exp != null && sec(ev.root_created_at || ev.created_at) <= sec(ev.free_since)) exp = Math.max(exp, keptUntilMs(ev.free_since));
  return {
    free: true,
    expires_at: exp == null ? null : new Date(exp).toISOString(),
    expired: exp != null && nowMs >= exp,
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
  const hold = await holdSupported(db);
  const { results } = await db.prepare(
    `SELECT e.id, e.slug, e.org_id, e.created_at, e.parent_event_id, e.status, o.slug AS org_slug, o.group_plan AS org_group_plan
       FROM events e JOIN organizations o ON o.id = e.org_id
      WHERE o.group_plan = '${FREE_PLAN}' AND e.parent_event_id IS NULL AND e.created_at < ?1
        ${hold ? `AND e.org_id NOT IN (${heldOrgsSql('?2', '?3')})` : ''}
        ${await keepSupported(db) ? `AND NOT ${keptRound('e', 'o', nowMs)}` : ''}
      ORDER BY e.created_at LIMIT 400`
  ).bind(cutoff, ...(hold ? holdCutoffs(nowMs) : [])).all();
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
  const hold = await holdSupported(db);
  const { results } = await db.prepare(
    `SELECT o.id, o.slug, o.created_at FROM organizations o
      WHERE o.group_plan = '${FREE_PLAN}' AND o.created_at < ?1
        AND NOT EXISTS (SELECT 1 FROM events e WHERE e.org_id = o.id)
        ${hold ? `AND o.id NOT IN (${heldOrgsSql('?2', '?3')})` : ''}
        ${await keepSupported(db) ? `AND NOT ${justMoved('o', nowMs)}` : ''}
      ORDER BY o.created_at LIMIT 400`
  ).bind(cutoff, ...(hold ? holdCutoffs(nowMs) : [])).all();
  return (results || [])
    .filter(o => { const t = parseTime(o.created_at); return t != null && nowMs - t >= FREE_TTL_MS; })
    .slice(0, limit)
    .map(o => ({ id: o.id, slug: o.slug, created_at: o.created_at }));
}

// Statements that erase one Free round family. Every statement is limited
// to events of Free groups, so nothing else can match. FL-36: every
// statement also skips a held group, so an upgrade request that arrives
// between the find and the delete keeps the whole round (scores included).
// FL-115: and a round from before the group moved to Free, for its 30 days.
export async function deleteStatements(db, rootEventId, nowIso = now()) {
  const hold = await holdSupported(db);
  const groups = await playGroupsReady(db); // FL-50, migration 0036
  const stamps = await stampsReady(db); // FL-84, migration 0039
  const nowMs = parseTime(nowIso) ?? Date.now();
  const kept = await keepSupported(db) ? ` AND NOT EXISTS (SELECT 1 FROM events r JOIN organizations ro ON ro.id = r.org_id WHERE r.id = ?1 AND ${keptRound('r', 'ro', nowMs)})` : '';
  const notHeld = (hold ? ` AND org_id NOT IN (${heldOrgsSql('?2', '?3')})` : '') + kept;
  const holdArgs = hold ? holdCutoffs(nowMs) : [];
  const fam = `SELECT id FROM events WHERE (id = ?1 OR parent_event_id = ?1) AND org_id IN (${FREE_ORGS})${notHeld}`;
  const famTeams = `SELECT id FROM teams WHERE event_id IN (${fam})`;
  const s = (sql) => db.prepare(sql).bind(rootEventId, ...holdArgs);
  const scorer = await db.prepare(
    `SELECT e.slug, e.scorer_token, o.slug AS org_slug FROM events e JOIN organizations o ON o.id = e.org_id
      WHERE (e.id = ?1 OR e.parent_event_id = ?1) AND o.group_plan = '${FREE_PLAN}'${hold ? ` AND e.org_id NOT IN (${heldOrgsSql('?2', '?3')})` : ''}${kept}`
  ).bind(rootEventId, ...holdArgs).all();
  const tomb = [];
  for (const r of scorer.results || []) {
    // Written only if the round is still deletable when the batch runs.
    tomb.push(db.prepare(
      `INSERT OR IGNORE INTO removed_rounds (org_slug, event_slug, scorer_hash, removed_at)
       SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (
         SELECT 1 FROM events WHERE (id = ?5 OR parent_event_id = ?5) AND org_id IN (${FREE_ORGS})
         ${hold ? `AND org_id NOT IN (${heldOrgsSql('?6', '?7')})` : ''}${kept.replace('?1', '?5')})`
    ).bind(r.org_slug, r.slug, r.scorer_token ? await sha(r.scorer_token) : null, nowIso, rootEventId, ...holdArgs));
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
    ...(stamps ? [s(`DELETE FROM score_stamps WHERE event_id IN (${fam})`)] : []),
    ...(groups ? [s(`DELETE FROM play_groups WHERE event_id IN (${fam})`)] : []),
    s(`DELETE FROM teams WHERE event_id IN (${fam})`),
    // Children first, then the root (no foreign key on parent_event_id).
    s(`DELETE FROM events WHERE parent_event_id = ?1 AND org_id IN (${FREE_ORGS})${notHeld}`),
    s(`DELETE FROM events WHERE id = ?1 AND org_id IN (${FREE_ORGS})${notHeld}`),
  ];
}

// Erases one expired Free round family. Re-checks expiry first.
export async function deleteFreeEvent(db, rootEventId, nowMs = Date.now()) {
  const ev = await db.prepare(
    `SELECT e.*, o.group_plan AS org_group_plan FROM events e JOIN organizations o ON o.id = e.org_id WHERE e.id = ?`
  ).bind(rootEventId).first();
  if (!ev || ev.org_group_plan !== FREE_PLAN || ev.parent_event_id) return false;
  if (await holdUntil(db, ev.org_id, nowMs)) return false; // FL-36
  if (!(await freeStatus(db, ev, nowMs)).expired) return false;
  await db.batch(await deleteStatements(db, rootEventId, new Date(nowMs).toISOString()));
  return true;
}

// The group's courses that somebody else's events still stand on: each of those
// organizations gets a copy of its own, and its events move to the copy, or the
// group could never go (FL-109). The copy is private (_courses.js), since the
// name is what the group typed. A name they already have gets a number. Events
// keep their own pars, so nothing in them changes.
async function courseCopies(db, orgId, bind, guard) {
  const { results: used } = await db.prepare(
    `SELECT DISTINCT c.id, c.name, e.org_id FROM courses c JOIN events e ON e.course_id = c.id
      WHERE c.org_id = ?1 AND e.org_id <> ?1 ORDER BY e.org_id, c.name`
  ).bind(orgId).all();
  const names = new Map(); // organization -> names it has, this pass's copies too
  const out = [];
  for (const u of used || []) {
    if (!names.has(u.org_id)) {
      const { results } = await db.prepare('SELECT name FROM courses WHERE org_id = ?').bind(u.org_id).all();
      names.set(u.org_id, new Set((results || []).map((r) => r.name)));
    }
    const has = names.get(u.org_id);
    let name = u.name;
    for (let n = 2; has.has(name); n++) name = `${u.name} (${n})`;
    has.add(name);
    const copy = newId('crs_');
    out.push(
      bind(`INSERT INTO courses (id, org_id, name, city, state, created_at, source, tee_name, course_rating, slope_rating, lat, lng)
            SELECT $1, $2, $3, city, state, created_at, '${PRIVATE}', tee_name, course_rating, slope_rating, lat, lng
              FROM courses WHERE id = $4 AND org_id = ?1 AND ${guard}`, copy, u.org_id, name, u.id),
      bind(`INSERT INTO course_holes (id, course_id, hole_number, par, hcp_index, par_checked, yardage)
            SELECT 'ch_' || lower(hex(randomblob(10))), $1, hole_number, par, hcp_index, par_checked, yardage
              FROM course_holes WHERE course_id = $2 AND ${guard}`, copy, u.id),
      bind(`UPDATE events SET course_id = $1 WHERE course_id = $2 AND org_id = $3 AND ${guard}`, copy, u.id, u.org_id),
    );
  }
  return out;
}

// Removes a Free group that has no rounds. courses and events have no
// cascade to organizations, so courses go first. All or nothing: when anything
// changed since the look (a new event on the course, an upgrade), nothing is
// copied or deleted, and the next pass tries again.
export async function deleteEmptyFreeOrg(db, orgId, nowMs = Date.now()) {
  const hold = await holdSupported(db);
  const notHeld = (hold ? ` AND ?1 NOT IN (${heldOrgsSql('?2', '?3')})` : '')
    + (await keepSupported(db) ? ` AND NOT EXISTS (SELECT 1 FROM organizations ko WHERE ko.id = ?1 AND ${justMoved('ko', nowMs)})` : '');
  const holdArgs = hold ? holdCutoffs(nowMs) : [];
  const guard = `?1 IN (SELECT id FROM organizations WHERE id = ?1 AND group_plan = '${FREE_PLAN}')
                 AND NOT EXISTS (SELECT 1 FROM events WHERE org_id = ?1)${notHeld}`;
  const s = (sql) => db.prepare(sql).bind(orgId, ...holdArgs);
  // $1, $2... are the statement's own values, after the guard's.
  const own = (sql, ...v) => db.prepare(sql.replace(/\$(\d)/g, (_, n) => `?${1 + holdArgs.length + Number(n)}`)).bind(orgId, ...holdArgs, ...v);
  const res = await db.batch([
    ...await courseCopies(db, orgId, own, guard),
    s(`DELETE FROM course_holes WHERE course_id IN (SELECT id FROM courses WHERE org_id = ?1) AND ${guard}`),
    s(`DELETE FROM courses WHERE org_id = ?1 AND ${guard}`),
    s(`DELETE FROM seasons WHERE org_id = ?1 AND ${guard}`),
    s(`DELETE FROM org_members WHERE org_id = ?1 AND ${guard}`),
    s(`DELETE FROM organizations WHERE id = ?1 AND group_plan = '${FREE_PLAN}' AND NOT EXISTS (SELECT 1 FROM events WHERE org_id = ?1)${notHeld}`),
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
  // One that won't go doesn't take the place of one that will.
  let stuck = 0;
  const empty = await findEmptyFreeOrgs(db, nowMs, 400);
  // More than a pass gets to: start somewhere else each time, so all get their turn.
  const from = empty.length > MAX_STUCK ? Math.floor(Math.random() * empty.length) : 0;
  for (const o of [...empty.slice(from), ...empty.slice(0, from)]) {
    if (out.groups_removed >= limit || stuck >= MAX_STUCK) break;
    try { if (await deleteEmptyFreeOrg(db, o.id, nowMs)) out.groups_removed++; }
    catch (x) { stuck++; console.error('[free-retention] group', x?.message || x); }
  }
  try {
    const old = new Date(nowMs - TOMBSTONE_DAYS * 86400 * 1000).toISOString();
    await db.prepare('DELETE FROM removed_rounds WHERE removed_at < ?').bind(old).run();
  } catch { /* table missing */ }
  return out;
}

// Counts only, in the Worker log (FL-31: alerts are for errors only).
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
