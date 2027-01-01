// PUT /manage/api/events/:eventId/partners  { sides } (FAIR-79)
// Who plays with whom, from the event page: the same change the group can make
// on its card, by the same rules.
import { err } from '../../../../_shared.js';
import { eventPlan, isOwner } from '../../../../_plan_limits.js';
import { changeSides } from '../../../../_sides.js';

export async function onRequestPut(context) {
  const db = context.env.DB;
  let body;
  try { body = await context.request.json(); } catch { return err('Invalid JSON'); }
  const event = await db.prepare('SELECT * FROM events WHERE id = ?').bind(context.params.eventId).first();
  if (!event) return err('Event not found', 404);
  return changeSides(db, event, body, { actor: 'admin', plan: isOwner(context) ? null : await eventPlan(db, event.id) });
}
