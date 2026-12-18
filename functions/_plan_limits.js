// What each plan lets an organizer do, and the checks that hold them to it.
//
// The owner (Fairways Live) is never blocked: the owner sets up customers and
// may go past a plan on purpose. Organizers get a clear 403 that names the
// plan and what it covers, so they know to ask for a bigger plan.
//
// Plans come from GROUP_PLANS in _season.js. The features below match what
// the homepage promises for each plan.

import { planFor, entryPlayers } from './_season.js';

export const PLAN_FEATURES = {
  full:       { branding: true,  sponsors: true,  double_points: true,  best_rounds: true,  custom_points: true,  rematch: true,  leagues: true },
  group_free: { branding: false, sponsors: false, double_points: false, best_rounds: false, custom_points: false, rematch: false, leagues: false },
  foursome:   { branding: false, sponsors: false, double_points: true,  best_rounds: false, custom_points: false, rematch: true,  leagues: false },
  crew:       { branding: true,  sponsors: false, double_points: true,  best_rounds: true,  custom_points: false, rematch: true,  leagues: false },
  league:     { branding: true,  sponsors: false, double_points: true,  best_rounds: true,  custom_points: true,  rematch: true,  leagues: true },
};

// Which plan first unlocks each feature, for the upgrade note.
const FIRST_PLAN = {
  branding: 'Crew', sponsors: 'Full access', double_points: 'Foursome',
  best_rounds: 'Crew', custom_points: 'League', rematch: 'Foursome',
  leagues: 'League',
};

const FEATURE_LABEL = {
  branding: 'Your logo and colors',
  sponsors: 'Sponsor logos',
  double_points: 'Double-points rounds',
  best_rounds: 'Counting only best rounds',
  custom_points: 'Custom points by place',
  rematch: 'Rematches',
  leagues: 'More than one league table',
};

export function planInfo(groupPlan) {
  const plan = planFor(groupPlan);
  const features = PLAN_FEATURES[plan.id] || PLAN_FEATURES.full;
  return { ...plan, features };
}

export function featureNote(planName, feature) {
  return `${FEATURE_LABEL[feature]} come with the ${FIRST_PLAN[feature]} plan. You're on ${planName}. Ask Fairways Live to move you up.`;
}

export function playersNote(plan) {
  return `Your ${plan.name} plan covers up to ${plan.players} players in an event. Ask Fairways Live to move you to a bigger plan.`;
}

// Distinct players across a list of teams (rows with team_name, players_json).
export function countPlayers(teams) {
  const seen = new Set();
  for (const t of teams || []) for (const p of entryPlayers(t)) seen.add(p.key);
  return seen.size;
}

export function isOwner(context) {
  // No access object means the admin check is off (local dev); treat as owner.
  return !context.data?.access || !!context.data.access.owner;
}

export async function orgPlan(db, orgId) {
  const row = await db.prepare('SELECT group_plan FROM organizations WHERE id = ?').bind(orgId).first();
  return planInfo(row?.group_plan);
}

export async function eventPlan(db, eventId) {
  const row = await db.prepare(
    'SELECT o.group_plan FROM events e JOIN organizations o ON o.id = e.org_id WHERE e.id = ?'
  ).bind(eventId).first();
  return planInfo(row?.group_plan);
}

function deny(message) {
  return new Response(JSON.stringify({ error: message, plan_limit: true }), {
    status: 403, headers: { 'Content-Type': 'application/json' },
  });
}

// Returns a 403 Response when an organizer lacks the feature, else null.
export async function requireFeature(context, plan, feature) {
  if (isOwner(context)) return null;
  return plan.features[feature] ? null : deny(featureNote(plan.name, feature));
}

// Checks the event roster after a change. `change(teams)` returns the teams
// as they would be. Returns a 403 Response when an organizer would go over.
export async function checkRoster(context, eventId, change) {
  if (isOwner(context)) return null;
  const db = context.env.DB;
  const plan = await eventPlan(db, eventId);
  if (plan.players == null) return null;
  const { results } = await db.prepare('SELECT id, team_name, players_json FROM teams WHERE event_id = ?').bind(eventId).all();
  const before = countPlayers(results || []);
  const after = countPlayers(change(results || []));
  // Never block a change that does not add players (fixing a name, say).
  if (after <= plan.players || after <= before) return null;
  return deny(playersNote(plan));
}

// Usage numbers for the organization dashboard.
export async function orgUsage(db, orgId) {
  const { results: events } = await db.prepare(
    'SELECT id, status FROM events WHERE org_id = ?'
  ).bind(orgId).all();
  const { results: teams } = await db.prepare(
    'SELECT t.event_id, t.team_name, t.players_json FROM teams t JOIN events e ON e.id = t.event_id WHERE e.org_id = ?'
  ).bind(orgId).all();
  const byEvent = new Map();
  for (const t of teams || []) {
    if (!byEvent.has(t.event_id)) byEvent.set(t.event_id, []);
    byEvent.get(t.event_id).push(t);
  }
  const playersByEvent = {};
  let largest = 0;
  for (const [id, list] of byEvent) {
    const n = countPlayers(list);
    playersByEvent[id] = n;
    if (n > largest) largest = n;
  }
  const courses = await db.prepare('SELECT COUNT(*) AS n FROM courses WHERE org_id = ?').bind(orgId).first();
  const all = events || [];
  return {
    events: all.length,
    live: all.filter((e) => e.status === 'live').length,
    completed: all.filter((e) => e.status === 'completed').length,
    largest_event_players: largest,
    players_by_event: playersByEvent,
    courses: Number(courses?.n || 0),
  };
}

// Season settings: custom points by place need League, best rounds need Crew.
// Only a change counts, so an organizer can still rename a season the owner
// set up past their plan. `before` is the saved season, or null for a new one.
export async function seasonPlanCheck(context, plan, next, before) {
  if (isOwner(context)) return null;
  const was = before || { points_mode: 'beat_field', best_rounds: 0, points_table_json: null };
  const pointsChanged = next.points_mode === 'place_table'
    && (was.points_mode !== 'place_table' || next.points_table_json !== was.points_table_json);
  if (pointsChanged && !plan.features.custom_points) return deny(featureNote(plan.name, 'custom_points'));
  const bestChanged = next.best_rounds > 0 && Number(was.best_rounds || 0) !== next.best_rounds;
  if (bestChanged && !plan.features.best_rounds) return deny(featureNote(plan.name, 'best_rounds'));
  // FL-51: turning a season into a league needs the League plan.
  const leagueOn = Number(next.picked_only) === 1 && Number(was.picked_only || 0) !== 1;
  if (leagueOn && !plan.features.leagues) return deny(featureNote(plan.name, 'leagues'));
  return null;
}
