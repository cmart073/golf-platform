// GET /manage/api/me → who is signed in and which organizations are theirs.
import { json } from '../../_shared.js';

export async function onRequestGet(context) {
  const { email, orgIds } = context.data.access;
  return json({ email: email || null, org_ids: orgIds });
}
