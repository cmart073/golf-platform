// Organizer logins (owner only; the middleware enforces that).
// GET  /api/admin/members            → every organizer email and its organization
// POST /api/admin/members { org_id, email }
function newId(prefix = '') { return prefix + crypto.randomUUID().replace(/-/g, '').slice(0, 20); }
function json(data, status = 200) { return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } }); }
function err(message, status = 400) { return json({ error: message }, status); }

export function normEmail(s) {
  const e = String(s || '').trim().toLowerCase();
  return /^[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}$/.test(e) && e.length <= 200 ? e : null;
}

// Every organizer email takes a Cloudflare Access seat once it signs in.
// Access is free up to 50 seats for the whole Cloudflare account (other
// sites share them), and past that new logins are blocked. Stop adding
// new emails at ACCESS_SEAT_CAP (default 45) so a login never fails on
// outing day and nobody is pushed toward a paid plan by surprise.
export const SEAT_CAP_DEFAULT = 45;
export function seatCap(env) {
  const n = parseInt(env?.ACCESS_SEAT_CAP, 10);
  return n > 0 ? n : SEAT_CAP_DEFAULT;
}

export async function onRequestGet(context) {
  const { results } = await context.env.DB.prepare(
    `SELECT m.id, m.org_id, m.email, m.role, m.created_at, o.name AS org_name
     FROM org_members m JOIN organizations o ON o.id = m.org_id ORDER BY o.name, m.email`
  ).all();
  return json(results || []);
}

export async function onRequestPost(context) {
  const db = context.env.DB;
  const body = await context.request.json().catch(() => ({}));
  const email = normEmail(body.email);
  if (!email) return err('Enter a valid email address.');
  const org = await db.prepare('SELECT id, name FROM organizations WHERE id = ?').bind(String(body.org_id || '')).first();
  if (!org) return err('Pick an organization.');
  const exists = await db.prepare('SELECT id FROM org_members WHERE org_id = ? AND email = ?').bind(org.id, email).first();
  if (exists) return json({ id: exists.id, org_id: org.id, email, org_name: org.name, existed: true });
  const known = await db.prepare(
    'SELECT 1 AS k FROM org_members WHERE email = ? UNION SELECT 1 FROM admin_users WHERE lower(email) = ? LIMIT 1'
  ).bind(email, email).first();
  if (!known) {
    const row = await db.prepare(
      'SELECT COUNT(*) AS n FROM (SELECT email FROM org_members UNION SELECT lower(email) FROM admin_users)'
    ).first();
    const cap = seatCap(context.env);
    if ((row?.n || 0) >= cap) {
      return err(`Organizer logins are at the limit of ${cap}. Cloudflare Access is free up to 50 people, so remove an organizer you no longer need before adding a new one.`, 409);
    }
  }
  const id = newId('om_');
  await db.prepare("INSERT INTO org_members (id, org_id, email, role) VALUES (?, ?, ?, 'organizer')").bind(id, org.id, email).run();
  return json({ id, org_id: org.id, email, org_name: org.name }, 201);
}
