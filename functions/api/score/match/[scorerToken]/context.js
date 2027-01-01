import { isEventTokenExpired, tokenStateSnapshot } from '../../../../_tokens.js';
import { settleAllowed, TALLY_TITLE, TALLY_DISCLAIMER } from '../../../../_settle_policy.js';
import { loadGameResults } from '../../../../_event_results.js';
import { buildTally } from '../../../../_settle.js';
import { json, err } from '../../../../_shared.js';
import { planInfo, sidesDenyBody } from '../../../../_plan_limits.js';
import { dayOf } from '../../../../_dayof.js';
import { freeStatus, expiredReply, goneOrNotFound } from '../../../../_free_retention.js';
import { orgHold } from '../../../../_plan_hold.js';
import { loadScorer, groupTeamIds } from '../../../../_scorer.js';
import { tripState } from '../../../../_trip.js';
import { loadRound, roundResults, shotgunOrder } from '../../../../_round_results.js';
import { typedMap } from '../../../../_typed.js';

function safeJsonArray(raw, fallback = []) {
  try { const p = JSON.parse(raw); return Array.isArray(p) ? p : fallback; }
  catch { return fallback; }
}

export async function onRequestGet(context) {
  const db = context.env.DB;
  const scorerToken = context.params.scorerToken;

  // Look up event by scorer_token. SELECT * so we pick up V2 columns
  // (token_expires_at, token_policy) when migration 0009 is in place.
  const scorer = await loadScorer(db, scorerToken, (col) => `SELECT e.*, o.slug AS org_slug, o.group_plan AS org_group_plan, o.season_tracking AS org_season_tracking
       FROM events e LEFT JOIN organizations o ON o.id = e.org_id
      WHERE e.${col} = ?`);
  const event = scorer?.event || null;

  if (!event) return goneOrNotFound(db, { scorerToken: context.params.scorerToken }, 'Invalid scorer token');
  // FL-19: an expired Free round is gone; a live one carries its end time.
  let free = { free: false };
  try { free = await freeStatus(db, event); } catch { free = { free: false }; }
  if (free.free && free.expired) return expiredReply();

  // Get holes (pars)
  const { results: eventHoles } = await db.prepare(
    'SELECT hole_number, par, hcp_index FROM event_holes WHERE event_id = ? ORDER BY hole_number'
  ).bind(event.id).all();

  // Get all teams for this event
  const { results: allTeams } = await db.prepare(
    'SELECT * FROM teams WHERE event_id = ? ORDER BY team_name'
  ).bind(event.id).all();

  // FL-50: a group link sees only its own players. The main link gets the
  // group links, so the organizer can share them from the course.
  const group = scorer.group;
  let teams = allTeams;
  let groups = null;
  if (group) {
    const mine = await groupTeamIds(db, group.id);
    teams = allTeams.filter(t => mine.has(t.id));
  } else {
    try {
      const { results: gs } = await db.prepare(
        `SELECT g.label, g.scorer_token, COUNT(t.id) AS n FROM play_groups g
           LEFT JOIN teams t ON t.play_group_id = g.id
          WHERE g.event_id = ? GROUP BY g.id ORDER BY g.sort, g.label`
      ).bind(event.id).all();
      if (gs && gs.length) groups = gs.map(g => ({ label: g.label, count: Number(g.n) || 0, scorer_url: `/match/${g.scorer_token}` }));
    } catch { /* before migration 0036: no groups */ }
  }

  // Get all scores for all teams in this event
  const teamIds = teams.map(t => t.id);
  let allScores = [];
  if (teamIds.length > 0) {
    // D1 doesn't support IN with bindings well for dynamic lists, so batch query
    const placeholders = teamIds.map(() => '?').join(',');
    const { results } = await db.prepare(
      `SELECT team_id, hole_number, strokes FROM hole_scores WHERE team_id IN (${placeholders}) ORDER BY hole_number`
    ).bind(...teamIds).all();
    allScores = results;
  }

  // Build score maps per team: { team_id: { hole_number: strokes } }
  const scoreMaps = {};
  teams.forEach(t => { scoreMaps[t.id] = {}; });
  allScores.forEach(s => {
    if (scoreMaps[s.team_id]) {
      scoreMaps[s.team_id][s.hole_number] = s.strokes;
    }
  });

  // Get BBB game_points for this event
  const { results: gamePoints } = await db.prepare(
    `SELECT team_id, hole_number, game_type, points FROM game_points
     WHERE event_id = ? AND game_type IN ('bingo','bango','bongo')
     ORDER BY hole_number`
  ).bind(event.id).all();

  // Build bbb map: { hole_number: { bingo: team_id, bango: team_id, bongo: team_id } }
  const bbb = {};
  gamePoints.forEach(gp => {
    if (!bbb[gp.hole_number]) bbb[gp.hole_number] = {};
    if (gp.points > 0) {
      bbb[gp.hole_number][gp.game_type] = gp.team_id;
    }
  });

  const enabledGames = safeJsonArray(event.enabled_games_json, ['stroke_play']);

  // Wolf picks
  let wolfPicks = [];
  try {
    const { results } = await db.prepare(
      'SELECT hole_number, wolf_team_id, partner_team_id FROM wolf_picks WHERE event_id = ? ORDER BY hole_number'
    ).bind(event.id).all();
    wolfPicks = results || [];
  } catch { /* table may not exist yet */ }

  // Presses
  let presses = [];
  try {
    const { results } = await db.prepare(
      "SELECT id, team_id, game_type, hole_number, value, created_at FROM event_bets WHERE event_id = ? AND bet_type = 'press' ORDER BY created_at"
    ).bind(event.id).all();
    presses = results || [];
  } catch { /* table may not exist yet */ }

  // Bet config
  let betConfig = {};
  try {
    const ev = await db.prepare('SELECT bet_config_json FROM events WHERE id = ?').bind(event.id).first();
    betConfig = JSON.parse(ev?.bet_config_json || '{}');
  } catch {}

  // Jeff Martin state (your_holes + mulligans), keyed by team_id, so a
  // single scorer can manage every team. Tables may be absent on legacy DBs.
  const yourHolesByTeam = {};
  const mulligansByTeam = {};
  if (enabledGames.includes('jeff_martin') && teamIds.length > 0) {
    const placeholders = teamIds.map(() => '?').join(',');
    try {
      const { results: yh } = await db.prepare(
        `SELECT team_id, hole_number, player_index FROM hole_your_holes WHERE team_id IN (${placeholders})`,
      ).bind(...teamIds).all();
      (yh || []).forEach((r) => {
        yourHolesByTeam[r.team_id] = yourHolesByTeam[r.team_id] || {};
        yourHolesByTeam[r.team_id][r.hole_number] = r.player_index;
      });
    } catch { /* table missing */ }
    try {
      const { results: muls } = await db.prepare(
        `SELECT team_id, player_index, used_count, holes_used_json FROM team_mulligans WHERE team_id IN (${placeholders})`,
      ).bind(...teamIds).all();
      (muls || []).forEach((r) => {
        let holes = [];
        try { holes = JSON.parse(r.holes_used_json || '[]'); } catch { holes = []; }
        mulligansByTeam[r.team_id] = mulligansByTeam[r.team_id] || {};
        mulligansByTeam[r.team_id][r.player_index] = { used_count: r.used_count, holes_used: holes };
      });
    } catch { /* table missing */ }
  }

  // FL-22 day-of card: course name; the players are already in this payload.
  let courseName = null;
  if (event.course_id) {
    try {
      const c = await db.prepare('SELECT name FROM courses WHERE id = ?').bind(event.course_id).first();
      courseName = c ? c.name : null;
    } catch { /* leave empty */ }
  }

  // FL-21: points tally, only when the FL-29 switch allows it and the group
  // set a value for at least one game. Scorer link only; never public.
  const settleOn = settleAllowed(betConfig, event.org_group_plan);
  let tally = null;
  if (settleOn && !group && betConfig && betConfig.values && Object.values(betConfig.values).some((v) => Number(v) > 0)) {
    try {
      const loaded = await loadGameResults(db, event);
      const t = buildTally(loaded.results, betConfig, loaded.teams);
      if (t) tally = { ...t, title: TALLY_TITLE, disclaimer: TALLY_DISCLAIMER };
    } catch (e) {
      console.error('[tally]', String(e?.message || e));
    }
  }

  // FL-86: which day of the trip this is, and the next one. Working main link only.
  const plan = planInfo(event.org_group_plan);
  let trip = null;
  if (plan.trip && !group && !isEventTokenExpired(event)) {
    try { trip = await tripState(db, event, plan); } catch (e) { console.error('[trip]', String(e?.message || e)); }
  }

  // A group's card of a finished round: who has no place in stroke play goes by
  // the holes anybody in the field has a score on, not only these players.
  let roundEnd = null;
  if (group && event.status === 'completed') {
    const { missing, stopped } = roundResults(await loadRound(db, event, { teams: allTeams, eventHoles })).end;
    roundEnd = { stopped, missing: Object.fromEntries(teams.filter(t => missing[t.id]).map(t => [t.id, missing[t.id]])) };
  }

  const hold = await orgHold(db, event.org_id);
  return json({
    event: {
      id: event.id,
      name: event.name,
      date: event.date,
      holes: event.holes,
      status: event.status,
      locked_at: event.locked_at,
      enabled_games: enabledGames,
      format_preset: event.format_preset || null,
      event_type: event.event_type,
      scoring_mode: event.scoring_mode || null,
      team_size: event.team_size || null,
      // FL-107: what the card needs to score the round the way the board
      // does. A group's card sees its own players only, so it gets the
      // field's lowest handicap and the order the holes are played in.
      use_handicaps: Number(event.use_handicaps) === 1 ? 1 : 0,
      hole_order: shotgunOrder(event, allTeams),
      low_handicap: allTeams.length ? Math.min(...allTeams.map(t => Number(t.handicap_strokes) || 0)) : 0,
      ...(roundEnd ? { round_end: roundEnd } : {}),
      ...tokenStateSnapshot(event),
    },
    // Free groups run their own round from this link (see round.js). The
    // leaderboard and season pages are public already; the slugs let the
    // scorer link to them.
    self_serve: event.org_group_plan === 'group_free',
    // FL-19: Free rounds are cleared 72 hours after the last score.
    free_expires_at: free.free ? free.expires_at : null,
    // FL-36: an open upgrade request holds the delete; this is when it ends.
    free_held_until: free.free && free.held ? free.held_until : null,
    // FL-18: every group plan runs its own rounds from this link; paid
    // group plans can also rematch. Only the plan id goes out.
    group_round: !!plan.group,
    // FL-62: a held Free group (open upgrade request) plays its next round
    // here, so the hold and the upgrade cover it. Main link only.
    can_play_next: !!(free.free && free.held && event.status === 'completed' && !group),
    plan: { id: plan.id, rematch: !!plan.features.rematch },
    ...(trip ? { trip } : {}),
    // FL-70: a paid group playing before its invoice: when the hold ends,
    // and whether it has locked (read-only).
    plan_hold: hold ? { until: hold.until, locked: hold.locked } : null,
    links: event.org_slug ? {
      leaderboard_url: event.leaderboard_visible ? `/o/${event.org_slug}/e/${event.slug}` : null,
      season_url: Number(event.org_season_tracking) === 1 ? `/o/${event.org_slug}/season` : null,
    } : null,
    // FL-50: on a group link, which group and how many players; the round
    // controls stay with the main link. On the main link, the group links.
    ...(group ? { group: { label: group.label, count: teams.length } } : {}),
    ...(groups ? { groups } : {}),
    holes: eventHoles,
    teams: teams.map(t => ({
      id: t.id,
      team_name: t.team_name,
      players: t.players_json ? JSON.parse(t.players_json) : [],
      handicap_strokes: t.handicap_strokes || 0,
      play_group: t.play_group_id || null,
      // A press runs to the last hole this side plays (FL-108).
      ...(Number(event.shotgun_start) === 1 && t.starting_hole ? { starting_hole: t.starting_hole } : {}),
      scores: scoreMaps[t.id],
      your_holes: yourHolesByTeam[t.id] || {},
      mulligans: mulligansByTeam[t.id] || {},
    })),
    typed: await typedMap(db, event.id, teamIds), // FL-84
    bbb,
    wolf_picks: wolfPicks,
    presses,
    bet_config: betConfig,
    settle_allowed: settleOn,
    sides_ok: !sidesDenyBody(plan, enabledGames), // FAIR-79: this plan has sides for these games
    switch_ok: !sidesDenyBody(plan, enabledGames, true), // and partners who switch
    tally,
    jm_show_mulligans: event.jm_show_mulligans == null ? true : event.jm_show_mulligans !== 0,
    day_of: dayOf(event, { course: courseName, people: teams.map((t) => t.team_name) }),
  });
}
