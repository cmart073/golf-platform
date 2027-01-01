// PUT /manage/api/events/:eventId/use-handicaps  { use_handicaps: true | false }
// FL-107: this one switch decides whether handicap strokes count, in every
// game and on every screen. The wizard sets it. Strokes typed in later on an
// event that has it off would count nowhere, so the event page can turn it on.
import { json, err } from '../../../../_shared.js';
import { logAudit } from '../../../../_audit.js';

export async function onRequestPut(context) {
  const db = context.env.DB;
  const eventId = context.params.eventId;
  let body;
  try { body = await context.request.json(); } catch { return err('Invalid JSON'); }
  if (typeof body?.use_handicaps !== 'boolean') return err('use_handicaps must be true or false');
  const event = await db.prepare('SELECT id, use_handicaps FROM events WHERE id = ?').bind(eventId).first();
  if (!event) return err('Event not found', 404);
  const on = body.use_handicaps ? 1 : 0;
  if (Number(event.use_handicaps) !== on) {
    await db.prepare('UPDATE events SET use_handicaps = ? WHERE id = ?').bind(on, eventId).run();
    await logAudit(db, { event_id: eventId, entity_type: 'event', entity_id: eventId, action: 'use_handicaps', actor: 'admin', before: Number(event.use_handicaps) === 1, after: body.use_handicaps });
  }
  return json({ use_handicaps: body.use_handicaps });
}
