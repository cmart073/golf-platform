// ============================================================
// Game Scoring Engine — golf-platform
// Supports: stroke_play, match_play, skins, net_skins, stableford,
//           bingo/bango/bongo, nassau, wolf, nine_points, jeff_martin
// Shotgun start: skins resolved in play order (wrap-around aware)
//
// Don't call this straight from a screen or a route: functions/_round_results.js
// builds its inputs, one way for the scorecard, the board, the season table,
// the organizer's page, the tally and the export (FL-107, FL-108).
// ============================================================
import { strokeRank, giveStrokes, playingGroups } from './_strokes.js';
export { rankStrokeIndex, strokesOnHole } from './_strokes.js';

export function safeJsonArray(raw, fallback = []) {
  try { const p = JSON.parse(raw); return Array.isArray(p) ? p : fallback; }
  catch { return fallback; }
}

export function safeJsonObj(raw, fallback = {}) {
  try { const p = JSON.parse(raw); return (p && typeof p === 'object' && !Array.isArray(p)) ? p : fallback; }
  catch { return fallback; }
}

function toNum(v, def = 0) { const n = Number(v); return Number.isFinite(n) ? n : def; }

function buildScoreMaps(teams, scores) {
  const byTeamHole = {};
  teams.forEach(t => { byTeamHole[t.id] = {}; });
  scores.forEach(s => {
    byTeamHole[s.team_id] ||= {};
    byTeamHole[s.team_id][s.hole_number] = s.strokes;
  });
  return byTeamHole;
}

// Everyone with at least one score. Somebody who never showed up isn't in the
// round, so their empty card loses nothing and gives nothing away.
const playing = (teams, byTeamHole) => teams.filter(t => Object.keys(byTeamHole[t.id] || {}).length);

// Net score on a hole from a table of strokes ({ team: { hole: strokes } }).
const netBy = (given) => (teamId, hole, strokes) => strokes - (given?.[teamId]?.[hole] || 0);

// ── Hole Order (shotgun wrap-around) ─────────────────────────
// Returns the ordered array of hole numbers a team plays given
// their starting hole. For a normal (non-shotgun) round, all
// teams start on hole 1 so this is just [1, 2, …, totalHoles].
//
// For a shotgun start with startingHole = 7, totalHoles = 18:
//   [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 1, 2, 3, 4, 5, 6]
export function getHoleOrder(startingHole = 1, totalHoles = 18) {
  const order = [];
  for (let i = 0; i < totalHoles; i++) {
    order.push(((startingHole - 1 + i) % totalHoles) + 1);
  }
  return order;
}

// playOrders()(team id): the holes in the order that side plays them, null = 1, 2, 3.
// startOf: { team: first hole }, holeOrder: everybody else's. One list for each
// starting hole, so a big field stays quick.
export function playOrders(startOf, holeCount, holeOrder = null) {
  const lists = {};
  return (id) => (startOf[id] ? lists[startOf[id]] ||= getHoleOrder(startOf[id], holeCount) : holeOrder);
}

// past(team id, hole) says whether a side is done with a hole: it has a score
// on one it plays later. A hole it has no score on then is a ball picked up or
// a score nobody typed, not one still to come. by: { team: { hole: score } },
// orderOf(team id): the holes in the order that side plays them, null = 1, 2, 3.
export function pastHoles(by, orderOf = () => null) {
  const ends = {};
  const places = new Map(); // one list of places for each order
  const at = (id, h) => {
    const order = orderOf(id);
    if (!order) return Number(h);
    if (!places.has(order)) places.set(order, Object.fromEntries(order.map((x, i) => [x, i])));
    return places.get(order)[h] ?? -1;
  };
  for (const id of Object.keys(by)) ends[id] = Math.max(-1, ...Object.keys(by[id]).filter(h => by[id][h] != null).map(h => at(id, h)));
  return (id, hole) => at(id, hole) < (ends[id] ?? -1);
}

// How a round of stroke play ends (Rule 3.3c, FL-108). Returns
//   missing  { team: [holes it has none on and needs] }: no place for it
//   stopped  rain or dark: nobody has a score on the last hole they play
//   got      { team: [how many holes it got, the last one] }
// Somebody does, then the round was played to the end and everybody needs every
// hole. Stopped, then a group's own last hole is the end of its round: the ones
// before it are needed, and not that one itself, because some putt out in the
// dark and some don't. So somebody who went home while the group played on has
// no place, and a group that got less far than another one does.
// A hole nobody has a score on was closed when two sides or more played past it.
// With one side past it, that side picked up. Nobody to compare with: nothing is
// missing. groupOf: who plays together. Every ending is a row in
// tests/games-right.test.mjs.
export function roundEnd(teams, scores, holeCount, { orderOf = () => null, groupOf = () => '' } = {}) {
  const by = buildScoreMaps(teams, scores);
  const inIt = playing(teams, by);
  if (inIt.length < 2) return { missing: {}, stopped: false, got: {} };
  const has = (t, h) => by[t.id][h] != null;
  const card = span(1, holeCount);
  const past = pastHoles(by, orderOf);
  const needed = new Set(card.filter(h => inIt.some(t => has(t, h)) || inIt.filter(t => past(t.id, h)).length === 1));
  const order = {}, got = {}, last = {}; // last: how many holes into the round each group got
  for (const t of inIt) {
    const mine = order[t.id] = orderOf(t.id) || card;
    const end = Math.max(...mine.map((h, i) => (has(t, h) ? i : 0)));
    got[t.id] = [end + 1, mine[end]];
    last[groupOf(t)] = Math.max(last[groupOf(t)] ?? 0, end);
  }
  const stopped = !inIt.some(t => has(t, order[t.id][holeCount - 1]));
  const missing = {};
  for (const t of inIt) {
    const miss = order[t.id].filter((h, i) => needed.has(h) && !has(t, h) && (!stopped || i < last[groupOf(t)]));
    if (miss.length) missing[t.id] = miss.sort((x, y) => x - y);
  }
  return { missing, stopped, got };
}

// ── Stroke Play ───────────────────────────────────────────────
// Ranked by score against par for the holes each team has played, so a
// team part way round is compared fairly with one further along. Teams
// with no scores yet go last. gross_strokes and net_strokes stay as totals
// for exports and printouts.
// Net counts the strokes that fall on the holes played so far (FL-107): on a
// finished card that is the whole handicap. No strokes when the round has
// handicaps off.
// missing: once the round is finished, the holes a side has no score on. It has
// no place then and goes below everyone who has one; its score still shows.
// stopped: it ended early, so the places go by score to par.
function strokePlay(teams, byTeamHole, parByHole = null, given = null, { missing = {}, stopped = false } = {}) {
  return teams.map(t => {
    const holes = byTeamHole[t.id] || {};
    const played = Object.keys(holes);
    const gross = played.reduce((a, h) => a + holes[h], 0);
    const parPlayed = played.reduce((a, h) => a + toNum(parByHole?.[h], 4), 0);
    const net = gross - played.reduce((a, h) => a + (given?.[t.id]?.[h] || 0), 0);
    return {
      team_id: t.id, team_name: t.team_name,
      gross_strokes: gross, handicap_strokes: toNum(t.handicap_strokes, 0),
      net_strokes: net, holes_scored: played.length,
      gross_to_par: gross - parPlayed,
      net_to_par: net - parPlayed,
      ...(missing[t.id] ? { missing: missing[t.id] } : {}),
      ...(stopped ? { stopped } : {}),
    };
  }).sort((a, b) => {
    if (!a.holes_scored !== !b.holes_scored) return a.holes_scored ? -1 : 1;
    if (!a.missing !== !b.missing) return a.missing ? 1 : -1;
    return a.net_to_par - b.net_to_par || b.holes_scored - a.holes_scored;
  });
}

// ── Match Play (generic range) ────────────────────────────────
// A hole counts once two sides have a score on it, so a hole that isn't
// played yet is never lost. Once the round is finished a hole left blank is
// lost (Rule 3.2a: not finishing a hole gives it away). A hole nobody scored
// counts for nobody, and a side without a single score isn't in the match.
// holes: the hole numbers this match is played over.
function matchPlay(teams, byTeamHole, holes, net, finished = false) {
  const points = {};
  teams.forEach(t => { points[t.id] = 0; });
  const inMatch = playing(teams, byTeamHole);
  for (const hole of holes) {
    const hs = inMatch.map(t => {
      const s = byTeamHole[t.id][hole];
      return s == null ? null : { team: t, net: net(t.id, hole, s) };
    }).filter(Boolean);
    if (!hs.length || (hs.length < 2 && !(finished && inMatch.length > 1))) continue;
    const best = Math.min(...hs.map(x => x.net));
    const winners = hs.filter(x => x.net === best);
    winners.forEach(w => { points[w.team.id] += 1 / winners.length; });
  }
  return points;
}

const span = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

const pointRows = (teams, pts) => teams.map(t => ({
  team_id: t.id, team_name: t.team_name, points: Number((pts[t.id] || 0).toFixed(2)),
})).sort((a, b) => b.points - a.points);

// Holes of a match that only one side has a score on: [{ hole_number, team_id,
// team_name }] for each of the others. The scorecard says these count as lost
// when the round is finished. With two scores or more in a bigger match a blank
// one changes nothing, so nothing is said about it.
export function blankHoles(teams, scores, holeCount) {
  const by = buildScoreMaps(teams, scores);
  const inMatch = playing(teams, by);
  const out = [];
  if (inMatch.length < 2) return out;
  for (let h = 1; h <= holeCount; h++) {
    const miss = inMatch.filter(t => by[t.id][h] == null);
    if (miss.length === inMatch.length - 1) miss.forEach(t => out.push({ hole_number: h, team_id: t.id, team_name: t.team_name }));
  }
  return out;
}

// The same for skins, net skins, nine points and Wolf, where a ball that was
// picked up is the worst score on the hole once the round is finished (FL-108):
// [{ hole_number, team_id, team_name, games, now }]. Only holes where it
// matters: a skin two others tied for is the same with or without the third.
// 'wolf_pair': the wolf or the partner has no ball there, so the other one's
// counts. now: the games it counts in already, skins once everybody without a
// score there has played on (see skins).
export function pickedUp(teams, scores, holeCount, { games = [], wolfPicks = [], orderOf } = {}) {
  const by = buildScoreMaps(teams, scores);
  const past = pastHoles(by, orderOf);
  const all = playing(teams, by);
  const wolves = Object.fromEntries(wolfPicks.map(w => [w.hole_number, w]));
  const skinGames = games.filter(g => g === 'skins' || g === 'net_skins');
  const out = [];
  for (let h = 1; h <= holeCount; h++) {
    const has = (t) => by[t.id][h] != null;
    const miss = all.filter(t => !has(t));
    if (!miss.length || miss.length === all.length) continue;
    const pick = games.includes('wolf') && teams.length > 2 ? wolves[h] : null;
    const side = pick ? [pick.wolf_team_id, pick.partner_team_id] : [];
    const noBall = (wolfSide) => !all.some(t => side.includes(t.id) === wolfSide && has(t));
    for (const t of miss) {
      const hit = [
        ...(miss.length === all.length - 1 ? skinGames : []),
        ...(games.includes('nine_points') && playingGroups(teams).some(g => g.includes(t) && g.some(has)) ? ['nine_points'] : []),
        ...(pick && noBall(side.includes(t.id)) ? ['wolf'] : pick?.partner_team_id && side.includes(t.id) ? ['wolf_pair'] : []),
      ];
      if (hit.length) out.push({ hole_number: h, team_id: t.id, team_name: t.team_name, games: hit, now: miss.every(x => past(x.id, h)) ? hit.filter(g => skinGames.includes(g)) : [] });
    }
  }
  return out;
}

// ── Skins (play-order aware, gross, with carryover) ───────────
// For shotgun events, skins are resolved in the order teams actually
// play the holes — not in hole-number order. The holeOrder array
// encodes this. For non-shotgun events it is always [1…18].
//
// Returns two shapes:
//   summary[]  — { team_id, team_name, skins_won } sorted desc (existing shape)
//   detail[]   — per-hole: { hole_number, play_position, winner_team_id,
//                             winner_team_name, is_carryover, carry_pot,
//                             tied_teams[] }
// A hole with fewer than two scores is skipped ('pending'). A ball picked up is
// the worst score, so the only score on a hole wins it: once the round is
// finished (opts.finished), and before that as soon as everybody else has
// played on (opts.past). So what the card says is riding is what the next hole
// pays (FL-108). A hole nobody scored stays skipped.
//
// The existing `skins` key on computeGameResults is the summary array for
// backward compat. A new `skins_detail` key carries the full breakdown.
// opts.carryover (default true): a tied hole moves its skin to the next
// hole. With carryover false a tie pays nobody and the next hole is worth 1.
function skins(teams, byTeamHole, holeCount, holeOrder = null, scoreOf = null, opts = {}) {
  const carryover = opts.carryover !== false;
  const wins = {};
  teams.forEach(t => { wins[t.id] = 0; });

  const playOrder = holeOrder || getHoleOrder(1, holeCount);
  const here = playing(teams, byTeamHole);
  const alone = (hole) => here.length > 1 && here.every(t => byTeamHole[t.id][hole] != null || opts.finished || opts.past?.(t.id, hole));
  const detail = [];
  let carry = 1;

  for (let pos = 0; pos < playOrder.length; pos++) {
    const hole = playOrder[pos];
    const hs = teams.map(t => {
      const s = byTeamHole[t.id]?.[hole];
      if (s == null) return null;
      // Gross skins by default; net skins pass scoreOf.
      return { team: t, score: scoreOf ? scoreOf(t.id, hole, s) : s };
    }).filter(Boolean);

    if (!hs.length || (hs.length < 2 && !alone(hole))) {
      detail.push({
        hole_number: hole,
        play_position: pos + 1,
        winner_team_id: null,
        winner_team_name: null,
        is_carryover: false,
        carry_pot: carry,
        tied_teams: [],
        status: 'pending',
      });
      continue;
    }

    const best = Math.min(...hs.map(x => x.score));
    const winners = hs.filter(x => x.score === best);
    const tied = hs.filter(x => x.score === best).map(x => ({
      team_id: x.team.id,
      team_name: x.team.team_name,
    }));

    if (winners.length === 1) {
      const w = winners[0];
      wins[w.team.id] += carry;
      detail.push({
        hole_number: hole,
        play_position: pos + 1,
        winner_team_id: w.team.id,
        winner_team_name: w.team.team_name,
        winner_score: best,
        is_carryover: carry > 1,
        carry_pot: carry,
        holes_collected: carry > 1
          ? playOrder.slice(pos - (carry - 1), pos + 1)
          : [hole],
        tied_teams: [],
        status: 'won',
      });
      carry = 1;
    } else {
      detail.push({
        hole_number: hole,
        play_position: pos + 1,
        winner_team_id: null,
        winner_team_name: null,
        is_carryover: carryover,
        carry_pot: carry,
        tied_teams: tied,
        status: 'tied',
      });
      if (carryover) carry += 1;
    }
  }

  // Any unresolved carry at end of round
  const unresolved = carry > 1;

  const summary = teams.map(t => ({
    team_id: t.id, team_name: t.team_name, skins_won: wins[t.id],
  })).sort((a, b) => b.skins_won - a.skins_won);

  return { summary, detail, unresolved_carry: unresolved ? carry - 1 : 0 };
}

// ── Bingo Bango Bongo ─────────────────────────────────────────
function bingoBangoBongo(teams, manualPoints) {
  const totals = {};
  teams.forEach(t => { totals[t.id] = 0; });
  manualPoints
    .filter(p => ['bingo', 'bango', 'bongo'].includes(p.game_type))
    .forEach(p => { totals[p.team_id] = toNum(totals[p.team_id], 0) + toNum(p.points, 0); });
  return teams.map(t => ({
    team_id: t.id, team_name: t.team_name,
    points: Number(toNum(totals[t.id], 0).toFixed(2)),
  })).sort((a, b) => b.points - a.points);
}

// ── Presses ───────────────────────────────────────────────────
// A press is a new bet on the game that is on, from the hole it was called
// for to the end of that bet, in the order the holes are played: a round that
// starts on 10 and presses on 3 has 3 to 9 left. A front nine press counts
// front nine holes only, a back nine press back nine holes only. A 9-hole
// round is one match, so every Nassau press there runs to the last hole.
// Returns { from, to, holes }, or null when there is nothing to play for.
// Presses saved before the routes checked the hole (FL-108) are read the same.
// order: hole numbers in the order played, null = 1, 2, 3.
export function pressRange(gameType, hole, holeCount, order = null) {
  const played = order || getHoleOrder(1, holeCount);
  const at = played.indexOf(Math.max(1, toNum(hole, 1)));
  if (at < 0) return null;
  const split = holeCount > 9;
  const holes = played.slice(at).filter(h => !split || (gameType === 'nassau_front' ? h < 10 : gameType === 'nassau_back' ? h > 9 : true));
  return holes.length ? { from: holes[0], to: holes[holes.length - 1], holes } : null;
}

const PRESS_OF = { nassau_front: 'nassau', nassau_back: 'nassau', nassau_overall: 'nassau', match_play: 'match_play', skins: 'skins' };

// The presses a group can call on this hole: only bets that are on.
export function pressesOn(games, hole, holeCount) {
  return Object.keys(PRESS_OF).filter((g) => games.includes(PRESS_OF[g])
    && (holeCount > 9 ? !(g === 'nassau_front' && hole > 9) && !(g === 'nassau_back' && hole < 10) : g !== 'nassau_front' && g !== 'nassau_back'));
}

// Why a press can't be taken, in plain words, or null when it can.
export function pressProblem(event, gameType, hole) {
  const holes = toNum(event.holes, 18);
  const h = /^\d{1,2}$/.test(String(hole)) ? Number(hole) : NaN;
  if (!Number.isInteger(h) || h < 1 || h > holes) return `Pick a hole from 1 to ${holes}.`;
  if (!Object.hasOwn(PRESS_OF, gameType) || !safeJsonArray(event.enabled_games_json, []).includes(PRESS_OF[gameType])) return 'That game isn\u2019t part of this round, so there\u2019s nothing to press.';
  if (holes > 9 && gameType === 'nassau_front' && h > 9) return 'The front nine is holes 1 to 9. Press the back nine or the overall.';
  if (holes > 9 && gameType === 'nassau_back' && h < 10) return 'The back nine starts on hole 10. Press it from there.';
  return null;
}

function pressRow(teams, press, range, results) {
  return {
    game_type: press.game_type,
    pressed_by: press.team_id,
    pressed_by_name: teams.find(t => t.id === press.team_id)?.team_name || '?',
    from_hole: range.from, to_hole: range.to,
    // The round went past the last hole and on to the first: 12 to 18, 1 to 9.
    ...(range.holes?.some((h, i) => i && h < range.holes[i - 1]) ? { holes: range.holes } : {}),
    results,
  };
}

// Presses in match play and Nassau: matches of their own. orderOf(team id): the
// holes in the order that side plays them.
function matchPresses(teams, byTeamHole, holeCount, presses, net, finished, orderOf) {
  return presses.map(press => {
    const range = pressRange(press.game_type, press.hole_number, holeCount, orderOf(press.team_id));
    if (!range) return null;
    return pressRow(teams, press, range, pointRows(teams, matchPlay(teams, byTeamHole, range.holes, net, finished)));
  }).filter(Boolean);
}

// A skins press is a second skins game that starts fresh on that hole and
// follows the play order, so a shotgun's wraps around like the first one.
function skinsPresses(teams, byTeamHole, holeCount, presses, holeOrder, opts) {
  const order = holeOrder || getHoleOrder(1, holeCount);
  return presses.map(press => {
    const i = order.indexOf(toNum(press.hole_number, 1));
    if (i < 0) return null;
    const rest = order.slice(i);
    const { summary } = skins(teams, byTeamHole, holeCount, rest, null, opts);
    return pressRow(teams, press, { from: rest[0], to: rest[rest.length - 1], holes: rest },
      summary.map(r => ({ ...r, points: r.skins_won })));
  }).filter(Boolean);
}

// ── Nassau ────────────────────────────────────────────────────
// Three matches: front, back and overall. On 9 holes the front and the
// overall are the same match, so there is only one: overall (FL-108).
function nassau(teams, byTeamHole, holeCount, presses, net, finished, orderOf) {
  const match = (from, to) => pointRows(teams, matchPlay(teams, byTeamHole, span(from, to), net, finished));
  const result = holeCount > 9
    ? { front: match(1, 9), overall: match(1, holeCount), back: match(10, holeCount) }
    : { overall: match(1, holeCount) };
  const rows = matchPresses(teams, byTeamHole, holeCount, presses.filter(p => p.game_type?.startsWith('nassau_')), net, finished, orderOf);
  if (rows.length) result.presses = rows;
  return result;
}

// ── Wolf ──────────────────────────────────────────────────────
// There is no official Wolf. These are the points GolfNewsNet publishes: 2, 3,
// 4, 2, never a minus (FL-108). To play by other points, change this table and
// the same lines in _game_guide.js. Each line: [what each player on the wolf's
// side gets, what each opponent gets]; n = how many opponents there are.
// Our own points before FL-108 were, in the same order: (n) => [2 * n, -2],
// (n) => [-2 * n, 2], (n) => [4 * n, -4] and (n) => [-4 * n, 4], the last 4 only
// for the opponents with the best ball.
export const WOLF_POINTS = {
  pair_wins: () => [2, 0],
  pair_loses: () => [0, 3],
  lone_wins: () => [4, 0],
  lone_loses: () => [0, 2],
};

// Best ball by net score; strokes come off the lowest handicap, like a match.
// A tie pays nobody. A ball picked up doesn't count, its partner's does. While
// the round is on, a side without any ball waits, and a pair whose wolf has no
// score yet can win the hole but not lose it. Once it's finished a ball that's
// missing is the worst score, so a side without one loses.
function wolf(teams, byTeamHole, holeCount, wolfPicks, net, finished = false) {
  if (teams.length < 3) return null;
  const pts = {};
  teams.forEach(t => { pts[t.id] = 0; });
  const here = new Set(playing(teams, byTeamHole).map(t => t.id));
  for (const pick of wolfPicks) {
    const hole = pick.hole_number;
    const side = [pick.wolf_team_id, pick.partner_team_id].filter(Boolean);
    const others = teams.filter(t => !side.includes(t.id)).map(t => t.id);
    const best = (ids) => Math.min(...ids.filter(id => byTeamHole[id]?.[hole] != null).map(id => net(id, hole, byTeamHole[id][hole])));
    const a = best(side), b = best(others);
    if (hole > holeCount || a === b) continue; // level, or nobody has a ball in
    if (finished ? !side.some(id => here.has(id)) || !others.some(id => here.has(id)) : !Number.isFinite(a) || !Number.isFinite(b)) continue;
    if (!finished && a > b && byTeamHole[side[0]]?.[hole] == null) continue;
    const lone = side.length === 1;
    const [ours, theirs] = WOLF_POINTS[`${lone ? 'lone' : 'pair'}_${a < b ? 'wins' : 'loses'}`](others.length);
    side.forEach(id => { if (id in pts) pts[id] += ours; });
    others.forEach(id => { pts[id] += theirs; });
  }

  return {
    wolf_order: teams.map((t, i) => ({ team_id: t.id, team_name: t.team_name, order: i })),
    picks: wolfPicks.map(wp => ({
      hole_number: wp.hole_number, wolf: wp.wolf_team_id,
      wolf_name: teams.find(t => t.id === wp.wolf_team_id)?.team_name || '?',
      partner: wp.partner_team_id,
      partner_name: wp.partner_team_id ? (teams.find(t => t.id === wp.partner_team_id)?.team_name || '?') : 'LONE WOLF 🐺',
      is_lone_wolf: !wp.partner_team_id,
    })),
    standings: teams.map(t => ({
      team_id: t.id, team_name: t.team_name, points: pts[t.id],
    })).sort((a, b) => b.points - a.points),
  };
}

// ── 9 Points (Nines) ──────────────────────────────────────────
// Each hole pays 9 points by net score. Three players 5, 3, 1. Four players
// 5, 3, 1, 0 (Golf Compendium). Level players share what their places pay:
// two tied for the low score of three get 4 each. Nobody has published a
// version for five or more, so there 9 points are split by finishing place.
const NINES = { 2: [6, 3], 3: [5, 3, 1], 4: [5, 3, 1, 0] };
function ninesPay(n) {
  if (NINES[n]) return NINES[n];
  const sum = (n * (n - 1)) / 2;
  return Array.from({ length: n }, (_, i) => ((n - 1 - i) / sum) * 9);
}

// Nines is played inside a playing group: each group pays its own 9 points
// and its lowest handicap plays level. Once the round is finished a ball
// picked up is the worst score on its hole.
function ninePoints(teams, byTeamHole, holeCount, netFor, finished = false) {
  const pts = {};
  teams.forEach(t => { pts[t.id] = 0; });
  for (const group of playingGroups(teams)) {
    const net = netFor(group);
    const here = playing(group, byTeamHole);
    for (let hole = 1; hole <= holeCount; hole++) {
      const some = group.some(t => byTeamHole[t.id]?.[hole] != null);
      const hs = here.filter(t => byTeamHole[t.id][hole] != null || (finished && some))
        .map(t => ({ id: t.id, net: byTeamHole[t.id][hole] == null ? Infinity : net(t.id, hole, byTeamHole[t.id][hole]) }));
      if (hs.length < 2) continue;
      const pay = ninesPay(hs.length);
      for (const h of hs) {
        const ahead = hs.filter(x => x.net < h.net).length;
        const level = hs.filter(x => x.net === h.net).length;
        pts[h.id] += pay.slice(ahead, ahead + level).reduce((a, b) => a + b, 0) / level;
      }
    }
  }
  return pointRows(teams, pts);
}

// ── Jeff Martin (Modified Stableford scramble w/ "Your Hole" bonus) ──
export function stablefordPoints(diff) {
  if (diff >= 2) return 0;
  if (diff === 1) return 1;
  if (diff === 0) return 2;
  if (diff === -1) return 3;
  if (diff === -2) return 4;
  if (diff === -3) return 5;
  return 6;
}

function jeffMartin(teams, byTeamHole, holeCount, parByHole, yourHolesByTeam) {
  const rows = teams.map(t => {
    const yours = yourHolesByTeam?.[t.id] || {};
    const perHole = [];
    let totalPoints = 0;
    let birdies = 0, eagles = 0, pars = 0, yourHoleCount = 0;

    for (let h = 1; h <= holeCount; h++) {
      const strokes = byTeamHole[t.id]?.[h];
      if (strokes == null) {
        perHole.push({ hole: h, strokes: null, points: null, your_hole_player: yours[h] ?? null });
        continue;
      }
      const par = parByHole?.[h] ?? 4;
      const hasYourHole = yours[h] != null;
      const adjStrokes = hasYourHole ? strokes - 1 : strokes;
      const diff = adjStrokes - par;
      const pts = stablefordPoints(diff);

      if (hasYourHole) yourHoleCount++;
      if (diff === 0) pars++;
      if (diff === -1) birdies++;
      if (diff === -2) eagles++;

      totalPoints += pts;
      perHole.push({
        hole: h, strokes, adjusted_strokes: adjStrokes,
        points: pts, your_hole_player: yours[h] ?? null,
      });
    }

    return {
      team_id: t.id, team_name: t.team_name,
      points: totalPoints,
      holes_scored: perHole.filter(r => r.strokes != null).length,
      birdies, eagles, pars,
      your_hole_count: yourHoleCount,
      per_hole: perHole,
    };
  });

  return rows.sort((a, b) => b.points - a.points);
}


// ── Stableford (points per hole against par) ─────────────────
// Full handicap, by hole, when the round has handicaps on; otherwise gross.
function stableford(teams, byTeamHole, holeCount, parByHole, net) {
  return teams.map(t => {
    let points = 0, holes = 0;
    for (let h = 1; h <= holeCount; h++) {
      const strokes = byTeamHole[t.id]?.[h];
      if (strokes == null) continue;
      points += stablefordPoints(net(t.id, h, strokes) - (parByHole?.[h] ?? 4));
      holes++;
    }
    return { team_id: t.id, team_name: t.team_name, points, holes_scored: holes };
  }).sort((a, b) => b.points - a.points || b.holes_scored - a.holes_scored);
}

function applyMultiplier(results, multiplier) {
  if (!multiplier || multiplier <= 1) return results;
  if (!Array.isArray(results)) return results;
  return results.map(r => ({
    ...r,
    points: r.points != null ? Number((r.points * multiplier).toFixed(2)) : r.points,
    skins_won: r.skins_won != null ? r.skins_won * multiplier : undefined,
  }));
}

// FL-26: events.bet_config_json may hold skins_carryover: false.
// A missing key (every older event) means ties carry over.
export function readSkinsCarryover(event) {
  return safeJsonObj(event?.bet_config_json, {}).skins_carryover !== false;
}

// FL-26: returns the bet_config_json text with skins_carryover set.
// true (the default) removes the key so old and new events read the same;
// false stores it. Any other value is the caller's job to refuse first.
export function setSkinsCarryover(betConfigJson, carryover) {
  const cfg = safeJsonObj(betConfigJson, {});
  if (carryover === false) cfg.skins_carryover = false;
  else delete cfg.skins_carryover;
  return JSON.stringify(cfg);
}

// One switch decides strokes in every game (FL-107): events.use_handicaps.
// Anything that doesn't carry the field (a scorecard saved on a phone before
// this existed) counts strokes when somebody has any.
export function handicapsOn(event, teams) {
  if (event?.use_handicaps == null) return teams.some(t => toNum(t.handicap_strokes) !== 0);
  return Number(event.use_handicaps) === 1;
}

// ── Main compute function ─────────────────────────────────────
// holeOrder: hole numbers in the order they're played (shotgun starts).
// startOf: { team: first hole } in a shotgun, for the presses a side calls.
// end: what roundEnd() says, for stroke play of a finished round.
// hcpByHole: { hole: hole handicap }. Missing or incomplete, strokes fall by
// the default order in _strokes.js. Always whole strokes on real holes.
export function computeGameResults({
  event, teams, scores, manualPoints = [],
  presses = [], wolfPicks = [], multipliers = {},
  yourHoles = [], parByHole = null,
  holeOrder = null, startOf = {}, hcpByHole = null, end = {},
}) {
  const enabled = safeJsonArray(event.enabled_games_json, ['stroke_play']);
  const holeCount = toNum(event.holes, 18);
  const byTeamHole = buildScoreMaps(teams, scores);
  const out = {};
  const finished = event.status === 'completed';
  const rank = handicapsOn(event, teams) ? strokeRank(parByHole, hcpByHole, holeCount) : null;
  // relNet: the difference from the lowest handicap (match games).
  // fullNet: everyone's own handicap (stroke play, Stableford, net skins).
  const own = rank ? giveStrokes(teams, rank, holeCount) : null;
  const fullNet = netBy(own);
  const netOffLowest = (side, low = null) => netBy(rank ? giveStrokes(side, rank, holeCount, { offLowest: true, low }) : null);
  const relNet = netOffLowest(teams, event.low_handicap ?? null);
  // FL-26: ties carry over unless the event turned it off.
  const skinsCarryover = readSkinsCarryover(event);
  const orderOf = playOrders(startOf, holeCount, holeOrder);
  const skinsOpts = { carryover: skinsCarryover, finished, past: pastHoles(byTeamHole, orderOf) };

  // Build yourHoles lookup: { team_id: { hole_number: player_index } }
  const yourHolesByTeam = {};
  yourHoles.forEach(y => {
    yourHolesByTeam[y.team_id] ||= {};
    yourHolesByTeam[y.team_id][y.hole_number] = y.player_index;
  });

  if (enabled.includes('stroke_play'))
    out.stroke_play = applyMultiplier(strokePlay(teams, byTeamHole, parByHole, own, finished ? end : {}), multipliers.stroke_play);

  if (enabled.includes('match_play')) {
    out.match_play = applyMultiplier(pointRows(teams, matchPlay(teams, byTeamHole, span(1, holeCount), relNet, finished)), multipliers.match_play);
    const mp = matchPresses(teams, byTeamHole, holeCount, presses.filter(p => p.game_type === 'match_play'), relNet, finished, orderOf);
    if (mp.length > 0) out.match_play_presses = mp;
  }

  if (enabled.includes('skins')) {
    const skinsResult = skins(teams, byTeamHole, holeCount, holeOrder, null, skinsOpts);
    // Preserve existing summary array shape under 'skins' key for backward compat
    out.skins = applyMultiplier(skinsResult.summary, multipliers.skins);
    // Add detailed per-hole breakdown under new key
    out.skins_detail = skinsResult.detail;
    out.skins_unresolved_carry = skinsResult.unresolved_carry;
    const sp = skinsPresses(teams, byTeamHole, holeCount, presses.filter(p => p.game_type === 'skins'), holeOrder, skinsOpts);
    if (sp.length > 0) out.skins_presses = sp;
  }

  if (enabled.includes('net_skins')) {
    const ns = skins(teams, byTeamHole, holeCount, holeOrder, fullNet, skinsOpts);
    out.net_skins = applyMultiplier(ns.summary, multipliers.net_skins);
    out.net_skins_detail = ns.detail;
    out.net_skins_unresolved_carry = ns.unresolved_carry;
  }

  if (enabled.includes('stableford'))
    out.stableford = stableford(teams, byTeamHole, holeCount, parByHole, fullNet);

  if (enabled.includes('bingo') && enabled.includes('bango') && enabled.includes('bongo'))
    out.bingo_bango_bongo = applyMultiplier(bingoBangoBongo(teams, manualPoints), multipliers.bingo_bango_bongo);

  if (enabled.includes('nassau')) {
    out.nassau = nassau(teams, byTeamHole, holeCount, presses, relNet, finished, orderOf);
    const m = multipliers.nassau;
    if (m && m > 1) {
      if (out.nassau.front) out.nassau.front = applyMultiplier(out.nassau.front, m);
      if (out.nassau.back) out.nassau.back = applyMultiplier(out.nassau.back, m);
      if (out.nassau.overall) out.nassau.overall = applyMultiplier(out.nassau.overall, m);
    }
  }

  if (enabled.includes('wolf')) {
    const wr = wolf(teams, byTeamHole, holeCount, wolfPicks, relNet, finished);
    if (wr) {
      if (multipliers.wolf > 1) wr.standings = applyMultiplier(wr.standings, multipliers.wolf);
      out.wolf = wr;
    }
  }

  if (enabled.includes('nine_points'))
    out.nine_points = applyMultiplier(ninePoints(teams, byTeamHole, holeCount, (group) => netOffLowest(group), finished), multipliers.nine_points);

  if (enabled.includes('jeff_martin'))
    out.jeff_martin = jeffMartin(teams, byTeamHole, holeCount, parByHole, yourHolesByTeam);

  return out;
}
