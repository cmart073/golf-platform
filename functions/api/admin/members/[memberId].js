// DELETE /api/admin/members/:memberId → removes one organizer login (owner only).
function json(data, status = 200) { return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } }); }

export async function onRequestDelete(context) {
  const id = String(context.params.memberId || '');
  const r = await context.env.DB.prepare('DELETE FROM org_members WHERE id = ?').bind(id).run();
  if (!r.meta?.changes) return json({ error: 'Not found' }, 404);
  return json({ success: true });
}
