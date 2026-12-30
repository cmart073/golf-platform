// PUT /manage/api/events/:eventId/announcement  { text }
// Sets (or, with empty text, clears) the event's announcement banner.
// Admin only: Cloudflare Access plus the org/event scope in _middleware.
import { json, err, now } from '../../../../_shared.js';
import { cleanAnnouncement, publicAnnouncement } from '../../../../_announcement.js';
import { logAudit } from '../../../../_audit.js';

export async function onRequestPut(context) {
  const db = context.env.DB;
  const eventId = context.params.eventId;
  let body;
  try { body = await context.request.json(); } catch { return err('Invalid JSON'); }
  const cleaned = cleanAnnouncement(body?.text ?? null);
  if (cleaned.error) return err(cleaned.error);

  let event;
  try {
    event = await db.prepare('SELECT id, announcement FROM events WHERE id = ?').bind(eventId).first();
  } catch (e) {
    if (/no such column|has no column/i.test(String(e?.message || e))) {
      return err('Announcements are not switched on yet. Please try again later.', 503);
    }
    throw e;
  }
  if (!event) return err('Event not found', 404);

  const at = cleaned.value ? now() : null;
  await db.prepare('UPDATE events SET announcement = ?, announcement_updated_at = ? WHERE id = ?')
    .bind(cleaned.value, at, eventId).run();

  await logAudit(db, {
    event_id: eventId,
    entity_type: 'event',
    entity_id: eventId,
    action: cleaned.value ? 'announcement' : 'announcement_clear',
    actor: 'admin',
    before: event.announcement || null,
    after: cleaned.value,
  });

  return json({ announcement: publicAnnouncement({ announcement: cleaned.value, announcement_updated_at: at }) });
}
