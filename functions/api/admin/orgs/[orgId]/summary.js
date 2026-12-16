// GET /api/admin/orgs/:orgId/summary
// Everything the organization dashboard needs in one call: the org, its plan
// and what the plan covers, how much of it is in use, and the events.
import { planInfo, orgUsage, isOwner } from '../../../../_plan_limits.js';
import { GROUP_PLANS } from '../../../../_season.js';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

export async function onRequestGet(context) {
  const db = context.env.DB;
  const orgId = context.params.orgId;
  const org = await db.prepare(
    'SELECT id, slug, name, logo_url, brand_color, season_tracking, group_plan, created_at FROM organizations WHERE id = ?'
  ).bind(orgId).first();
  if (!org) return json({ error: 'Organization not found' }, 404);

  const plan = planInfo(org.group_plan);
  const usage = await orgUsage(db, orgId);
  const { results: events } = await db.prepare(
    'SELECT id, slug, name, date, holes, status, event_type, scoring_mode, created_at FROM events WHERE org_id = ? ORDER BY COALESCE(date, created_at) DESC'
  ).bind(orgId).all();
  const owner = isOwner(context);

  return json({
    org: { ...org, season_tracking: Number(org.season_tracking) === 1 },
    plan,
    owner,
    can_change_plan: owner,
    plans: owner ? Object.values(GROUP_PLANS) : undefined,
    usage,
    over_limit: plan.players != null && usage.largest_event_players > plan.players,
    events: (events || []).map((e) => ({ ...e, players: usage.players_by_event[e.id] || 0 })),
  });
}
