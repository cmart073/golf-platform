import { err, replyWith } from '../../../../../../_shared.js';
import { freeExpiredReply } from '../../../../../../_free_retention.js';
import { cachedGet } from '../../../../../../_edge_cache.js';
const { json } = replyWith({ 'Cache-Control': 'public, max-age=30' });

// FL-37: the TV asks for sponsors every few minutes; serve them from the
// edge cache for 30 s (path-only key), like the leaderboard.
export async function onRequestGet(context) {
  return cachedGet(context, () => buildSponsors(context), { ttl: 30 });
}

async function buildSponsors(context) {
  const db = context.env.DB;
  const { orgSlug, eventSlug } = context.params;

  const org = await db.prepare('SELECT id FROM organizations WHERE slug = ?').bind(orgSlug).first();
  if (!org) return err('Organization not found', 404);

  const event = await db.prepare(
    'SELECT id FROM events WHERE org_id = ? AND slug = ?'
  ).bind(org.id, eventSlug).first();
  if (!event) return err('Event not found', 404);
  const freeGone = await freeExpiredReply(db, event);
  if (freeGone) return freeGone;

  // SELECT * so this keeps working before migration 0022 adds name and
  // hole_number; only the public fields are returned.
  const { results } = await db.prepare(
    'SELECT * FROM sponsors WHERE event_id = ? ORDER BY display_order ASC'
  ).bind(event.id).all();

  const sponsors = (results || []).map((s) => ({
    id: s.id,
    logo_url: s.logo_url,
    display_order: s.display_order,
    link_url: s.link_url || null,
    name: s.name || null,
    hole_number: Number.isInteger(s.hole_number) ? s.hole_number : null,
  }));
  return json(sponsors);
}
