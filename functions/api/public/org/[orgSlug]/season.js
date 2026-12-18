// Public season standings for a group: /api/public/org/:orgSlug/season?season=<id|all>
// Only answers when the organizer has turned season tracking on.
import {
  loadCompletedRounds, seasonView, parseAliases, describeRule, planFor,
} from '../../../../_season.js';
import { replyWith } from '../../../../_shared.js';
import { shortenSeasonView } from '../../../../_names.js';

const { json } = replyWith({ 'Cache-Control': 'public, max-age=30' });

export async function onRequestGet(context) {
  const db = context.env.DB;
  const org = await db.prepare(
    'SELECT id, slug, name, logo_url, brand_color, season_tracking, group_plan, player_aliases_json FROM organizations WHERE slug = ?'
  ).bind(context.params.orgSlug).first();
  if (!org || Number(org.season_tracking) !== 1) return json({ error: 'No season standings here yet' }, 404);

  const { results: seasons } = await db.prepare(
    'SELECT * FROM seasons WHERE org_id = ? AND is_public = 1 ORDER BY COALESCE(starts_on, created_at) DESC'
  ).bind(org.id).all();

  const plan = planFor(org.group_plan);
  const list = seasons || [];
  // Free groups see their current season; past seasons and all-time come with a paid plan.
  const wanted = new URL(context.request.url).searchParams.get('season');
  let season = wanted === 'all' ? null : (list.find(s => s.id === wanted) || list[0] || null);
  if (!plan.extras && list.length) season = list[0];

  const bundles = await loadCompletedRounds(db, org.id, parseAliases(org.player_aliases_json));
  // Double-points rounds are a paid extra; on Free every round counts once.
  if (!plan.extras) for (const b of bundles) b.event.season_weight = 1;
  let view = seasonView(bundles, season || {});
  // FL-30: Free groups always show first name + last initial; a paid group
  // gets the short form on the whole page once any round in it is set short.
  const counted = new Set(view.rounds.map(r => r.event_id));
  const short = org.group_plan === 'group_free'
    || bundles.some(b => counted.has(b.event.id) && b.event.name_display === 'short');
  if (short) view = shortenSeasonView(view);

  const standings = plan.extras ? view.standings
    : view.standings.map(p => ({ ...p, rivals: [], partners: [], locked: true }));
  const playerCount = view.standings.length;

  return json({
    org: { slug: org.slug, name: org.name, logo_url: org.logo_url, brand_color: org.brand_color },
    plan: { id: plan.id, name: plan.name, players: plan.players, extras: plan.extras },
    player_count: playerCount,
    over_limit: plan.players != null && playerCount > plan.players,
    seasons: list.map((s, i) => ({ id: s.id, name: s.name, starts_on: s.starts_on, ends_on: s.ends_on, locked: !plan.extras && i > 0 })),
    season: season
      ? { id: season.id, name: season.name, starts_on: season.starts_on, ends_on: season.ends_on, rule: describeRule(season), best_rounds: season.best_rounds }
      : { id: 'all', name: 'All time', rule: describeRule({}) },
    standings,
    rounds: view.rounds,
  });
}
