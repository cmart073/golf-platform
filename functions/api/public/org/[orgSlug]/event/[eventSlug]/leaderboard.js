import { readSkinsCarryover } from '../../../../../../_game_scoring.js';
import { gamePoints, loadRound, mainBoard, roundResults } from '../../../../../../_round_results.js';
import { cardOffTotals, rankStrokePlay } from '../../../../../../_leaderboard_rank.js';
import { combineDays, roundRoot, roundNumber } from '../../../../../../_multiday.js';
import { err, replyWith } from '../../../../../../_shared.js';
import { publicAnnouncement } from '../../../../../../_announcement.js';
import { buildHighlights } from '../../../../../../_highlights.js';
import { boardHoleStats } from '../../../../../../_hole_stats.js';
import { eventPlan } from '../../../../../../_plan_limits.js';
import { holeSponsorMap } from '../../../../../../_sponsors.js';
import { dayText, sideWords } from '../../../../../../_partners.js';
import { applyName, nameMode } from '../../../../../../_names.js';
import { freeStatus, expiredReply, goneOrNotFound, maybeSweep } from '../../../../../../_free_retention.js';
import { cachedGet } from '../../../../../../_edge_cache.js';
import { GROUP_PLAN_IDS } from '../../../../../../_season.js';

const { json } = replyWith({ 'Cache-Control': 'public, max-age=5' });

async function computeBoard(db, event, { withHighlights = true, names = 'full', scores = null } = {}) {
  const { results: eventHoles } = await db.prepare(
    'SELECT * FROM event_holes WHERE event_id = ? ORDER BY hole_number'
  ).bind(event.id).all();

  const parMap = {};
  let totalPar = 0;
  eventHoles.forEach(h => {
    parMap[h.hole_number] = h.par; totalPar += h.par;
  });

  if (!event.leaderboard_visible) return { hidden: true, totalPar };

  const { results: teams } = await db.prepare(
    'SELECT id, team_name, locked_at, created_at, handicap_strokes, flight, starting_hole, play_group_id, players_json FROM teams WHERE event_id = ? ORDER BY created_at'
  ).bind(event.id).all();

  if (teams.length === 0) return { hidden: false, empty: true, totalPar, teams: [] };
  // FL-30: shorten names before anything else reads them, so the rows, side
  // games, highlights and multi-day totals all carry the same public form.
  if (names === 'short') teams.forEach(t => { t.team_name = applyName('short', t.team_name); });

  const teamIds = teams.map(t => t.id);
  const placeholders = teamIds.map(() => '?').join(',');
  const { results: allScores } = scores ? { results: scores } : await db.prepare(
    `SELECT team_id, hole_number, strokes, updated_at FROM hole_scores WHERE team_id IN (${placeholders}) ORDER BY updated_at DESC`
  ).bind(...teamIds).all();

  // One way to work the round out, for every screen (functions/_round_results.js).
  const round = roundResults({ ...await loadRound(db, event, { teams, scores: allScores, eventHoles }), nameOf: (x) => applyName(names, x) });
  const game_results = round.results;

  // Net scoring: on when the organizer turned handicaps on and at least one
  // team has a handicap. Whole strokes on the holes played so far.
  const useNet = Number(event.use_handicaps) === 1 && teams.some(t => Number(t.handicap_strokes));

  // Stroke play needs a score on every hole. Once it's finished, a team with one
  // missing keeps its score and has no place (Rule 3.3c, FL-108).
  const main = mainBoard(game_results);
  const end = main === 'strokes' && event.status === 'completed' ? round.end : { missing: {} };

  const leaderboard = teams.map(team => {
    const teamScores = allScores.filter(s => s.team_id === team.id);
    const holesCompleted = teamScores.length;
    const strokesCompleted = teamScores.reduce((sum, s) => sum + s.strokes, 0);
    const parCompleted = teamScores.reduce((sum, s) => sum + (parMap[s.hole_number] || 0), 0);
    const toPar = strokesCompleted - parCompleted;
    const projectedTotal = strokesCompleted + (totalPar - parCompleted);
    const lastUpdated = teamScores.length > 0 ? teamScores[0].updated_at : null;
    // Matching-cards (card-off) totals: last 9, 6, 3 and final hole by hole
    // number, the usual committee tie-break for outings.
    const byHole = {};
    teamScores.forEach(s => { byHole[s.hole_number] = s.strokes; });
    const hcp = Number(team.handicap_strokes) || 0;
    let netToPar = null;
    let cardOff = cardOffTotals(byHole, event.holes);
    if (useNet) {
      const mine = round.ownStrokes[team.id] || {};
      const netByHole = {};
      Object.entries(byHole).forEach(([h, st]) => { netByHole[h] = st - (mine[h] || 0); });
      netToPar = Object.entries(netByHole).reduce((sum, [h, n]) => sum + n - (parMap[h] || 0), 0);
      cardOff = cardOffTotals(netByHole, event.holes);
    }

    return {
      id: team.id,
      team_name: team.team_name,
      flight: team.flight || null,
      handicap: useNet ? hcp : null,
      net_to_par: netToPar,
      to_par: toPar,
      projected_total: projectedTotal,
      strokes_completed: strokesCompleted,
      holes_completed: holesCompleted,
      submitted: !!team.locked_at,
      last_updated: lastUpdated,
      ...(end.missing[team.id] ? { missing: end.missing[team.id] } : {}),
      ...(end.stopped ? { stopped: true } : {}), // ended early: places by score to par
      _card_off: cardOff,
    };
  });

  // Ties on score and holes played are broken by matching cards when both
  // teams have finished; otherwise fall back to who posted first.
  rankStrokePlay(leaderboard, event.holes, useNet ? 'net_to_par' : 'to_par');

  // The public leaderboard only needs the standings. Hole by hole detail is
  // for the organizer and the group's own scorecard.
  for (const k of ['skins_detail', 'skins_unresolved_carry', 'net_skins_detail', 'net_skins_unresolved_carry']) delete game_results[k];
  if (game_results.wolf) game_results.wolf = { standings: game_results.wolf.standings };

  // Parse enabled games for the client (so it can decide ranking/column layout)
  let enabledGames = ['stroke_play'];
  try {
    const parsed = JSON.parse(event.enabled_games_json || '["stroke_play"]');
    if (Array.isArray(parsed)) enabledGames = parsed;
  } catch { /* keep default */ }

  // If Jeff Martin is on, enrich each team row with jm_points so the client
  // can rank and display without recomputing.
  if (enabledGames.includes('jeff_martin') && Array.isArray(game_results.jeff_martin)) {
    const jmByTeam = {};
    game_results.jeff_martin.forEach(r => { jmByTeam[r.team_id] = r; });
    leaderboard.forEach(row => {
      const jm = jmByTeam[row.id];
      row.jm_points = jm ? jm.points : 0;
      row.jm_per_hole = jm ? jm.per_hole : [];
      row.jm_your_hole_count = jm ? jm.your_hole_count : 0;
    });
    // Re-sort by JM points desc (tiebreak: more holes scored first, then earlier updated)
    leaderboard.sort((a, b) => {
      if ((a.holes_completed > 0) !== (b.holes_completed > 0)) return a.holes_completed > 0 ? -1 : 1;
      if (b.jm_points !== a.jm_points) return b.jm_points - a.jm_points;
      if (a.holes_completed !== b.holes_completed) return b.holes_completed - a.holes_completed;
      if (!a.last_updated) return 1;
      if (!b.last_updated) return -1;
      return a.last_updated < b.last_updated ? -1 : 1;
    });
  }

  // Stableford ranks the main table by points, like Jeff Martin.
  if (enabledGames.includes('stableford') && !enabledGames.includes('jeff_martin') && Array.isArray(game_results.stableford)) {
    const sfByTeam = {};
    game_results.stableford.forEach(r => { sfByTeam[r.team_id] = r.points; });
    leaderboard.forEach(row => { row.sf_points = sfByTeam[row.id] ?? 0; });
    leaderboard.sort((a, b) => {
      if ((a.holes_completed > 0) !== (b.holes_completed > 0)) return a.holes_completed > 0 ? -1 : 1;
      if (b.sf_points !== a.sf_points) return b.sf_points - a.sf_points;
      if (a.holes_completed !== b.holes_completed) return b.holes_completed - a.holes_completed;
      if (!a.last_updated) return 1;
      if (!b.last_updated) return -1;
      return a.last_updated < b.last_updated ? -1 : 1;
    });
  }

  // A round that is a match first ranks by holes won, so the winner of the
  // match is on top and not whoever took fewer strokes (FL-108). The order is
  // the match's; level sides share a place.
  if (main === 'match_play') {
    const won = Object.fromEntries((game_results.match_play || []).map(r => [r.team_id, r.points]));
    leaderboard.forEach(row => { row.mp_points = won[row.id] ?? 0; });
    leaderboard.sort((a, b) => ((b.holes_completed > 0) - (a.holes_completed > 0)) || b.mp_points - a.mp_points);
  }
  // A round of only side games ranks by the one it is about, the same way: most
  // first, level sides share a place. In a Nassau between two sides, main_up is
  // how many holes a side is up in the overall match.
  else if (main !== 'strokes' && main !== 'jeff_martin' && main !== 'stableford') {
    const of = Object.fromEntries(gamePoints(main, game_results).map(r => [r.team_id, r.value]));
    leaderboard.forEach(row => { row.main_points = of[row.id] ?? 0; });
    if (main === 'nassau' && leaderboard.length === 2) {
      const [a, b] = leaderboard;
      a.main_up = a.main_points - b.main_points; b.main_up = -a.main_up || 0;
    }
    leaderboard.sort((a, b) => ((b.holes_completed > 0) - (a.holes_completed > 0)) || b.main_points - a.main_points);
  }
  // A match between sides (FAIR-79): partners share a place, the words say how
  // their side stands, and when it's level partners still stand together.
  const between = game_results.partners?.matches.find((m) => m.key === (main === 'match_play' ? 'match' : main === 'nassau' ? 'overall' : ''));
  if (between) {
    const sideOf = (row) => game_results.partners.sides.findIndex((s) => s.ids.includes(row.id));
    leaderboard.forEach(row => { const side = sideOf(row); if (side >= 0) { row.side = side; row.side_text = sideWords(between, side); } });
    const won = main === 'match_play' ? 'mp_points' : 'main_points';
    // Somebody who never came has no place, so not between two who share one.
    leaderboard.sort((a, b) => b[won] - a[won] || (b.holes_completed > 0) - (a.holes_completed > 0) || (a.side ?? 2) - (b.side ?? 2));
  }
  // Partners who switch: each golfer by how many of the three matches they won.
  const day = main === 'match_play' ? game_results.partners?.day : null;
  if (day) leaderboard.forEach(row => { const d = day.find((x) => x.team_id === row.id); if (d) row.side_text = dayText(d); });
  const rankBy = main === 'strokes' ? (useNet ? 'net' : 'gross') : main;

  const highlights = withHighlights ? await loadHighlights(db, event, teams, allScores, parMap) : [];

  // How the course played (FL-33): averages from the scores already loaded.
  // Only for the round being shown; a failure leaves it null, never the board.
  let hole_stats = null;
  if (withHighlights) {
    try { hole_stats = boardHoleStats(allScores, parMap); } catch { hole_stats = null; }
  }

  return { hidden: false, empty: false, totalPar, teams: leaderboard, game_results, enabledGames, rankBy, useNet, highlights, hole_stats, missing: round.end.missing };
}

// Birdie and eagle ticker (FL-9): from the scores already loaded. Hole
// sponsors only on plans that include sponsors, the same gate as the scoring
// screen (FL-1). Any failure leaves the ticker empty, never the board.
async function loadHighlights(db, event, teams, allScores, parMap) {
  try {
    const teamsById = {};
    teams.forEach(t => { teamsById[t.id] = t.team_name; });
    const completed = event.status === 'completed';
    const draft = buildHighlights(allScores, parMap, teamsById, null, { completed });
    if (draft.length === 0) return [];
    let holeSponsors = null;
    try {
      const plan = await eventPlan(db, event.id);
      if (plan?.features?.sponsors) {
        const { results: sp } = await db.prepare(
          'SELECT * FROM sponsors WHERE event_id = ? AND hole_number IS NOT NULL ORDER BY display_order ASC'
        ).bind(event.id).all();
        holeSponsors = holeSponsorMap(sp);
      }
    } catch { /* no sponsors before migration 0022 */ }
    return holeSponsors ? buildHighlights(allScores, parMap, teamsById, holeSponsors, { completed }) : draft;
  } catch { return []; }
}

// The same table for the organizer's own page, worked out now. The public
// answer is kept for 5 seconds, so right after a finish or a fixed score it can
// still be the one from before, with another winner (FL-108).
// event: the whole row, with the group's plan as org_group_plan. scores: its
// hole scores, newest first, so the organizer's page reads them once.
export async function boardNow(db, event, scores = null) {
  const b = await computeBoard(db, event, { withHighlights: false, scores, names: nameMode(event.org_group_plan, event.name_display) });
  return b.hidden ? { hidden: true, teams: [] } : { rank_by: b.rankBy || null, teams: b.teams };
}

async function buildLeaderboard(context) {
  const db = context.env.DB;
  const { orgSlug, eventSlug } = context.params;

  const org = await db.prepare('SELECT id, name, slug, logo_url, brand_color, group_plan FROM organizations WHERE slug = ?').bind(orgSlug).first();
  if (!org) return goneOrNotFound(db, { orgSlug, eventSlug }, 'Organization not found');

  // SELECT * picks up V2 columns (branding_overrides_json, scoring_mode,
  // token_*) when migration 0009 is in place; legacy DBs simply return
  // undefined for those keys.
  const event = await db.prepare(
    'SELECT * FROM events WHERE org_id = ? AND slug = ?'
  ).bind(org.id, eventSlug).first();
  if (!event) return goneOrNotFound(db, { orgSlug, eventSlug }, 'Event not found');

  // FL-19: Free rounds are cleared 72 hours after the last score. An
  // expired one is hidden at once; a live one shows when it goes.
  let free = { free: false };
  if (org.group_plan === 'group_free') {
    try { free = await freeStatus(db, event); } catch { free = { free: false }; }
    if (free.free && free.expired) return expiredReply();
  }
  const freeExp = free.free ? free.expires_at : null;
  const freeHeld = free.free && free.held ? free.held_until : null; // FL-36

  // Resolve effective branding by overlaying event-level overrides on org
  // defaults. Both branches are safe with missing fields.
  let brandingOverrides = null;
  if (event.branding_overrides_json) {
    try {
      const parsed = JSON.parse(event.branding_overrides_json);
      if (parsed && typeof parsed === 'object') brandingOverrides = parsed;
    } catch { /* ignore malformed override JSON */ }
  }
  const branding = {
    logo_url:    brandingOverrides?.logo_url    ?? org.logo_url    ?? null,
    brand_color: brandingOverrides?.brand_color ?? org.brand_color ?? null,
    org_name:    org.name,
  };

  const names = nameMode(org.group_plan, event.name_display);
  const board = await computeBoard(db, event, { names });
  const totalPar = board.totalPar;
  if (board.hidden) {
    return json({
      event: { name: event.name, date: event.date, free_expires_at: freeExp, free_held_until: freeHeld, holes: event.holes, status: event.status, announcement: publicAnnouncement(event), leaderboard_visible: false },
      totals: { total_par: totalPar },
      teams: [],
      hidden: true,
    });
  }

  const multi = await multiDay(db, event, board, names);

  if (board.empty) {
    return json({
      event: { name: event.name, date: event.date, free_expires_at: freeExp, free_held_until: freeHeld, holes: event.holes, status: event.status, announcement: publicAnnouncement(event), leaderboard_visible: true },
      totals: { total_par: totalPar },
      org: { name: org.name, slug: org.slug, logo_url: org.logo_url, brand_color: org.brand_color, group: GROUP_PLAN_IDS.includes(org.group_plan) },
    branding,
      teams: [],
      hidden: false,
      ...multi,
    });
  }

  const { teams: leaderboard, game_results, enabledGames, rankBy, useNet, highlights, hole_stats } = board;
  return json({
    event: { name: event.name, date: event.date, free_expires_at: freeExp, free_held_until: freeHeld, holes: event.holes, status: event.status, announcement: publicAnnouncement(event), leaderboard_visible: true, event_type: event.event_type, enabled_games: enabledGames, format_preset: event.format_preset || null, rank_by: rankBy, use_handicaps: useNet, show_side_games: event.leaderboard_show_side_games !== 0, skins_carryover: readSkinsCarryover(event) },
    org: { name: org.name, slug: org.slug, logo_url: org.logo_url, brand_color: org.brand_color, group: GROUP_PLAN_IDS.includes(org.group_plan) },
    branding,
    totals: { total_par: totalPar },
    teams: leaderboard,
    game_results,
    highlights: highlights || [],
    hole_stats: hole_stats || null,
    hidden: false,
    ...multi,
  });
}

// Rounds of a multi-day event, and the total of all rounds by team name.
// Empty for a one-day event.
async function multiDay(db, event, board, names = 'full') {
  let group;
  try {
    const rootId = roundRoot(event);
    const { results } = await db.prepare(
      'SELECT * FROM events WHERE id = ? OR parent_event_id = ?'
    ).bind(rootId, rootId).all();
    group = results || [];
  } catch { return {}; }
  if (group.length < 2) return {};
  group.sort((a, b) => roundNumber(a) - roundNumber(b));
  const rounds = group.map((r) => ({
    round_number: roundNumber(r), slug: r.slug, name: r.name, date: r.date, status: r.status,
    current: r.id === event.id,
  }));
  const root = group[0];
  const scored = [];
  for (const r of group) {
    if (!r.leaderboard_visible) continue;
    const b = r.id === event.id ? board : await computeBoard(db, r, { withHighlights: false, names });
    if (!b.hidden && !b.empty) scored.push({ round_number: roundNumber(r), teams: b.teams, rankBy: b.rankBy, switching: !!b.game_results.partners?.turns, useNet: b.useNet, done: r.status === 'completed', missing: b.missing });
  }
  const rankBy = scored.find((x) => x.round_number === roundNumber(root))?.rankBy || board.rankBy || 'gross';
  return {
    rounds,
    combined: combineDays(scored, rankBy),
  };
}

// Every phone on the course and every TV polls this endpoint every few
// seconds. Serve it from Cloudflare's edge cache for 5 seconds so a busy
// outing costs one D1 read per 5s per colo instead of one per viewer.
// FL-37: the key is the path only (query strings can't bust it), and a
// 404 or 410 is cached for 5 s too, so a dead link can't hammer D1.
export async function onRequestGet(context) {
  return cachedGet(context, () => buildLeaderboard(context), {
    ttl: 5,
    // FL-19: clear expired Free rounds now and then (at most every 10 min,
    // after the answer, never in its way). Only on a miss.
    onMiss: () => maybeSweep(context),
  });
}
