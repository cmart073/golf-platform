// FL-50: playing groups inside one round, each with its own scorer link.
//   GET    -> { groups: [{ id, label, scorer_url, team_ids, players }], unassigned, locked, note }
//   POST   { mode: 'auto', size: 2..6, order: 'tee_time'|'starting_hole'|'entry' }
//          or { assignments: [{ team_id, label }] }
//          -> a split replaces every group with new links (old group links stop
//             working); assignments keep the link of each group that keeps its name
//   DELETE -> turns groups off (players stay, links stop working)
// Single-scorer rounds only, draft or live. Crew, League and Full access.
// Org scope comes from the admin middleware (/events/:id).
import { json, err } from '../../../../../_shared.js';
import { logAudit } from '../../../../../_audit.js';
import { eventPlan, requireFeature, featureNote, isOwner } from '../../../../../_plan_limits.js';
import { playGroupsReady } from '../../../../../_scorer.js';
import { planGroups, oneCardGames, replaceStatements, ONE_CARD_NOTE, GROUPS_OFF } from '../../../../../_play_groups.js';

async function loadEvent(db, eventId) {
  return db.prepare(
    'SELECT id, status, locked_at, scoring_mode, event_type, enabled_games_json FROM events WHERE id = ?'
  ).bind(eventId).first();
}

const singleScorer = (e) => e.scoring_mode === 'single' || (!e.scoring_mode && e.event_type === 'weekly_match');

// Shared checks. Returns an error reply or null.
export async function groupsGuard(context, event, { write = false } = {}) {
  const db = context.env.DB;
  if (!event) return err('Event not found', 404);
  if (!(await playGroupsReady(db))) return err(GROUPS_OFF, 503);
  if (!singleScorer(event)) return err('Groups are for rounds scored on one link. Outings already have a link per team.', 409);
  if (!write) return null;
  if (event.status === 'completed' || event.locked_at) return err('This round is finished, so its groups can\u2019t change.', 409);
  const locked = await requireFeature(context, await eventPlan(db, event.id), 'play_groups');
  if (locked) return locked;
  if (oneCardGames(event.enabled_games_json).length) return err(ONE_CARD_NOTE, 409);
  return null;
}

export async function listGroups(db, eventId) {
  const [{ results: groups }, { results: teams }] = await Promise.all([
    db.prepare('SELECT id, label, sort, scorer_token FROM play_groups WHERE event_id = ? ORDER BY sort, label').bind(eventId).all(),
    db.prepare('SELECT id, team_name, play_group_id FROM teams WHERE event_id = ? ORDER BY team_name').bind(eventId).all(),
  ]);
  const by = new Map((groups || []).map(g => [g.id, []]));
  const unassigned = [];
  for (const t of teams || []) {
    if (t.play_group_id && by.has(t.play_group_id)) by.get(t.play_group_id).push(t);
    else unassigned.push({ id: t.id, name: t.team_name });
  }
  return {
    groups: (groups || []).map(g => ({
      id: g.id, label: g.label, sort: g.sort, scorer_url: `/match/${g.scorer_token}`,
      team_ids: by.get(g.id).map(t => t.id), players: by.get(g.id).map(t => t.team_name),
    })),
    unassigned: (groups || []).length ? unassigned : [],
  };
}

export async function onRequestGet(context) {
  const db = context.env.DB;
  const event = await loadEvent(db, context.params.eventId);
  const bad = await groupsGuard(context, event);
  if (bad) return bad;
  const plan = await eventPlan(db, event.id);
  const planLocked = !isOwner(context) && !plan.features.play_groups;
  const games = oneCardGames(event.enabled_games_json);
  return json({
    ...(await listGroups(db, event.id)),
    locked: planLocked,
    note: planLocked ? featureNote(plan.name, 'play_groups') : (games.length ? ONE_CARD_NOTE : null),
    can_change: !planLocked && !games.length && event.status !== 'completed' && !event.locked_at,
  });
}

export async function onRequestPost(context) {
  const db = context.env.DB;
  const event = await loadEvent(db, context.params.eventId);
  const bad = await groupsGuard(context, event, { write: true });
  if (bad) return bad;
  const body = await context.request.json().catch(() => ({}));
  const { results: teams } = await db.prepare(
    'SELECT id, team_name, tee_time, starting_hole, created_at FROM teams WHERE event_id = ?'
  ).bind(event.id).all();
  const planned = planGroups(body, teams || []);
  if (planned.error) return err(planned.error);
  const before = await listGroups(db, event.id);
  // Moving players by hand keeps each named group's link; a new split doesn't.
  const keep = Array.isArray(body.assignments) ? new Map(before.groups.map(g => [g.label, g])) : new Map();
  await db.batch(replaceStatements(db, event.id, planned.groups, undefined, keep));
  const after = await listGroups(db, event.id);
  await logAudit(db, {
    event_id: event.id, entity_type: 'event', entity_id: event.id, action: 'play_groups', actor: 'admin',
    before: before.groups.map(g => ({ label: g.label, team_ids: g.team_ids })),
    after: after.groups.map(g => ({ label: g.label, team_ids: g.team_ids })),
    reason: Array.isArray(body.assignments) ? 'Groups set by hand' : 'Split into groups',
  });
  return json(after, 201);
}

export async function onRequestDelete(context) {
  const db = context.env.DB;
  const event = await loadEvent(db, context.params.eventId);
  const bad = await groupsGuard(context, event);
  if (bad) return bad;
  if (event.status === 'completed' || event.locked_at) return err('This round is finished, so its groups can\u2019t change.', 409);
  const before = await listGroups(db, event.id);
  await db.batch(replaceStatements(db, event.id, []));
  await logAudit(db, {
    event_id: event.id, entity_type: 'event', entity_id: event.id, action: 'play_groups', actor: 'admin',
    before: before.groups.map(g => ({ label: g.label, team_ids: g.team_ids })), after: [], reason: 'Groups turned off',
  });
  return json({ success: true, groups: [] });
}
