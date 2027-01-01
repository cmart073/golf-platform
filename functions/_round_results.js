// The one way to work out a round (FL-107, FL-108). The scorecard, the public
// leaderboard (and with it the TV, the embed and the results page), the
// season table, the organizer's page, the tally and the export all go through
// roundResults(), so they can't disagree. Before this each of them fed the
// engine its own mix of inputs, and some left out presses, Wolf picks, the
// shotgun order or the strokes.
//
// roundResults() is pure and runs in the browser too. loadRound() reads one
// event's rows from D1.
import { computeGameResults, blankHoles, getHoleOrder, handicapsOn, safeJsonArray, safeJsonObj } from './_game_scoring.js';
import { giveStrokes, strokePlan, strokeRank } from './_strokes.js';

// Shotgun: every team plays every hole, in a different order. Skins are
// settled across the field from the lowest hole a team starts on. null =
// holes in number order.
export function shotgunOrder(event, teams) {
  if (event.hole_order) return event.hole_order; // a scorecard: the server worked it out from the whole field
  if (Number(event.shotgun_start) !== 1) return null;
  const holes = Number(event.holes) || 18;
  const starts = teams.map((t) => Number(t.starting_hole)).filter((h) => h >= 1 && h <= holes);
  return starts.length ? getHoleOrder(Math.min(...starts), holes) : null;
}

// eventHoles: [{ hole_number, par, hcp_index }]. Returns
//   results     what computeGameResults gives
//   parByHole   { hole: par }
//   strokeOrder { hole: 1.. } the order strokes fall in, null with handicaps off
//   ownStrokes  { team: { hole: strokes } } everyone's full handicap
//   strokes     [{ games, by }] what a scorecard says about strokes
//   blanks      holes in a match of two that only one side has a score on
export function roundResults({ event, teams, scores, manualPoints = [], presses = [], wolfPicks = [], yourHoles = [], eventHoles = [] }) {
  const parByHole = {}, hcpByHole = {};
  for (const h of eventHoles) {
    parByHole[h.hole_number] = h.par;
    if (h.hcp_index != null) hcpByHole[h.hole_number] = h.hcp_index;
  }
  const holeCount = Number(event.holes) || 18;
  const games = safeJsonArray(event.enabled_games_json, ['stroke_play']);
  const on = handicapsOn(event, teams);
  const strokeOrder = on ? strokeRank(parByHole, hcpByHole, holeCount) : null;
  const results = computeGameResults({
    event, teams, scores, manualPoints, presses, wolfPicks, yourHoles, parByHole, hcpByHole,
    multipliers: safeJsonObj(event.bet_config_json, {}).multipliers || {},
    holeOrder: shotgunOrder(event, teams),
  });
  return {
    results, parByHole, strokeOrder,
    ownStrokes: on ? giveStrokes(teams, strokeOrder, holeCount) : {},
    strokes: on ? strokePlan({ games, teams, rank: strokeOrder, holeCount, on, low: event.low_handicap ?? null }) : [],
    blanks: games.includes('match_play') || games.includes('nassau') ? blankHoles(teams, scores, holeCount) : [],
  };
}

// What the main table is ranked by: the game the round is about. Match play
// only when nothing else can be (no stroke play, Stableford or Jeff Martin).
export function mainBoard(games) {
  if (games.includes('jeff_martin')) return 'jeff_martin';
  if (games.includes('stableford')) return 'stableford';
  if (games.includes('match_play') && !games.includes('stroke_play')) return 'match_play';
  return 'strokes';
}

async function rows(db, sql, id) {
  return (await db.prepare(sql).bind(id).all()).results || [];
}
// Tables that came with later migrations.
async function later(db, sql, id) {
  try { return await rows(db, sql, id); } catch { return []; }
}

// Everything roundResults needs for one event. `have` holds rows the caller
// already read (the board shortens names before the engine sees them). Only
// reads what the event's games use.
export async function loadRound(db, event, have = {}) {
  const games = safeJsonArray(event.enabled_games_json, ['stroke_play']);
  const plays = (...list) => list.some((g) => games.includes(g));
  const id = event.id;
  const mine = 'team_id IN (SELECT id FROM teams WHERE event_id = ?)';
  const [teams, scores, eventHoles, manualPoints, presses, wolfPicks, yourHoles] = await Promise.all([
    have.teams || rows(db, 'SELECT * FROM teams WHERE event_id = ? ORDER BY created_at, rowid', id),
    have.scores || rows(db, `SELECT team_id, hole_number, strokes FROM hole_scores WHERE ${mine}`, id),
    have.eventHoles || rows(db, 'SELECT * FROM event_holes WHERE event_id = ? ORDER BY hole_number', id),
    plays('bingo', 'bango', 'bongo') ? rows(db, 'SELECT team_id, hole_number, game_type, points FROM game_points WHERE event_id = ?', id) : [],
    plays('match_play', 'skins', 'nassau') ? later(db, "SELECT team_id, game_type, hole_number, value FROM event_bets WHERE event_id = ? AND bet_type = 'press' ORDER BY hole_number, created_at", id) : [],
    plays('wolf') ? later(db, 'SELECT hole_number, wolf_team_id, partner_team_id FROM wolf_picks WHERE event_id = ? ORDER BY hole_number', id) : [],
    plays('jeff_martin') ? later(db, `SELECT team_id, hole_number, player_index FROM hole_your_holes WHERE ${mine}`, id) : [],
  ]);
  return { event, teams, scores, eventHoles, manualPoints, presses, wolfPicks, yourHoles };
}
