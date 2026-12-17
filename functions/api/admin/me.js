// GET /api/admin/me → who is signed in and what they can manage.
import { json } from '../../_shared.js';

export async function onRequestGet(context) {
  const a = context.data.access || { owner: true, orgIds: [] };
  return json({ email: a.email || context.data.adminEmail || null, owner: !!a.owner, org_ids: a.owner ? null : a.orgIds });
}
