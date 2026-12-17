function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=30' },
  });
}
function err(message, status = 400) {
  return new Response(JSON.stringify({ error: message }), { status, headers: { 'Content-Type': 'application/json' } });
}

export async function onRequestGet(context) {
  const db = context.env.DB;
  const { orgSlug, eventSlug } = context.params;

  const org = await db.prepare('SELECT id FROM organizations WHERE slug = ?').bind(orgSlug).first();
  if (!org) return err('Organization not found', 404);

  const event = await db.prepare(
    'SELECT id FROM events WHERE org_id = ? AND slug = ?'
  ).bind(org.id, eventSlug).first();
  if (!event) return err('Event not found', 404);

  // SELECT * so this keeps working before migration 0022 adds name and
  // hole_number; only the public fields are returned.
  const { results } = await db.prepare(
    'SELECT * FROM sponsors WHERE event_id = ? ORDER BY display_order ASC'
  ).bind(event.id).all();

  const sponsors = (results || []).map((s) => ({
    id: s.id,
    logo_url: s.logo_url,
    display_order: s.display_order,
    link_url: s.link_url || null,
    name: s.name || null,
    hole_number: Number.isInteger(s.hole_number) ? s.hole_number : null,
  }));
  return json(sponsors);
}
