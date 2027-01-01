// GET /manage/api/orgs/:orgId/summary
// Everything the organization dashboard needs in one call: the org, its plan
// and what the plan covers, how much of it is in use, and the events.
import { planInfo, orgUsage, isOwner, loadPlanTerms } from '../../../../_plan_limits.js';
import { seasonState } from '../../../../_pricing.js';
import { GROUP_PLANS } from '../../../../_season.js';
import { FREE_PLAN, keepSupported, keptUntilMs } from '../../../../_free_retention.js';
import { replyWith } from '../../../../_shared.js';

const { json } = replyWith({ 'Cache-Control': 'no-store' });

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
  // FL-56: Course Season end date, founding flag and where the season stands.
  const terms = await loadPlanTerms(db, orgId);
  const top = await db.prepare('SELECT COUNT(*) AS n FROM events WHERE org_id = ? AND parent_event_id IS NULL').bind(orgId).first();

  // FL-115: rounds from before the group moved to Free, and until when they stay.
  const moved = org.group_plan === FREE_PLAN && await keepSupported(db)
    ? await db.prepare('SELECT o.free_since, COUNT(e.id) AS n FROM organizations o LEFT JOIN events e ON e.org_id = o.id AND e.parent_event_id IS NULL AND datetime(e.created_at) <= datetime(o.free_since) WHERE o.id = ?').bind(orgId).first() : null;
  const keptMs = Number(moved?.n) ? keptUntilMs(moved.free_since) : null;

  return json({
    free_kept: keptMs > Date.now() ? { rounds: Number(moved.n), until: new Date(keptMs).toISOString() } : null,
    org: { ...org, season_tracking: Number(org.season_tracking) === 1 },
    plan,
    plans: owner ? Object.values(GROUP_PLANS) : undefined,
    usage,
    plan_ends_on: terms.plan_ends_on,
    plan_founding: terms.plan_founding,
    season_state: plan.season_end ? seasonState(terms.plan_ends_on) : null,
    // Top-level events (round 2+ of a multi-day event is part of round 1).
    top_events: Number(top?.n || 0),
    over_limit: plan.players != null && usage.largest_event_players > plan.players,
    events: (events || []).map((e) => ({ ...e, players: usage.players_by_event[e.id] || 0 })),
  });
}
