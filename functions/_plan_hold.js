// FL-70: paid groups play now, invoice after.
//
// A Foursome or Crew booking request gets a one-time start link. The group
// it starts is made on the paid plan at once (so the FL-19 Free sweep, which
// only ever touches group_free, never sees it) and held for HOLD_DAYS while
// Chris approves and invoices it. If he declines, or the days pass with no
// approval, the group locks: pages stay open, but no new rounds or scores.
// Nothing here deletes anything.
//
// Abuse limits: one held start per email and per network every 30 days, and
// at most SITE_DAILY_CAP a day site-wide. Over a limit, the request is
// saved as before with no instant group.

import { json } from './_shared.js';
import { hit, hitOnce } from './_rate_limit.js';

export const HOLD_DAYS = 14;
export const SITE_DAILY_CAP = 20;
export const PER_DAYS = 30;
// Booking package label -> plan id for the plans that may start on the spot.
export const STARTABLE = { 'Group: Foursome': 'foursome', 'Group: Crew': 'crew', 'Trip pass': 'trip' };
export const TRIP_OVER_MESSAGE = 'This trip ended more than 30 days ago, so its rounds are read-only now. Everything is still here to look at.';
export const LOCKED_MESSAGE = 'This group is locked until Chris approves its invoice. Your rounds and pages are still here.';

export function holdUntilIso(nowMs = Date.now()) {
  return new Date(nowMs + HOLD_DAYS * 86400000).toISOString();
}

// { held, locked, until } for an organization row, or null when not held.
export function holdState(org, nowMs = Date.now()) {
  if (!org || !org.plan_pending || !org.plan_hold_until) return null;
  const until = Date.parse(org.plan_hold_until);
  if (!Number.isFinite(until)) return null;
  const locked = until <= nowMs;
  return { held: !locked, locked, until: org.plan_hold_until, plan: org.plan_pending };
}

export async function orgHold(db, orgId, nowMs = Date.now()) {
  if (!orgId) return null;
  try {
    const org = await db.prepare('SELECT plan_pending, plan_hold_until FROM organizations WHERE id = ?').bind(orgId).first();
    return holdState(org, nowMs);
  } catch { return null; } // before migration 0038
}

// For score and round writes: a 423 when the event's group is locked.
// Never throws (a database hiccup must not block scoring).
export async function lockedWriteReply(db, event, nowMs = Date.now()) {
  try {
    const s = await orgHold(db, event?.org_id, nowMs);
    if (s && s.locked) return json({ error: LOCKED_MESSAGE, locked: true }, 423, { 'Cache-Control': 'no-store' });
    if (await tripOver(db, event?.org_id, nowMs)) return json({ error: TRIP_OVER_MESSAGE, locked: true, trip_over: true }, 423, { 'Cache-Control': 'no-store' });
    return null;
  } catch { return null; }
}

// FL-69: a Trip pass is kept KEEP_DAYS after its last day, then read-only.
// Nothing is deleted. FL-86: only a trip that was played can be over: a day
// is finished, or one has a round's worth of holes (nobody tapped Finish).
// A trip set up early, even with a hole or two tried at home, still opens on
// its first tee (datePlayedDay in _trip.js then moves its date).
const PLAYED_HOLES = 9; // the shortest round
export function tripOverAt(lastDay, nowMs = Date.now(), keepDays = 30) {
  const t = Date.parse(`${lastDay}T23:59:59-06:00`);
  return Number.isFinite(t) && nowMs > t + keepDays * 86400000;
}

async function tripOver(db, orgId, nowMs) {
  if (!orgId) return false;
  const row = await db.prepare(
    "SELECT o.group_plan, MAX(COALESCE(e.date, substr(e.created_at, 1, 10))) AS last_day FROM organizations o LEFT JOIN events e ON e.org_id = o.id WHERE o.id = ? GROUP BY o.id"
  ).bind(orgId).first();
  if (row?.group_plan !== 'trip' || !row.last_day || !tripOverAt(row.last_day, nowMs)) return false;
  return !!(await db.prepare(
    `SELECT 1 AS x FROM hole_scores hs JOIN teams t ON t.id = hs.team_id JOIN events e ON e.id = t.event_id
      WHERE e.org_id = ? GROUP BY e.id HAVING e.status = 'completed' OR COUNT(DISTINCT hs.hole_number) >= ? LIMIT 1`
  ).bind(orgId, PLAYED_HOLES).first());
}

async function sha(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export const tokenHash = sha;

// Has this email a start link or a held group from another booking already?
export async function startedByEmail(db, email, leadId = '', nowMs = Date.now()) {
  const since = new Date(nowMs - PER_DAYS * 86400000).toISOString();
  const prior = await db.prepare(
    `SELECT COUNT(*) AS n FROM leads WHERE lower(email) = lower(?) AND created_at >= ? AND id != ?
       AND (start_token_hash IS NOT NULL OR org_id IN (SELECT id FROM organizations WHERE plan_pending IS NOT NULL))`
  ).bind(email, since, leadId).first();
  return Number(prior?.n) > 0;
}

// May this booking start on the spot? Checks the limits; counts this one
// when it may. Returns { ok, reason }. leadId: the booking itself. It doesn't
// stand in its own way, and asking again for the same one gives the same answer.
// has: it was counted before and still has its link.
export async function mayStartNow(db, { pkg, email, ip, leadId, has = false, nowMs = Date.now() }) {
  if (!STARTABLE[pkg]) return { ok: false, reason: 'plan' };
  try {
    if (await startedByEmail(db, email, leadId, nowMs)) return { ok: false, reason: 'email' };
  } catch { return { ok: false, reason: 'not ready' }; } // before migration 0038
  if (has) return { ok: true };
  const net = await hitOnce(db, `held:ip:${ip}`, leadId, PER_DAYS * 86400);
  if (!net.allowed) return { ok: false, reason: 'network' };
  const site = await hit(db, 'held:all', SITE_DAILY_CAP, 86400);
  if (!site.allowed) return { ok: false, reason: 'site' };
  return { ok: true };
}

// The lead a start token belongs to (unused, under 30 days old), or null.
export async function leadForToken(db, token, nowMs = Date.now()) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9]{32}$/.test(token)) return null;
  try {
    const lead = await db.prepare('SELECT id, package, organization, email, created_at FROM leads WHERE start_token_hash = ? AND org_id IS NULL')
      .bind(await sha(token)).first();
    if (!lead || !STARTABLE[lead.package]) return null;
    if (Date.parse(lead.created_at) < nowMs - PER_DAYS * 86400000) return null;
    return { ...lead, plan: STARTABLE[lead.package] };
  } catch { return null; }
}
