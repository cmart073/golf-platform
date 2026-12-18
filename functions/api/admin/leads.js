// GET /api/admin/leads — booking requests, newest first.
// GET /api/admin/leads?stale=1 — FL-31: requests older than 24 months that
//   never became bookings (count + up to 200, newest first). List only.
//   Real deletes need Chris's yes (DESTRUCTIVE); there is no DELETE route.
// PATCH /api/admin/leads  { id, status } — mark contacted / booked / closed.
import { json, err } from '../../_shared.js';

const STATUSES = ['new', 'contacted', 'booked', 'closed'];

export async function onRequestGet({ request, env }) {
  if (new URL(request.url).searchParams.get('stale') === '1') {
    const cutoff = new Date();
    cutoff.setUTCMonth(cutoff.getUTCMonth() - 24);
    const since = cutoff.toISOString();
    const where = "WHERE (status IS NULL OR status != 'booked') AND created_at < ?";
    const count = await env.DB.prepare(`SELECT COUNT(*) AS n FROM leads ${where}`).bind(since).first();
    const { results } = await env.DB.prepare(
      `SELECT id, name, organization, package, status, created_at FROM leads ${where} ORDER BY created_at DESC LIMIT 200`
    ).bind(since).all();
    return json({ count: count?.n || 0, cutoff: since, leads: results });
  }
  const { results } = await env.DB.prepare('SELECT * FROM leads ORDER BY created_at DESC LIMIT 200').all();
  return json(results);
}

export async function onRequestPatch({ request, env }) {
  const { id, status } = await request.json();
  if (!id || !STATUSES.includes(status)) return err('id and a valid status are required');
  await env.DB.prepare('UPDATE leads SET status = ? WHERE id = ?').bind(status, id).run();
  return json({ ok: true });
}
