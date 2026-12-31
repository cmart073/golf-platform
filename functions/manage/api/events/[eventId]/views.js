// GET /manage/api/events/:eventId/views
// Sponsor exposure report data (FL-32): page-open counts for the event plus
// the event's sponsors and where each one shows. Admin only: Cloudflare
// Access plus the org/event scope in _middleware.
import { replyWith } from '../../../../_shared.js';
import { summarize, PAGE_LABEL } from '../../../../_view_counts.js';
import { eventPlan } from '../../../../_plan_limits.js';

const { json, err } = replyWith({ 'Cache-Control': 'no-store' });

export async function onRequestGet(context) {
  const db = context.env.DB;
  const eventId = context.params.eventId;

  const event = await db.prepare('SELECT id, name, date, status, org_id FROM events WHERE id = ?').bind(eventId).first();
  if (!event) return err('Event not found', 404);
  const org = await db.prepare('SELECT name, logo_url FROM organizations WHERE id = ?').bind(event.org_id).first();
  const plan = await eventPlan(db, eventId);

  const { results: sponsors } = await db.prepare(
    'SELECT * FROM sponsors WHERE event_id = ? ORDER BY display_order ASC'
  ).bind(eventId).all();

  let rows = [];
  let switchedOn = true;
  try {
    ({ results: rows } = await db.prepare(
      'SELECT day, page, n FROM event_view_counts WHERE event_id = ? ORDER BY day'
    ).bind(eventId).all());
  } catch (e) {
    if (!/no such table/i.test(String(e?.message || e))) throw e;
    switchedOn = false;
  }

  return json({
    event: { id: event.id, name: event.name, date: event.date, status: event.status },
    org: { name: org?.name || '', logo_url: org?.logo_url || null },
    counted: !!plan.features.sponsors,
    switched_on: switchedOn,
    pages: PAGE_LABEL,
    ...summarize(rows || [], sponsors || []),
  });
}
