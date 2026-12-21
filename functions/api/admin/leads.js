// GET /api/admin/leads — booking requests, newest first.
// GET /api/admin/leads?stale=1 — FL-31: requests older than 24 months that
//   never became bookings (count + up to 200, newest first). List only.
//   Real deletes need Chris's yes (DESTRUCTIVE); there is no DELETE route.
// PATCH /api/admin/leads  { id, status } — mark contacted / booked / closed.
// PATCH /api/admin/leads  { id, onboarding: { step: true|false } } — FL-42
//   onboarding checklist (fixed keys, booleans only, see _onboarding.js).
// Owner only (routeScope: anything under /leads is owner).
import { json, err } from '../../_shared.js';
import { parseOnboarding, applyOnboarding } from '../../_onboarding.js';

const missingColumn = (e) => /no such column|has no column/i.test(String(e?.message || e));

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
  // FL-34: name of the outing whose link sent the visitor, joined at read
  // time. Falls back to the plain list before migration 0029 has run.
  let results;
  try {
    ({ results } = await env.DB.prepare(
      `SELECT leads.*, o.name AS ref_org_name, h.plan_pending AS held_plan, h.plan_hold_until AS held_until FROM leads
         LEFT JOIN organizations o ON leads.ref_org IS NOT NULL AND o.slug = leads.ref_org
         LEFT JOIN organizations h ON h.id = leads.org_id
        ORDER BY leads.created_at DESC LIMIT 200`
    ).all());
  } catch (e) {
    if (!missingColumn(e)) throw e;
    try {
      ({ results } = await env.DB.prepare(
        `SELECT leads.*, o.name AS ref_org_name FROM leads
           LEFT JOIN organizations o ON leads.ref_org IS NOT NULL AND o.slug = leads.ref_org
          ORDER BY leads.created_at DESC LIMIT 200`
      ).all());
    } catch (e2) {
      if (!missingColumn(e2)) throw e2;
    ({ results } = await env.DB.prepare('SELECT * FROM leads ORDER BY created_at DESC LIMIT 200').all());
    }
  }
  // FL-42: onboarding checklist. Rows from before migration 0034 have no
  // onboarding_json key at all; the admin then hides the checklist.
  return json((results || []).map((row) => {
    // FL-70: the start link's hash never leaves the server.
    const { start_token_hash, ...l } = row;
    if (!('onboarding_json' in l)) return l;
    const { onboarding_json, ...rest } = l;
    return { ...rest, onboarding: parseOnboarding(onboarding_json) };
  }));
}

export async function onRequestPatch({ request, env }) {
  let body;
  try { body = await request.json(); } catch { return err('Invalid JSON'); }
  const { id, status, onboarding } = body || {};
  if (onboarding !== undefined) {
    if (!id) return err('id is required');
    let row;
    try {
      row = await env.DB.prepare('SELECT onboarding_json FROM leads WHERE id = ?').bind(id).first();
    } catch (e) {
      if (missingColumn(e)) return err('The onboarding checklist is not switched on yet (migration 0034).', 409);
      throw e;
    }
    if (!row) return err('Booking request not found', 404);
    const { error, next } = applyOnboarding(row.onboarding_json, onboarding);
    if (error) return err(error);
    await env.DB.prepare('UPDATE leads SET onboarding_json = ? WHERE id = ?').bind(JSON.stringify(next), id).run();
    return json({ ok: true, onboarding: next });
  }
  if (!id || !STATUSES.includes(status)) return err('id and a valid status are required');
  await env.DB.prepare('UPDATE leads SET status = ? WHERE id = ?').bind(status, id).run();
  // FL-70: closing a request whose group started on the spot ends its hold
  // now, so the group locks (read-only). Nothing is deleted.
  if (status === 'closed') {
    try {
      await env.DB.prepare(
        'UPDATE organizations SET plan_hold_until = ? WHERE id = (SELECT org_id FROM leads WHERE id = ?) AND plan_pending IS NOT NULL'
      ).bind(new Date().toISOString(), id).run();
    } catch (e) { if (!missingColumn(e)) throw e; }
  }
  return json({ ok: true });
}
