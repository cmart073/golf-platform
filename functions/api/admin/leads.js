// GET /api/admin/leads — booking requests, newest first.
// PATCH /api/admin/leads  { id, status } — mark contacted / booked / closed.
import { json, err } from '../../_shared.js';

const STATUSES = ['new', 'contacted', 'booked', 'closed'];

export async function onRequestGet({ env }) {
  const { results } = await env.DB.prepare('SELECT * FROM leads ORDER BY created_at DESC LIMIT 200').all();
  return json(results);
}

export async function onRequestPatch({ request, env }) {
  const { id, status } = await request.json();
  if (!id || !STATUSES.includes(status)) return err('id and a valid status are required');
  await env.DB.prepare('UPDATE leads SET status = ? WHERE id = ?').bind(status, id).run();
  return json({ ok: true });
}
