import { cleanUrl } from '../../../../../_shared.js';
import { eventPlan, requireFeature } from '../../../../../_plan_limits.js';
import { cleanSponsorName, cleanHoleNumber } from '../../../../../_sponsors.js';

function newId(prefix = '') { return prefix + crypto.randomUUID().replace(/-/g, '').slice(0, 20); }
function json(data, status = 200) { return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } }); }
function err(message, status = 400) { return json({ error: message }, status); }
function now() { return new Date().toISOString(); }

export async function onRequestGet(context) {
  const db = context.env.DB;
  const eventId = context.params.eventId;
  const { results } = await db.prepare(
    'SELECT * FROM sponsors WHERE event_id = ? ORDER BY display_order ASC'
  ).bind(eventId).all();
  return json(results);
}

export async function onRequestPost(context) {
  const db = context.env.DB;
  const eventId = context.params.eventId;
  const body = await context.request.json();
  const logo_url = cleanUrl(body.logo_url);
  const link_url = cleanUrl(body.link_url);
  const display_order = Number.isFinite(Number(body.display_order)) ? Math.max(0, Math.min(999, parseInt(body.display_order, 10) || 0)) : 0;

  if (!logo_url) return err('Add the sponsor logo as a web address that starts with https://');
  if (link_url === undefined) return err('The sponsor link must be a web address that starts with https://');

  const name = cleanSponsorName(body.name);
  if (name && typeof name === 'object') return err(name.error);

  const event = await db.prepare('SELECT id, holes FROM events WHERE id = ?').bind(eventId).first();
  if (!event) return err('Event not found', 404);

  const locked = await requireFeature(context, await eventPlan(db, eventId), 'sponsors');
  if (locked) return locked;

  const hole = cleanHoleNumber(body.hole_number, event.holes);
  if (hole.error) return err(hole.error);

  const id = newId('sp_');
  if (hole.value == null && !name) {
    // Event-wide sponsor with no name: same insert as before hole sponsors
    // existed, so it works even before migration 0022 is applied.
    await db.prepare(
      'INSERT INTO sponsors (id, event_id, logo_url, display_order, link_url, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).bind(id, eventId, logo_url, display_order || 0, link_url || null, now()).run();
    return json({ id, logo_url, display_order: display_order || 0, link_url, name: null, hole_number: null }, 201);
  }

  try {
    if (hole.value != null) {
      const taken = await db.prepare(
        'SELECT id FROM sponsors WHERE event_id = ? AND hole_number = ?'
      ).bind(eventId, hole.value).first();
      if (taken) return err(`Hole ${hole.value} already has a sponsor. Remove it first to add another.`, 409);
    }
    await db.prepare(
      'INSERT INTO sponsors (id, event_id, logo_url, display_order, link_url, created_at, name, hole_number) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(id, eventId, logo_url, display_order || 0, link_url || null, now(), name || null, hole.value).run();
  } catch (e) {
    if (/no such column|has no column/i.test(String(e?.message || e))) {
      return err('Hole sponsors are not switched on yet. Please try again later.', 503);
    }
    throw e;
  }

  return json({ id, logo_url, display_order: display_order || 0, link_url, name: name || null, hole_number: hole.value }, 201);
}
