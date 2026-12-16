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
  const id = newId('om_');
  await db.prepare("INSERT INTO org_members (id, org_id, email, role) VALUES (?, ?, ?, 'organizer')").bind(id, org.id, email).run();
  return json({ id, org_id: org.id, email, org_name: org.name }, 201);
}
