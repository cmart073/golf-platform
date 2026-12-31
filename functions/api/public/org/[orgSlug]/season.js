// Public season standings for a group: /api/public/org/:orgSlug/season?season=<id|all>
// Only answers when the organizer has turned season tracking on.
import {
  loadCompletedRounds, seasonView, parseAliases, describeRule, planFor, countsIn, isLeague, entryPlayers,
} from '../../../../_season.js';
import { orgLeagueIds } from '../../../../_leagues.js';
import { seasonHoleStats } from '../../../../_hole_stats.js';
import { replyWith } from '../../../../_shared.js';
import { shortenSeasonView, shortName } from '../../../../_names.js';
import { freeStatus, wasRemoved, holdUntil } from '../../../../_free_retention.js';

const { json } = replyWith({ 'Cache-Control': 'public, max-age=30' });

export async function onRequestGet(context) {
  const db = context.env.DB;
  const org = await db.prepare(
    'SELECT id, slug, name, logo_url, brand_color, season_tracking, group_plan, player_aliases_json FROM organizations WHERE slug = ?'
  ).bind(context.params.orgSlug).first();
  if (!org && await wasRemoved(db, { orgSlug: context.params.orgSlug })) {
    return json({ error: 'This Free group was cleared 72 hours after its last score. Start a new one free on fairwayslive.com.', expired: true }, 410, { 'Cache-Control': 'no-store' });
  }
  if (!org || Number(org.season_tracking) !== 1) return json({ error: 'No season standings here yet' }, 404);

  const { results: seasons } = await db.prepare(
    'SELECT * FROM seasons WHERE org_id = ? AND is_public = 1 ORDER BY COALESCE(starts_on, created_at) DESC'
  ).bind(org.id).all();

  const plan = planFor(org.group_plan);
  const list = seasons || [];
  // Free groups see their current season; past seasons and all-time come with a paid plan.
  const wanted = new URL(context.request.url).searchParams.get('season');
  // FL-51: with no season asked for, open on the newest plain season, not a league.
  const first = list.find(s => !isLeague(s)) || list[0] || null;
  let season = wanted === 'all' ? null : (list.find(s => s.id === wanted) || first);
  if (!plan.extras && list.length) season = list[0];
  const leagueIds = await orgLeagueIds(db, org.id);

  let bundles = await loadCompletedRounds(db, org.id, parseAliases(org.player_aliases_json));
  // FL-19: a Free group's table shows only rounds still inside 72 hours.
  if (org.group_plan === 'group_free') {
    const keep = [];
    for (const b of bundles) {
      let st = { free: false };
      try { st = await freeStatus(db, b.event); } catch { st = { free: false }; }
      if (!(st.free && st.expired)) keep.push(b);
    }
    bundles = keep;
  }
  // Double-points rounds are a paid extra; on Free every round counts once.
  if (!plan.extras) for (const b of bundles) b.event.season_weight = 1;
  let view = seasonView(bundles, season || {}, { leagueIds });
  // FL-30: Free groups always show first name + last initial; a paid group
  // gets the short form on the whole page once any round in it is set short.
  const counted = new Set(view.rounds.map(r => r.event_id));
  const short = org.group_plan === 'group_free'
    || bundles.some(b => counted.has(b.event.id) && b.event.name_display === 'short');
  if (short) view = shortenSeasonView(view);

  // FL-36: a Free group with an open upgrade request is held; say until when.
  let freeHeldUntil = null;
  if (org.group_plan === 'group_free') {
    try { freeHeldUntil = await holdUntil(db, org.id); } catch { freeHeldUntil = null; }
  }

  const standings = plan.extras ? view.standings
    : view.standings.map(p => ({ ...p, rivals: [], partners: [], locked: true }));
  const playerCount = view.standings.length;

  // FL-101: an empty table shows who will be on it. Only names already on a
  // public leaderboard: a round that has started and isn't hidden.
  let waiting = [];
  if (!standings.length) {
    const on = await db.prepare(
      "SELECT id, name_display FROM events WHERE org_id = ? AND status != 'draft' AND leaderboard_visible = 1 ORDER BY created_at DESC LIMIT 1"
    ).bind(org.id).first();
    let gone = false;
    if (on && org.group_plan === 'group_free') { const st = await freeStatus(db, { id: on.id, org_id: org.id }).catch(() => null); gone = !!(st?.free && st.expired); }
    if (on && !gone) {
      const { results: teams } = await db.prepare('SELECT team_name, players_json FROM teams WHERE event_id = ? ORDER BY team_name').bind(on.id).all();
      const all = new Map((teams || []).flatMap((t) => entryPlayers(t, parseAliases(org.player_aliases_json))).map((p) => [p.key, p.name]));
      waiting = [...all.values()].slice(0, 40).map((x) => (org.group_plan === 'group_free' || on.name_display === 'short' ? shortName(x) : x));
    }
  }

  // Course stats (FL-33): paid groups only, from the rounds this season counts.
  let course_stats = null;
  if (plan.extras) {
    try {
      const counted = bundles.filter(b => countsIn(b.event, season || {}, leagueIds));
      course_stats = await courseStats(db, counted);
    } catch { course_stats = null; }
  }

  return json({
    org: { slug: org.slug, name: org.name, logo_url: org.logo_url, brand_color: org.brand_color, group_plan: org.group_plan },
    plan: { id: plan.id, name: plan.name, players: plan.players, extras: plan.extras },
    free_held_until: freeHeldUntil,
    player_count: playerCount,
    over_limit: plan.players != null && playerCount > plan.players,
    seasons: list.map((s, i) => ({
      id: s.id, name: s.name, starts_on: s.starts_on, ends_on: s.ends_on, locked: !plan.extras && i > 0,
      ...(isLeague(s) ? { league: true } : {}),
    })),
    season: season
      ? { id: season.id, name: season.name, starts_on: season.starts_on, ends_on: season.ends_on, rule: describeRule(season), best_rounds: season.best_rounds, ...(isLeague(season) ? { league: true } : {}) }
      : { id: 'all', name: 'All time', rule: describeRule({}) },
    standings,
    waiting,
    rounds: view.rounds,
    ...(plan.extras ? { course_stats: course_stats || [] } : { course_stats_locked: true }),
  });
}

// Names of the courses these rounds were played on, then the per-hole stats.
async function courseStats(db, bundles) {
  const ids = [...new Set(bundles.map(b => b.event.course_id).filter(Boolean))].slice(0, 50);
  if (ids.length === 0) return [];
  const { results } = await db.prepare(
    `SELECT id, name FROM courses WHERE id IN (${ids.map(() => '?').join(',')})`
  ).bind(...ids).all();
  const names = {};
  (results || []).forEach(c => { names[c.id] = c.name; });
  return seasonHoleStats(bundles, names);
}
