import { cleanUrl } from '../../../../../../_shared.js';
import { eventPlan, requireFeature } from '../../../../../../_plan_limits.js';
import { cleanSponsorName, cleanHoleNumber } from '../../../../../../_sponsors.js';

function json(data, status = 200) { return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } }); }
function err(message, status = 400) { return json({ error: message }, status); }

export async function onRequestDelete(context) {
  const db = context.env.DB;
  const { eventId, sponsorId } = context.params;

  const sponsor = await db.prepare(
    'SELECT id FROM sponsors WHERE id = ? AND event_id = ?'
  ).bind(sponsorId, eventId).first();
  if (!sponsor) return err('Sponsor not found', 404);

  await db.prepare('DELETE FROM sponsors WHERE id = ?').bind(sponsorId).run();
  return json({ success: true, deleted: sponsorId });
}

// Change a sponsor's name, hole or link. The sponsor must belong to this
// event (org scoping is done by the admin middleware on eventId).
export async function onRequestPatch(context) {
  const db = context.env.DB;
  const { eventId, sponsorId } = context.params;
  let body;
  try { body = await context.request.json(); } catch { return err('Send the changes as JSON'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return err('Send the changes as JSON');

  const event = await db.prepare('SELECT id, holes FROM events WHERE id = ?').bind(eventId).first();
  if (!event) return err('Event not found', 404);

  const sponsor = await db.prepare(
    'SELECT id FROM sponsors WHERE id = ? AND event_id = ?'
  ).bind(sponsorId, eventId).first();
  if (!sponsor) return err('Sponsor not found', 404);

  const locked = await requireFeature(context, await eventPlan(db, eventId), 'sponsors');
  if (locked) return locked;

  const sets = [];
  const vals = [];
  const out = {};
  if (body.name !== undefined) {
    const name = cleanSponsorName(body.name);
    if (name && typeof name === 'object') return err(name.error);
    sets.push('name = ?'); vals.push(name || null); out.name = name || null;
  }
  if (body.link_url !== undefined) {
    const link = cleanUrl(body.link_url);
    if (link === undefined) return err('The sponsor link must be a web address that starts with https://');
    sets.push('link_url = ?'); vals.push(link || null); out.link_url = link || null;
  }
  if (body.hole_number !== undefined) {
    const hole = cleanHoleNumber(body.hole_number, event.holes);
    if (hole.error) return err(hole.error);
    sets.push('hole_number = ?'); vals.push(hole.value); out.hole_number = hole.value;
  }
  if (sets.length === 0) return err('Nothing to change');

  try {
    if (out.hole_number != null) {
      const taken = await db.prepare(
        'SELECT id FROM sponsors WHERE event_id = ? AND hole_number = ? AND id != ?'
      ).bind(eventId, out.hole_number, sponsorId).first();
      if (taken) return err(`Hole ${out.hole_number} already has a sponsor. Remove it first.`, 409);
    }
    await db.prepare(`UPDATE sponsors SET ${sets.join(', ')} WHERE id = ? AND event_id = ?`)
      .bind(...vals, sponsorId, eventId).run();
  } catch (e) {
    if (/no such column|has no column/i.test(String(e?.message || e))) {
      return err('Hole sponsors are not switched on yet. Please try again later.', 503);
    }
    throw e;
  }
  return json({ success: true, id: sponsorId, ...out });
}
