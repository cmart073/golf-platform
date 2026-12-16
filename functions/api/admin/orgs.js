import { cleanSlug, cleanUrl } from '../../_shared.js';

function newId(prefix = '') { return prefix + crypto.randomUUID().replace(/-/g, '').slice(0, 20); }
function json(data, status = 200) { return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } }); }
function err(message, status = 400) { return json({ error: message }, status); }
function now() { return new Date().toISOString(); }

export async function onRequestGet(context) {
  const db = context.env.DB;
  const { results } = await db.prepare('SELECT * FROM organizations ORDER BY created_at DESC').all();
  const access = context.data?.access;
  // Organizers see only their own organizations.
  if (access && !access.owner) return json(results.filter((o) => access.orgIds.includes(o.id)));
  return json(results);
}

export async function onRequestPost(context) {
  const db = context.env.DB;
  const body = await context.request.json();
  const name = String(body.name || '').trim().slice(0, 120);
  const slug = cleanSlug(body.slug || body.name);
  const logo_url = cleanUrl(body.logo_url);
  const brand_color = body.brand_color;
  if (!name || !slug) return err('name and slug required');
  if (logo_url === undefined) return err('The logo must be a web address that starts with https://');
  if (brand_color && (typeof brand_color !== 'string' || /[;()<>]/.test(brand_color) || brand_color.length > 32)) return err('brand_color is invalid');

  const id = newId('org_');
  try {
    await db.prepare(
      'INSERT INTO organizations (id, slug, name, logo_url, brand_color, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).bind(id, slug, name, logo_url || null, brand_color || null, now()).run();
  } catch (e) {
    if (String(e?.message || '').includes('UNIQUE')) return err('Another organization already uses that web address');
    throw e;
  }

  return json({ id, slug, name }, 201);
}
