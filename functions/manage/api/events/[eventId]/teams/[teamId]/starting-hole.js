// PATCH /manage/api/events/:eventId/teams/:teamId/starting-hole
// Sets or clears a team's starting hole for shotgun-start events.
// Body: { starting_hole: 7 }  — integer 1–18, or null to clear.
import { json, err } from '../../../../../../_shared.js';
import { checkStartingHoles } from '../../../../../../_plan_limits.js';

export async function onRequestPatch(context) {
  const db = context.env.DB;
  const { eventId, teamId } = context.params;
  const body = await context.request.json().catch(() => ({}));

  const team = await db.prepare(
    'SELECT id, team_name, starting_hole FROM teams WHERE id = ? AND event_id = ?'
  ).bind(teamId, eventId).first();
  if (!team) return err('Team not found', 404);

  const { starting_hole } = body;

  let hole = null;
  if (starting_hole != null) {
    const n = parseInt(starting_hole);
    if (isNaN(n) || n < 1 || n > 18) return err('starting_hole must be 1–18');
    hole = n;
  }

  // FL-60: a different hole per team is a shotgun start (Outing plans).
  const refused = await checkStartingHoles(context, eventId, [{ hole, saved: team.starting_hole }]);
  if (refused) return refused;

  await db.prepare(
    'UPDATE teams SET starting_hole = ? WHERE id = ?'
  ).bind(hole, teamId).run();

  return json({ success: true, team_id: teamId, starting_hole: hole });
}
