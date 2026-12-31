// POST   /manage/api/events/:eventId/teams/:teamId/roster-link  make or replace
// DELETE /manage/api/events/:eventId/teams/:teamId/roster-link  turn it off
// A roster link lets a team captain type player names (FL-6). Making a new
// one stops the old one at once. Never opens scoring.

import { newToken, json, err } from '../../../../../../_shared.js';
import { logAudit } from '../../../../../../_audit.js';
import { eventPlan } from '../../../../../../_plan_limits.js';

async function load(db, eventId, teamId) {
  const event = await db.prepare('SELECT id, status FROM events WHERE id = ?').bind(eventId).first();
  if (!event) return { error: err('Event not found', 404) };
  const team = await db.prepare('SELECT id, team_name, roster_token FROM teams WHERE id = ? AND event_id = ?')
    .bind(teamId, eventId).first();
  if (!team) return { error: err('Team not found in this event', 404) };
  return { event, team };
}

export async function onRequestPost(context) {
  const db = context.env.DB;
  const { eventId, teamId } = context.params;
  const { event, team, error } = await load(db, eventId, teamId);
  if (error) return error;
  const plan = await eventPlan(db, eventId);
  if (plan.id === 'group_free') return err('Roster links come with paid plans.', 403);
  if (event.status === 'completed') return err('This event is finished, so roster links are off.', 400);

  let token = newToken(24);
  for (let attempt = 0; ; attempt++) {
    try {
      await db.prepare('UPDATE teams SET roster_token = ? WHERE id = ?').bind(token, teamId).run();
      break;
    } catch (e) {
      const msg = String(e?.message || e);
      if (/UNIQUE constraint failed/i.test(msg) && attempt < 2) { token = newToken(24); continue; }
      if (/no such column/i.test(msg)) return err('Roster links are not switched on yet.', 503);
      console.error('[db]', msg);
      return err('Database error. Please try again.', 500);
    }
  }
  await logAudit(db, {
    event_id: eventId, entity_type: 'team', entity_id: teamId,
    action: team.roster_token ? 'roster_link_new' : 'roster_link_on', actor: 'admin', actor_label: team.team_name,
  });
  return json({ success: true, team_id: teamId, team_name: team.team_name, roster_token: token });
}

export async function onRequestDelete(context) {
  const db = context.env.DB;
  const { eventId, teamId } = context.params;
  const { team, error } = await load(db, eventId, teamId);
  if (error) return error;
  await db.prepare('UPDATE teams SET roster_token = NULL WHERE id = ?').bind(teamId).run();
  if (team.roster_token) {
    await logAudit(db, {
      event_id: eventId, entity_type: 'team', entity_id: teamId,
      action: 'roster_link_off', actor: 'admin', actor_label: team.team_name,
    });
  }
  return json({ success: true, team_id: teamId });
}
