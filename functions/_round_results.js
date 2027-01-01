// The one way to work out a round (FL-107, FL-108). The scorecard, the public
// leaderboard (and with it the TV, the embed and the results page), the
// season table, the organizer's page, the tally and the export all go through
// roundResults(), so they can't disagree. Before this each of them fed the
// engine its own mix of inputs, and some left out presses, Wolf picks, the
// shotgun order or the strokes.
//
// roundResults() is pure and runs in the browser too. loadRound() reads one
// event's rows from D1.
import { computeGameResults, pressRange, blankHoles, pickedUp, roundEnd, pastHoles, playOrders, getHoleOrder, handicapsOn, safeJsonArray, safeJsonObj } from './_game_scoring.js';
import { giveStrokes, strokePlan, strokeRank } from './_strokes.js';
import { partnerResults, partnerRows } from './_partners.js';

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

// Who plays together: a play group, each team with its own card, or everybody on
// the one card, in a shotgun those who start on the same hole. More than four
// golfers on one card are several groups and nobody said who is in which, so
// each side goes by itself (crowd). Only those with a score count.
const golfers = (t, event) => (t.players || safeJsonArray(t.players_json, [])).length || Number(event.team_size) || 1;
function together(event, teams, scores, startOf) {
  const own = event.scoring_mode ? event.scoring_mode === 'distributed' : !!event.event_type && event.event_type !== 'weekly_match';
  const card = (t) => `${t.play_group_id ? `group ${t.play_group_id}` : own ? `card ${t.id}` : ''} ${startOf[t.id] || ''}`;
  const here = new Set(scores.map((s) => s.team_id)), size = {};
  for (const t of teams) if (here.has(t.id)) size[card(t)] = (size[card(t)] || 0) + golfers(t, event);
  const crowd = (t) => !t.play_group_id && !own && size[card(t)] > 4;
  return { card, crowd, groupOf: (t) => (crowd(t) ? `side ${t.id}` : card(t)) };
}

// On such a card a round that stopped early can't tell somebody who went home
// from a group that was behind. So the finish question names them: everyone two
// holes or more behind the furthest on that card. [{ team_name, hole, holes }]
function stoppedSooner(teams, end, { card, crowd }) {
  if (!end.stopped || !end.got) return [];
  const on = teams.filter((t) => end.got[t.id] && crowd(t)), far = {};
  for (const t of on) far[card(t)] = Math.max(far[card(t)] || 0, end.got[t.id][0]);
  return on.filter((t) => !end.missing[t.id] && end.got[t.id][0] < far[card(t)] - 1)
    .map((t) => ({ team_name: t.team_name, holes: end.got[t.id][0], hole: end.got[t.id][1] })).sort((x, y) => x.holes - y.holes);
}

// eventHoles: [{ hole_number, par, hcp_index }]. nameOf: how a public page writes
// the name of somebody taken off the round. Returns
//   results     what computeGameResults gives
//   parByHole   { hole: par }
//   strokeOrder { hole: 1.. } the order strokes fall in, null with handicaps off
//   ownStrokes  { team: { hole: strokes } } everyone's full handicap
//   strokes     [{ games, by }] what a scorecard says about strokes
//   results.partners  who plays with whom and how each match stands, only in a
//               round with sides (_partners.js)
//   blanks      holes of a match that only one side has a score on. past: that
//               side has played on, so the hole isn't still to come for it
//   pickedUp    the same for skins, nine points and Wolf, with the games
//   end         roundEnd(): { missing: { team: [holes] }, stopped }. Once the
//               round is finished a hole missing is no place in stroke play
//   noPlace     those holes as a list for the scorecard, when strokes matter
//   sooner      stoppedSooner(), for the finish question
export function roundResults({ event, teams, scores, manualPoints = [], presses = [], wolfPicks = [], yourHoles = [], eventHoles = [], nameOf }) {
  const parByHole = {}, hcpByHole = {};
  for (const h of eventHoles) {
    parByHole[h.hole_number] = h.par;
    if (h.hcp_index != null) hcpByHole[h.hole_number] = h.hcp_index;
  }
  const holeCount = Number(event.holes) || 18;
  const games = safeJsonArray(event.enabled_games_json, ['stroke_play']);
  const on = handicapsOn(event, teams);
  const strokeOrder = on ? strokeRank(parByHole, hcpByHole, holeCount) : null;
  const holeOrder = shotgunOrder(event, teams);
  const startOf = holeOrder ? Object.fromEntries(teams.filter((t) => Number(t.starting_hole) >= 1 && Number(t.starting_hole) <= holeCount).map((t) => [t.id, Number(t.starting_hole)])) : {};
  const orderOf = playOrders(startOf, holeCount, holeOrder);
  const who = together(event, teams, scores, startOf);
  const end = games.includes('jeff_martin') ? { missing: {}, stopped: false } : event.round_end || roundEnd(teams, scores, holeCount, { orderOf, groupOf: who.groupOf }); // the family game never asks; a group's own card has the server's answer, from the whole field
  const results = computeGameResults({
    event, teams, scores, manualPoints, presses, wolfPicks, yourHoles, parByHole, hcpByHole,
    multipliers: safeJsonObj(event.bet_config_json, {}).multipliers || {},
    holeOrder, startOf, end,
  });
  // FAIR-79: a round with sides. Match play and Nassau are between them, best
  // ball; every other game stays each golfer for themselves.
  const order = oneOrder(teams, orderOf, holeOrder);
  const partners = partnerResults({ event, teams, scores, presses, rank: strokeOrder, holeCount, order, games, finished: event.status === 'completed', pressRange, nameOf });
  if (partners) {
    if (results.match_play) { results.match_play = partnerRows(partners, teams, 'match'); delete results.match_play_presses; }
    // Partners who switch have no Nassau: one added later is each for themselves.
    if (results.nassau && !partners.turns) results.nassau = Object.fromEntries(['front', 'overall', 'back'].map((k) => [k, partnerRows(partners, teams, k)]).filter(([, v]) => v));
    results.partners = { kind: partners.kind, sides: partners.sides, matches: partners.matches, gone: partners.gone, ...(partners.turns ? { turns: partners.turns, day: partners.day, counted: partners.counted } : {}) };
  }
  const scoreOf = {};
  for (const s of scores) (scoreOf[s.team_id] ||= {})[s.hole_number] = s.strokes;
  const past = pastHoles(scoreOf, orderOf);
  const withPast = (list) => list.map((b) => ({ ...b, past: past(b.team_id, b.hole_number) }));
  const byStrokes = !!results.stroke_play || mainBoard(results) === 'strokes';
  return {
    results, parByHole, strokeOrder,
    ownStrokes: on ? giveStrokes(teams, strokeOrder, holeCount) : {},
    strokes: on ? strokePlan({ games, teams, rank: strokeOrder, holeCount, on, low: event.low_handicap ?? null, match: partners?.strokes }) : [],
    blanks: partners ? partners.blanks : games.includes('match_play') || games.includes('nassau') ? withPast(blankHoles(teams, scores, holeCount)) : [],
    pickedUp: withPast(pickedUp(teams, scores, holeCount, { games, wolfPicks, orderOf })),
    end,
    noPlace: byStrokes ? withPast(teams.flatMap((t) => (end.missing[t.id] || []).map((h) => ({ hole_number: h, team_id: t.id, team_name: t.team_name })))) : [],
    sooner: byStrokes ? stoppedSooner(teams, end, who) : [],
  };
}

// The order everybody on the card plays the holes in, null = 1, 2, 3.
function oneOrder(teams, orderOf, holeOrder) {
  const first = teams.length ? orderOf(teams[0].id) : null;
  return teams.every((t) => orderOf(t.id) === first) ? first : holeOrder;
}
// The same for somebody who has only the event and its teams (_sides.js).
export function cardOrder(event, teams) {
  const holeCount = Number(event.holes) || 18, holeOrder = shotgunOrder(event, teams);
  const startOf = holeOrder ? Object.fromEntries(teams.filter((t) => Number(t.starting_hole) >= 1 && Number(t.starting_hole) <= holeCount).map((t) => [t.id, Number(t.starting_hole)])) : {};
  return oneOrder(teams, playOrders(startOf, holeCount, holeOrder), holeOrder);
}

// The game a round is about: the first of these it plays. It decides the main
// table, the results, the season, the group's page and the share text, so a
// round of only Nassau goes to whoever won the Nassau and not to whoever took
// fewer strokes (FL-108). Total strokes only when the group plays for them, or
// when it plays nothing that can be worked out.
export const MAIN_ORDER = ['jeff_martin', 'stableford', 'stroke_play', 'match_play', 'nassau',
  'nine_points', 'wolf', 'bingo_bango_bongo', 'net_skins', 'skins'];

// What a game other than stroke play ranks its sides by, most is best:
// [{ team_id, value }], or null when it isn't played. Nassau goes by its
// overall match.
export function gamePoints(game, results) {
  const list = { nassau: results.nassau?.overall, wolf: results.wolf?.standings }[game] ?? results[game];
  if (!Array.isArray(list) || !list.length) return null;
  return list.map((r) => ({ team_id: r.team_id, value: Number(game === 'skins' || game === 'net_skins' ? r.skins_won : r.points) || 0 }));
}

// 'strokes', or the game whose points rank the main table.
export function mainBoard(results) {
  const game = MAIN_ORDER.find((g) => (g === 'stroke_play' ? !!results.stroke_play : !!gamePoints(g, results)));
  return !game || game === 'stroke_play' ? 'strokes' : game;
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
