// PATCH /api/admin/events/:eventId/holes
// Body: { holes: [{ hole_number, par?, hcp_index? }] }
// Fixes this event's own copy of the pars and hole handicaps (the course
// keeps its own). Scores are not touched; only to-par figures move.
// A completed event must be reopened first so final results don't change
// by accident.
import { logAudit } from '../../../../../_audit.js';

function json(data, status = 200) { return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } }); }
function err(message, status = 400) { return json({ error: message }, status); }

export async function onRequestPatch(context) {
  const db = context.env.DB;
  const { eventId } = context.params;
  const body = await context.request.json().catch(() => ({}));
  if (!Array.isArray(body.holes) || body.holes.length === 0) return err('Send the holes to change');

  const event = await db.prepare('SELECT id, status, holes FROM events WHERE id = ?').bind(eventId).first();
  if (!event) return err('Event not found', 404);
  if (event.status === 'completed') return err('This event is complete. Reopen it before you change pars.');

  const { results: current } = await db.prepare(
    'SELECT hole_number, par, hcp_index FROM event_holes WHERE event_id = ? ORDER BY hole_number'
  ).bind(eventId).all();
  const byHole = Object.fromEntries(current.map((h) => [h.hole_number, { ...h }]));

  for (const h of body.holes) {
    const n = parseInt(h.hole_number);
    if (!byHole[n]) return err(`Hole ${h.hole_number} is not in this event`);
    if (h.par !== undefined) {
      const par = parseInt(h.par);
      if (!(par >= 3 && par <= 6)) return err(`Hole ${n}: par must be 3 to 6`);
      byHole[n].par = par;
    }
    if (h.hcp_index !== undefined) {
      const hi = h.hcp_index === '' || h.hcp_index == null ? null : parseInt(h.hcp_index);
      if (hi != null && !(hi >= 1 && hi <= 18)) return err(`Hole ${n}: hole handicap must be 1 to 18`);
      byHole[n].hcp_index = hi;
    }
  }
  // A hole handicap being set must not match another hole's. Older clashes
  // between holes not in this request don't block a par fix.
  const sent = new Set(body.holes.map((h) => parseInt(h.hole_number)));
  for (const n of sent) {
    const hi = byHole[n].hcp_index;
    if (hi == null || body.holes.find((h) => parseInt(h.hole_number) === n)?.hcp_index === undefined) continue;
    const other = Object.values(byHole).find((h) => h.hole_number !== n && h.hcp_index === hi);
    if (other) return err(`Hole ${other.hole_number} already has hole handicap ${hi}. Each hole needs a different number.`);
  }

  const changed = Object.values(byHole).filter((h) => {
    const c = current.find((x) => x.hole_number === h.hole_number);
    return c.par !== h.par || (c.hcp_index ?? null) !== (h.hcp_index ?? null);
  });
  if (changed.length) {
    await db.batch(changed.map((h) => db.prepare(
      'UPDATE event_holes SET par = ?, hcp_index = ? WHERE event_id = ? AND hole_number = ?'
    ).bind(h.par, h.hcp_index ?? null, eventId, h.hole_number)));
    await logAudit(db, {
      event_id: eventId, entity_type: 'event', entity_id: eventId, action: 'edit_holes', actor: 'admin',
      before: changed.map((h) => current.find((x) => x.hole_number === h.hole_number)),
      after: changed,
    });
  }
  return json({ success: true, holes: Object.values(byHole) });
}
