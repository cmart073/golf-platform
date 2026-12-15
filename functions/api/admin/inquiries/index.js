// GET /api/admin/inquiries — list demo / booking requests (newest first).
// PATCH /api/admin/inquiries?id=... { status } — mark contacted / booked / closed.
// Protected by functions/api/admin/_middleware.js.

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}

export async function onRequestGet(context) {
  try {
    const { results } = await context.env.DB.prepare(
      `SELECT id, name, email, phone, organization, event_date, expected_players, message, status, created_at
       FROM inquiries ORDER BY created_at DESC LIMIT 200`,
    ).all();
    return json(results || []);
  } catch (e) {
    if (/no such table/i.test(String(e?.message))) return json([]);
    console.error('inquiries list failed', e);
    return json({ error: 'Could not load demo requests' }, 500);
  }
}

export async function onRequestPatch(context) {
  const id = new URL(context.request.url).searchParams.get('id');
  const body = await context.request.json().catch(() => ({}));
  if (!id || !['new', 'contacted', 'booked', 'closed'].includes(body.status)) {
    return json({ error: 'id and a valid status are required' }, 400);
  }
  await context.env.DB.prepare('UPDATE inquiries SET status = ? WHERE id = ?').bind(body.status, id).run();
  return json({ success: true });
}
