// POST /manage/api/events/:eventId/roster-links
// Makes a roster link (FL-6) for every team that is missing names and has
// no link and no score yet. Returns every incomplete team's link, so the
// organizer can copy them all at once.

import { newToken, json, err } from '../../../../_shared.js';
import { logAudit } from '../../../../_audit.js';
import { eventPlan } from '../../../../_plan_limits.js';
import { parseNames, isIncomplete, teamHasScores } from '../../../../_roster.js';

export async function onRequestPost(context) {
  const db = context.env.DB;
  const { eventId } = context.params;
  const event = await db.prepare('SELECT id, status, team_size FROM events WHERE id = ?').bind(eventId).first();
  if (!event) return err('Event not found', 404);
  const plan = await eventPlan(db, eventId);
  if (plan.id === 'group_free') return err('Roster links come with paid plans.', 403);
  if (event.status === 'completed') return err('This event is finished, so roster links are off.', 400);

  let teams;
  try {
    ({ results: teams } = await db.prepare(
      'SELECT id, team_name, players_json, roster_token FROM teams WHERE event_id = ? ORDER BY created_at'
    ).bind(eventId).all());
  } catch (e) {
    if (/no such column/i.test(String(e?.message || e))) return err('Roster links are not switched on yet.', 503);
    throw e;
  }

  const out = [];
  let made = 0;
  for (const t of teams || []) {
    if (!isIncomplete(event, parseNames(t.players_json))) continue;
    let token = t.roster_token;
    if (!token) {
      if (await teamHasScores(db, t.id)) continue;
      token = newToken(24);
      try {
        await db.prepare('UPDATE teams SET roster_token = ? WHERE id = ? AND roster_token IS NULL').bind(token, t.id).run();
      } catch (e) {
        console.error('[db]', e?.message || e);
        continue;
      }
      made++;
      await logAudit(db, { event_id: eventId, entity_type: 'team', entity_id: t.id, action: 'roster_link_on', actor: 'admin', actor_label: t.team_name });
    }
    out.push({ team_id: t.id, team_name: t.team_name, roster_token: token });
  }
  return json({ success: true, made, links: out });
}
