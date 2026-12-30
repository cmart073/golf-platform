// PUT /manage/api/events/:eventId/name-display  { name_display: 'full' | 'short' }
// How names show on the public leaderboard, TV, results, embed and season
// page (FL-30). Admin only: Cloudflare Access plus the org/event scope in
// _middleware. Admin screens always keep full names.
import { json, err } from '../../../../_shared.js';
import { cleanNameDisplay } from '../../../../_names.js';
import { logAudit } from '../../../../_audit.js';

export async function onRequestPut(context) {
  const db = context.env.DB;
  const eventId = context.params.eventId;
  let body;
  try { body = await context.request.json(); } catch { return err('Invalid JSON'); }
  const value = cleanNameDisplay(body?.name_display);
  if (!value) return err("name_display must be 'full' or 'short'");

  let event;
  try {
    event = await db.prepare('SELECT id, name_display FROM events WHERE id = ?').bind(eventId).first();
  } catch (e) {
    if (/no such column|has no column/i.test(String(e?.message || e))) {
      return err('Name display is not switched on yet. Please try again later.', 503);
    }
    throw e;
  }
  if (!event) return err('Event not found', 404);

  if (event.name_display !== value) {
    await db.prepare('UPDATE events SET name_display = ? WHERE id = ?').bind(value, eventId).run();
    await logAudit(db, {
      event_id: eventId,
      entity_type: 'event',
      entity_id: eventId,
      action: 'name_display',
      actor: 'admin',
      before: event.name_display || 'full',
      after: value,
    });
  }
  return json({ name_display: value });
}
