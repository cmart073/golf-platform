// DELETE /api/admin/members/:memberId → removes one organizer login (owner only).
import { json } from '../../../_shared.js';

export async function onRequestDelete(context) {
  const id = String(context.params.memberId || '');
  const r = await context.env.DB.prepare('DELETE FROM org_members WHERE id = ?').bind(id).run();
  if (!r.meta?.changes) return json({ error: 'Not found' }, 404);
  return json({ success: true });
}
