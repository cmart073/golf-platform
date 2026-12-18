// FL-50: who a scorer link belongs to. A round's main link is
// events.scorer_token. A league round split into groups also has one link
// per group (play_groups.scorer_token); a group link sees and scores only
// its own players. Every route under api/score/match/[scorerToken] looks
// the token up here, never with its own "scorer_token" query.
//
// sqlFor(col) returns the route's own SELECT with "<col> = ?" as the
// condition (col is "scorer_token" or "id"), so each route keeps its columns.
import { err } from './_shared.js';

// Routes a group link may use. Everything else needs the main link.
export const GROUP_LINK_ROUTES = ['context', 'hole', 'mulligan'];

export const MAIN_LINK_ONLY = 'Use the main scorer link for this';

export function mainLinkOnly() {
  return err(MAIN_LINK_ONLY, 403);
}

function missing(e) {
  return /no such (table|column)/i.test(String(e?.message || e));
}

// Returns { event, group } (group null on the main link) or null.
export async function loadScorer(db, token, sqlFor) {
  const t = String(token || '');
  if (!t || t.length > 200) return null;
  const event = await db.prepare(sqlFor('scorer_token')).bind(t).first();
  if (event) return { event, group: null };
  let g = null;
  try {
    g = await db.prepare('SELECT id, event_id, label FROM play_groups WHERE scorer_token = ?').bind(t).first();
  } catch (e) {
    if (!missing(e)) throw e; // before migration 0033 there are no group links
  }
  if (!g) return null;
  const ev = await db.prepare(sqlFor('id')).bind(g.event_id).first();
  return ev ? { event: ev, group: { id: g.id, label: g.label } } : null;
}

// The teams (players, in a single-scorer round) in one group.
export async function groupTeamIds(db, groupId) {
  const { results } = await db.prepare('SELECT id FROM teams WHERE play_group_id = ?').bind(groupId).all();
  return new Set((results || []).map(r => r.id));
}

// True once migration 0033 has run (the table and teams.play_group_id).
export async function playGroupsReady(db) {
  try {
    await db.prepare('SELECT id FROM play_groups LIMIT 1').all();
    await db.prepare('SELECT play_group_id FROM teams LIMIT 1').all();
    return true;
  } catch (e) {
    if (missing(e)) return false;
    throw e;
  }
}
