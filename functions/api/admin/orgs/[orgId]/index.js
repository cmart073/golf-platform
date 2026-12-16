// GET / PATCH for a single organization. Used by the V2 organizer
// wizard to populate the branding step and by OrgDetail to edit the
// org's name / slug / logo / brand color.

import { cleanSlug, cleanUrl } from '../../../../_shared.js';
import { orgPlan, requireFeature } from '../../../../_plan_limits.js';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}
function err(message, status = 400) { return json({ error: message }, status); }

export async function onRequestGet(context) {
  const db = context.env.DB;
  const orgId = context.params.orgId;
  const org = await db.prepare(
    'SELECT id, slug, name, logo_url, brand_color, created_at FROM organizations WHERE id = ?',
  ).bind(orgId).first();
  if (!org) return err('Organization not found', 404);
  return json(org);
}

export async function onRequestPatch(context) {
  const db = context.env.DB;
  const orgId = context.params.orgId;
  const body = await context.request.json().catch(() => ({}));

  const updates = {};
  if (typeof body.name === 'string') {
    if (!body.name.trim()) return err('name cannot be empty');
    updates.name = body.name.trim().slice(0, 120);
  }
  if (typeof body.slug === 'string') {
    const slug = cleanSlug(body.slug);
    if (!slug) return err('Use letters, numbers and dashes for the web address');
    updates.slug = slug;
  }
  if (body.logo_url !== undefined) {
    const logo = cleanUrl(body.logo_url);
    if (logo === undefined) return err('The logo must be a web address that starts with https://');
    updates.logo_url = logo;
  }
  if (body.brand_color !== undefined) {
    // Lightweight validation: allow empty/null, "#rrggbb", "#rgb",
    // or a small set of CSS color names. Reject anything that smells
    // like an injection attempt (no parens, no semicolons).
    const v = body.brand_color;
    if (v && (typeof v !== 'string' || /[;()<>]/.test(v) || v.length > 32)) {
      return err('brand_color is invalid');
    }
    updates.brand_color = v || null;
  }

  // Logo and colors come with the Crew plan and up. Clearing them is always fine.
  if ((updates.logo_url || updates.brand_color)) {
    const locked = await requireFeature(context, await orgPlan(db, orgId), 'branding');
    if (locked) return locked;
  }

  const cols = Object.keys(updates);
  if (cols.length === 0) return err('No editable fields supplied');

  const fragment = cols.map((c) => `${c} = ?`).join(', ');
  const values = cols.map((c) => updates[c]);

  try {
    await db.prepare(`UPDATE organizations SET ${fragment} WHERE id = ?`)
      .bind(...values, orgId).run();
  } catch (e) {
    const msg = String(e?.message || e);
    if (msg.includes('UNIQUE constraint failed: organizations.slug')) {
      return err('Slug already in use');
    }
    { console.error('[db]', msg); return err('Database error. Please try again.', 500); }
  }

  const updated = await db.prepare(
    'SELECT id, slug, name, logo_url, brand_color, created_at FROM organizations WHERE id = ?',
  ).bind(orgId).first();
  return json({ success: true, org: updated });
}
