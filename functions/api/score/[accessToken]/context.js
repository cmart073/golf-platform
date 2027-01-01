import { isEventTokenExpired, tokenStateSnapshot } from '../../../_tokens.js';
import { eventPlan } from '../../../_plan_limits.js';
import { holeSponsorMap } from '../../../_sponsors.js';
import { json, err } from '../../../_shared.js';
import { publicAnnouncement } from '../../../_announcement.js';
import { dayOf } from '../../../_dayof.js';
import { readSkinsCarryover } from '../../../_game_scoring.js';
import { roundResults } from '../../../_round_results.js';
import { freeExpiredReply } from '../../../_free_retention.js';
import { typedMap } from '../../../_typed.js';

export async function onRequestGet(context) {
  const db = context.env.DB;
  const accessToken = context.params.accessToken;

  // SELECT * keeps this working on DBs without teams.tee_time (0013).
  const team = await db.prepare(
    'SELECT * FROM teams WHERE access_token = ?'
  ).bind(accessToken).first();

  if (!team) return err('Invalid access token', 404);

  const event = await db.prepare(
    'SELECT * FROM events WHERE id = ?'
  ).bind(team.event_id).first();

  if (!event) return err('Event not found', 404);
  const freeGone = await freeExpiredReply(db, event);
  if (freeGone) return freeGone;

  // Fetch org slug for leaderboard URL construction on client
  const org = await db.prepare(
    'SELECT slug FROM organizations WHERE id = ?'
  ).bind(event.org_id).first();

  const { results: eventHoles } = await db.prepare(
    'SELECT hole_number, par, tee, hcp_index FROM event_holes WHERE event_id = ? ORDER BY hole_number'
  ).bind(event.id).all();

  const { results: scores } = await db.prepare(
    'SELECT hole_number, strokes, updated_at FROM hole_scores WHERE team_id = ? ORDER BY hole_number'
  ).bind(team.id).all();

  const scoresMap = {};
  scores.forEach(s => {
    scoresMap[s.hole_number] = { strokes: s.strokes, updated_at: s.updated_at };
  });

  // Parse enabled games so the client knows whether to show Jeff Martin UI
  let enabledGames = ['stroke_play'];
  try {
    const parsed = JSON.parse(event.enabled_games_json || '["stroke_play"]');
    if (Array.isArray(parsed)) enabledGames = parsed;
  } catch { /* leave default */ }

  // Load Jeff Martin state if enabled (table might not exist on older DBs)
  const yourHoles = {};
  const mulligans = {};
  if (enabledGames.includes('jeff_martin')) {
    try {
      const { results: yh } = await db.prepare(
        'SELECT hole_number, player_index FROM hole_your_holes WHERE team_id = ?'
      ).bind(team.id).all();
      (yh || []).forEach(r => { yourHoles[r.hole_number] = r.player_index; });
    } catch { /* table missing */ }

    try {
      const { results: muls } = await db.prepare(
        'SELECT player_index, used_count, holes_used_json FROM team_mulligans WHERE team_id = ?'
      ).bind(team.id).all();
      (muls || []).forEach(r => {
        let holes = [];
        try { holes = JSON.parse(r.holes_used_json || '[]'); } catch { holes = []; }
        mulligans[r.player_index] = { used_count: r.used_count, holes_used: holes };
      });
    } catch { /* table missing */ }
  }

  // Best ball / shamble: each player's score per hole (migration 0016).
  const ballsCounted = Number(event.balls_counted) || null;
  const playerScores = {};
  if (ballsCounted) {
    try {
      const { results: ps } = await db.prepare(
        'SELECT hole_number, player_index, strokes FROM player_hole_scores WHERE team_id = ?'
      ).bind(team.id).all();
      (ps || []).forEach(r => {
        playerScores[r.hole_number] ||= {};
        playerScores[r.hole_number][r.player_index] = r.strokes;
      });
    } catch { /* table missing */ }
  }

  // Hole sponsors (FL-1): only on plans that include sponsors, so a
  // downgraded event shows none. SELECT * keeps this safe before migration
  // 0022; rows without hole_number are skipped.
  let holeSponsors = {};
  try {
    const plan = await eventPlan(db, event.id);
    if (plan?.features?.sponsors) {
      const { results: sp } = await db.prepare(
        'SELECT * FROM sponsors WHERE event_id = ? ORDER BY display_order ASC'
      ).bind(event.id).all();
      holeSponsors = holeSponsorMap(sp);
    }
  } catch { /* leave empty */ }

  // Determine shotgun flag — try the new column, fall back gracefully for
  // pre-migration DBs.
  const shotgunStart = event.shotgun_start === 1 || event.shotgun_start === true;

  // starting_hole: use team assignment if set, otherwise 1
  const startingHole = team.starting_hole || 1;
  const players = team.players_json ? JSON.parse(team.players_json) : [];

  // FL-107: the holes this team gets a stroke on, game by game.
  let strokes = [];
  if (Number(event.use_handicaps) === 1) {
    const { results: field } = await db.prepare('SELECT * FROM teams WHERE event_id = ?').bind(event.id).all();
    strokes = roundResults({ event, teams: field || [], scores: [], eventHoles }).strokes
      .map((s) => ({ games: s.games, by: s.by[team.id] || {} })).filter((s) => Object.keys(s.by).length);
  }

  // FL-22 day-of card: course name and this team's own start only.
  let courseName = null;
  if (event.course_id) {
    try {
      const c = await db.prepare('SELECT name FROM courses WHERE id = ?').bind(event.course_id).first();
      courseName = c ? c.name : null;
    } catch { /* leave empty */ }
  }

  return json({
    team: {
      id: team.id,
      team_name: team.team_name,
      players,
      locked_at: team.locked_at,
      starting_hole: startingHole,
    },
    event: {
      id: event.id,
      name: event.name,
      holes: event.holes,
      status: event.status,
      locked_at: event.locked_at,
      date: event.date,
      event_type: event.event_type,
      enabled_games: enabledGames,
      format_preset: event.format_preset || null,
      balls_counted: ballsCounted,
      jm_show_mulligans: event.jm_show_mulligans == null ? true : event.jm_show_mulligans !== 0,
      scoring_mode: event.scoring_mode
        || (event.event_type === 'weekly_match' ? 'single' : 'distributed'),
      shotgun_start: shotgunStart,
      slug: event.slug,
      // FL-53: so a finished scorecard links to results only when the board is public.
      leaderboard_visible: !!event.leaderboard_visible,
      show_side_games: event.leaderboard_show_side_games !== 0,
      skins_carryover: readSkinsCarryover(event),
      announcement: publicAnnouncement(event),
      ...tokenStateSnapshot(event),
    },
    token_expired: isEventTokenExpired(event),
    org_slug: org ? org.slug : null,
    pars: eventHoles.reduce((acc, h) => { acc[h.hole_number] = h.par; return acc; }, {}),
    tees: eventHoles.reduce((acc, h) => { if (h.tee) acc[h.hole_number] = h.tee; return acc; }, {}),
    scores: scoresMap,
    your_holes: yourHoles,
    mulligans,
    player_scores: playerScores,
    typed: await typedMap(db, event.id, [team.id]), // FL-84
    hole_sponsors: holeSponsors,
    strokes,
    day_of: dayOf(event, {
      team: { tee_time: team.tee_time, starting_hole: startingHole },
      course: courseName,
      people: players,
    }),
  });
}

