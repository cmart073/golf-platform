// FL-51: leagues inside one organization (a course running a Tuesday men's
// league, a Wednesday ladies' league and outings). A league is a season with
// picked_only = 1; a round joins one league through events.season_id.
// Migration 0035 adds both columns. Until it runs, league controls answer
// 503 and everything else works as before.
import { orgPlan, requireFeature } from './_plan_limits.js';
import { err } from './_shared.js';

export const LEAGUES_OFF = 'Leagues aren\u2019t switched on yet.';

export function isMissingColumn(e) {
  return /no such column|has no column|no column named/i.test(String(e?.message || e));
}

// Ids of every league in the org (public or not), so a date season can leave
// their rounds out. Empty before the migration.
export async function orgLeagueIds(db, orgId) {
  try {
    const { results } = await db.prepare('SELECT id FROM seasons WHERE org_id = ? AND picked_only = 1').bind(orgId).all();
    return new Set((results || []).map(r => r.id));
  } catch (e) {
    if (isMissingColumn(e)) return new Set();
    throw e;
  }
}

// Checks a season_id sent from the admin. null or '' clears it.
// Returns { id } or { response } (a ready error reply).
export async function checkLeague(context, orgId, raw) {
  if (raw === null || raw === '') return { id: null };
  const db = context.env.DB;
  const id = String(raw).slice(0, 80);
  let row;
  try {
    row = await db.prepare('SELECT id, picked_only FROM seasons WHERE id = ? AND org_id = ?').bind(id, orgId).first();
  } catch (e) {
    if (isMissingColumn(e)) return { response: err(LEAGUES_OFF, 503) };
    throw e;
  }
  if (!row || Number(row.picked_only) !== 1) return { response: err('League not found', 404) };
  const locked = await requireFeature(context, await orgPlan(db, orgId), 'leagues');
  if (locked) return { response: locked };
  return { id };
}

// Puts a round in a league (or none). Returns an error reply or null.
export async function setEventLeague(db, eventId, seasonId) {
  try {
    await db.prepare('UPDATE events SET season_id = ? WHERE id = ?').bind(seasonId, eventId).run();
    return null;
  } catch (e) {
    if (isMissingColumn(e)) return err(LEAGUES_OFF, 503);
    throw e;
  }
}

// A copied round (clone, rematch) stays in its league. Quietly does nothing
// before the migration or when the source round has no league.
export async function copyEventLeague(db, sourceEvent, newEventId) {
  if (!sourceEvent?.season_id) return;
  try {
    await db.prepare('UPDATE events SET season_id = ? WHERE id = ?').bind(sourceEvent.season_id, newEventId).run();
  } catch (e) {
    if (!isMissingColumn(e)) throw e;
  }
}

// True once migration 0035 has run.
export async function leaguesReady(db) {
  try {
    await db.prepare('SELECT picked_only FROM seasons LIMIT 1').all();
    await db.prepare('SELECT season_id FROM events LIMIT 1').all();
    return true;
  } catch (e) {
    if (isMissingColumn(e)) return false;
    throw e;
  }
}

// Statements that save a season's league flag. Turning a league on also turns
// season tracking on, since a league table can't be reached without it.
// Turning it off frees the league's rounds (no scores touched).
export function leagueFlagStatements(db, orgId, seasonId, picked) {
  const out = [db.prepare('UPDATE seasons SET picked_only = ? WHERE id = ? AND org_id = ?').bind(picked ? 1 : 0, seasonId, orgId)];
  if (picked) out.push(db.prepare('UPDATE organizations SET season_tracking = 1 WHERE id = ?').bind(orgId));
  else out.push(db.prepare('UPDATE events SET season_id = NULL WHERE season_id = ? AND org_id = ?').bind(seasonId, orgId));
  return out;
}
