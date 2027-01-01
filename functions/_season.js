// ============================================================
// Season standings — golf-platform
//
// Any completed round of any format counts toward a group's season.
// Each round's game decides a finishing order of the entries (a team of
// 1, 2, 4 … players). Every player on an entry gets that entry's points.
//
// Points rules (per season, set by the organizer):
//   beat_field  — 1 point for every entry you finish ahead of, ½ for a tie.
//                 Winner of a 4-team round gets 3, last place gets 0.
//                 Fair whether it's a 1v1 or a 10-team field.
//   place_table — fixed points by place, e.g. [5,3,2,1]. Places past the
//                 end of the table get 0, and last place always gets 0.
// Plus optional show-up points per round, a weight per round (2 = double-
// points major) and "best N rounds count".
// ============================================================

import { safeJsonArray, safeJsonObj } from './_game_scoring.js';
import { roundResults, mainBoard, gamePoints, MAIN_ORDER } from './_round_results.js';

// Games that can decide a round's finishing order. `pick(results, ctx)`
// returns [{ team_id, value }]; `high` = a bigger value is better.
export const STANDINGS_GAMES = {
  stroke_play:       { label: 'Stroke play', unit: 'to par', high: false },
  stableford:        { label: 'Stableford', unit: 'pts', high: true },
  jeff_martin:       { label: 'Jeff Martin', unit: 'pts', high: true },
  match_play:        { label: 'Match play', unit: 'holes', high: true },
  nassau:            { label: 'Nassau', unit: 'holes', high: true },
  nine_points:       { label: 'Nine Points', unit: 'pts', high: true },
  wolf:              { label: 'Wolf', unit: 'pts', high: true },
  bingo_bango_bongo: { label: 'Bingo Bango Bongo', unit: 'pts', high: true },
  net_skins:         { label: 'Net skins', unit: 'skins', high: true },
  skins:             { label: 'Skins', unit: 'skins', high: true },
};

// Group plans. `extras` = rivalries, partner records and past seasons.
// What an organization paid for. Every organization starts on Full access:
// outings, courses and anything Chris set up get season standings with no
// limits. The group tiers are only for friend groups sold a group plan.
// 'free' is the column default on existing rows, so it also means Full access;
// the free group tier is 'group_free'.
export const GROUP_PLANS = {
  full:       { id: 'full',       name: 'Full access', players: null, price: null, extras: true,  group: false },
  group_free: { id: 'group_free', name: 'Group Free',  players: 4,    price: 0,    extras: false, group: true },
  foursome:   { id: 'foursome',   name: 'Foursome',    players: 4,    price: 29,   extras: true,  group: true },
  crew:       { id: 'crew',       name: 'Crew',        players: 16,   price: 79,   extras: true,  group: true },
  league:     { id: 'league',     name: 'League',      players: null, price: 149,  extras: true,  group: true },
  // FL-69: one trip (bachelor party, buddies trip, member-guest weekend):
  // up to 24 players, up to 4 days within one week, team formats and
  // shotgun allowed, no sponsors, kept 30 days after the last day then
  // read-only. No nonprofit price. Not on the season ladder.
  trip:       { id: 'trip',       name: 'Trip pass',   players: 24,   price: 99,   extras: false, group: true, event_limit: 1, trip: true, trip_days: 4, trip_window_days: 7, keep_days: 30 },
  // FL-56: the outing and course plans. An Outing covers one event; a Course
  // Season ends on its plan_ends_on date and then goes read-only until renewed.
  outing:        { id: 'outing',        name: 'Outing',           players: null, price: 299,  extras: true, group: false, event_limit: 1 },
  outing_onsite: { id: 'outing_onsite', name: 'Outing + On-site', players: null, price: 499,  extras: true, group: false, event_limit: 1 },
  course_season: { id: 'course_season', name: 'Course Season',    players: null, price: 1500, extras: true, group: false, season_end: true },
};
export function planFor(id) { return GROUP_PLANS[id] || GROUP_PLANS.full; }
// FL-52: every group plan (Free, Foursome, Crew, League) can have a group
// code. Built from the group flag so a new group plan gets codes too.
export const GROUP_PLAN_IDS = Object.values(GROUP_PLANS).filter((p) => p.group).map((p) => p.id);

// A new season's default dates, in Central time. Most of the year it is
// this calendar year. In December it is next year's season, but it starts
// on December 1 so a round played this month still counts (a group that
// starts in December would otherwise see an empty table until January).
export function defaultSeason(now = new Date()) {
  const ct = new Date(now.getTime() - 6 * 3600 * 1000);
  const thisYear = ct.getUTCFullYear();
  if (ct.getUTCMonth() === 11) {
    const next = thisYear + 1;
    return { name: `${thisYear}-${String(next).slice(2)} Season`, starts_on: `${thisYear}-12-01`, ends_on: `${next}-12-31` };
  }
  return { name: `${thisYear} Season`, starts_on: `${thisYear}-01-01`, ends_on: `${thisYear}-12-31` };
}

function toNum(v, def = 0) { const n = Number(v); return Number.isFinite(n) ? n : def; }
const round2 = (n) => Math.round(n * 100) / 100;

export function normalizeName(name) {
  return String(name || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

// Aliases: { "chris m": "Chris Martin" }. Keys are compared normalized.
export function parseAliases(raw) {
  const obj = safeJsonObj(raw, {});
  const out = {};
  for (const [from, to] of Object.entries(obj)) {
    const k = normalizeName(from);
    const v = String(to || '').trim().replace(/\s+/g, ' ');
    if (k && v) out[k] = v;
  }
  return out;
}

// Players on a team: players_json may hold strings or { name } objects.
// A team with no player list counts as one player named like the team.
export function entryPlayers(team, aliases = {}) {
  const list = safeJsonArray(team.players_json, [])
    .map(p => (typeof p === 'string' ? p : p?.name))
    .map(n => String(n || '').trim().replace(/\s+/g, ' '))
    .filter(Boolean);
  const names = list.length ? list : [String(team.team_name || 'Team').trim()];
  const seen = new Set();
  const out = [];
  for (const n of names) {
    const display = aliases[normalizeName(n)] || n;
    const key = normalizeName(display);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ key, name: display });
  }
  return out;
}

export function roundDate(event) {
  const d = String(event.date || event.created_at || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
}

export function inSeason(date, season) {
  if (!season) return true;
  if (!date) return !season.starts_on && !season.ends_on;
  if (season.starts_on && date < season.starts_on) return false;
  if (season.ends_on && date > season.ends_on) return false;
  return true;
}

// Stroke play from raw scores, to par so unfinished cards compare fairly. Net
// counts the strokes on the holes played, hole by hole, like every screen.
function strokePlayValues(teams, scores, parByHole, ownStrokes = {}) {
  const by = {};
  scores.forEach(s => {
    by[s.team_id] = (by[s.team_id] || 0) + toNum(s.strokes) - toNum(parByHole[s.hole_number], 4) - (ownStrokes[s.team_id]?.[s.hole_number] || 0);
  });
  return teams.filter(t => t.id in by).map(t => ({ team_id: t.id, value: round2(by[t.id]) }));
}

export function gameValues(game, results, ctx) {
  return game === 'stroke_play' ? strokePlayValues(ctx.teams, ctx.scores, ctx.parByHole, ctx.ownStrokes) : gamePoints(game, results);
}

export function availableGames(results) {
  const list = ['stroke_play'];
  for (const g of MAIN_ORDER) {
    if (g === 'stroke_play') continue;
    if (gameValues(g, results, { teams: [], scores: [] })?.length) list.push(g);
  }
  return list;
}

export function pickGame(preferred, results) {
  const avail = availableGames(results);
  if (preferred && avail.includes(preferred)) return preferred;
  // Not chosen: the same game that ranks the leaderboard.
  const main = mainBoard(results);
  return main === 'strokes' ? 'stroke_play' : main;
}

// Standard competition ranking: 1, 1, 3 …
export function rankValues(values, high) {
  const sorted = [...values].sort((a, b) => (high ? b.value - a.value : a.value - b.value));
  let pos = 0;
  return sorted.map((v, i) => {
    if (i === 0 || sorted[i - 1].value !== v.value) pos = i + 1;
    return { ...v, pos };
  });
}

export function normalizeSeason(s = {}) {
  const table = safeJsonArray(s.points_table_json, [5, 3, 2, 1]).map(n => Math.max(0, toNum(n)));
  return {
    ...s,
    points_mode: s.points_mode === 'place_table' ? 'place_table' : 'beat_field',
    points_table: table.length ? table : [5, 3, 2, 1],
    show_up_points: Math.max(0, toNum(s.show_up_points)),
    best_rounds: Math.max(0, Math.floor(toNum(s.best_rounds))),
  };
}

// Points for each ranked entry in one round (before weight).
export function placePoints(ranked, season) {
  const n = ranked.length;
  const rule = normalizeSeason(season);
  const placeValue = (p) => (p >= n ? 0 : (rule.points_table[p - 1] ?? 0));
  return ranked.map(e => {
    if (e.no_place) return { ...e, place_points: 0 };
    const tied = ranked.filter(o => o.pos === e.pos).length;
    let pts;
    if (rule.points_mode === 'place_table') {
      let sum = 0;
      for (let p = e.pos; p < e.pos + tied; p++) sum += placeValue(p);
      pts = sum / tied;
    } else {
      const beaten = ranked.filter(o => o.pos > e.pos).length;
      pts = beaten + (tied - 1) * 0.5;
    }
    return { ...e, place_points: round2(pts) };
  });
}

// One round → finishing order and points per entry.
export function scoreRound(bundle, season) {
  const { event, teams, scores, results, parByHole } = bundle;
  const game = pickGame(event.standings_game, results);
  const meta = STANDINGS_GAMES[game];
  const ctx = { teams, scores, parByHole, ownStrokes: bundle.ownStrokes };
  const scored = new Set(scores.map(s => s.team_id));
  let values = (gameValues(game, results, ctx) || [])
    // No-shows (no scores and nothing earned) are left out of the field.
    .filter(v => scored.has(v.team_id) || v.value > 0);
  // A card with a hole missing has no place in stroke play (Rule 3.3c, FL-108):
  // below everyone who has one, no win and no points for the place.
  const out = (v) => game === 'stroke_play' && !!bundle.end?.missing?.[v.team_id]?.length;
  const placed = rankValues(values.filter(v => !out(v)), meta.high);
  // A match between sides (FAIR-79) has two entries, each with its partners: one
  // point for the winners, none for the losers, and it counts as a partner
  // record. Somebody the organizer took off isn't in the season.
  const sides = results.partners && (game === 'match_play' || game === 'nassau') ? results.partners : null;
  if (sides && !sides.turns) return sidesRound(bundle, season, sides, scored, game, meta);
  const ranked = placePoints([...placed, ...values.filter(out).map(v => ({ ...v, pos: Math.max(2, placed.length + 1), no_place: true }))], season);
  const weight = toNum(event.season_weight, 1) > 0 ? toNum(event.season_weight, 1) : 1;
  const rule = normalizeSeason(season);
  const teamById = Object.fromEntries(teams.map(t => [t.id, t]));
  const entries = ranked.map(e => {
    const t = teamById[e.team_id] || {};
    return {
      team_id: e.team_id,
      team_name: t.team_name || 'Team',
      pos: e.pos,
      tied: !e.no_place && ranked.filter(o => o.pos === e.pos).length > 1,
      ...(e.no_place ? { no_place: true } : {}),
      value: e.value,
      points: round2((e.place_points + rule.show_up_points) * weight),
      players: entryPlayers(t, bundle.aliases),
    };
  });
  // Partners who switched: four golfers, by how many of the three matches each won.
  return roundInfo(event, game, sides ? { ...meta, unit: 'matches' } : meta, weight, entries);
}

const roundInfo = (event, game, meta, weight, entries) => ({
  event_id: event.id, slug: event.slug, name: event.name, date: roundDate(event),
  game, game_label: meta.label, unit: meta.unit, weight, field: entries.length, entries,
});

function sidesRound({ event, teams, aliases }, season, { sides, matches, gone }, scored, game, meta) {
  const weight = toNum(event.season_weight, 1) > 0 ? toNum(event.season_weight, 1) : 1;
  const show = normalizeSeason(season).show_up_points;
  const { points } = matches.find((m) => m.key === (game === 'match_play' ? 'match' : 'overall'));
  // A side nobody showed up for isn't in the field. One whose golfers were all
  // taken off is: the others don't win because of that.
  const list = sides.map((side, i) => ({ team_id: side.ids.join('+'), side, value: points[i] })).filter(({ side }) => side.ids.some((id) => scored.has(id) || gone.some((g) => g.id === id)));
  const ranked = placePoints(rankValues(list, true), season);
  return roundInfo(event, game, meta, weight, ranked.map((e) => ({
    team_id: e.team_id, team_name: e.side.name, pos: e.pos, tied: ranked.filter((o) => o.pos === e.pos).length > 1, value: e.value,
    points: round2((e.place_points + show) * weight),
    players: teams.filter((t) => e.side.ids.includes(t.id)).flatMap((t) => entryPlayers(t, aliases)),
  })));
}

// All rounds → player standings, histories, head-to-head and partners.
export function buildStandings(rounds, season) {
  const rule = normalizeSeason(season);
  const players = {};
  const get = (p) => (players[p.key] ||= {
    key: p.key, name: p.name, rounds: 0, wins: 0, points_all: 0,
    beat_pct_sum: 0, history: [], h2h: {}, partners: {},
  });

  const ordered = [...rounds].sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
  for (const r of ordered) {
    for (const e of r.entries) {
      const beaten = r.entries.filter(o => o.pos > e.pos).length;
      const pct = r.field > 1 ? beaten / (r.field - 1) : null;
      for (const p of e.players) {
        const row = get(p);
        row.rounds += 1;
        if (e.pos === 1 && r.field > 1) row.wins += 1;
        row.points_all += e.points;
        if (pct != null) { row.beat_pct_sum += pct; row.beat_pct_n = (row.beat_pct_n || 0) + 1; }
        row.history.push({
          event_id: r.event_id, slug: r.slug, name: r.name, date: r.date, game_label: r.game_label,
          team_name: e.team_name, pos: e.pos, tied: e.tied, ...(e.no_place ? { no_place: true } : {}), field: r.field, points: e.points,
          weight: r.weight, partners: e.players.filter(o => o.key !== p.key).map(o => o.name),
        });
        for (const mate of e.players) {
          if (mate.key === p.key) continue;
          const pr = (row.partners[mate.key] ||= { name: mate.name, rounds: 0, wins: 0 });
          pr.rounds += 1;
          if (e.pos === 1 && r.field > 1) pr.wins += 1;
        }
        for (const other of r.entries) {
          if (other === e || (e.no_place && other.no_place)) continue;
          for (const op of other.players) {
            if (op.key === p.key) continue;
            const h = (row.h2h[op.key] ||= { name: op.name, w: 0, l: 0, t: 0 });
            if (e.pos < other.pos) h.w += 1; else if (e.pos > other.pos) h.l += 1; else h.t += 1;
          }
        }
      }
    }
  }

  const list = Object.values(players).map(p => {
    const pts = p.history.map(h => h.points).sort((a, b) => b - a);
    const counted = rule.best_rounds > 0 ? pts.slice(0, rule.best_rounds) : pts;
    const rivals = Object.entries(p.h2h)
      .map(([key, v]) => ({ key, ...v, played: v.w + v.l + v.t }))
      .sort((a, b) => b.played - a.played || a.name.localeCompare(b.name));
    const partners = Object.entries(p.partners)
      .map(([key, v]) => ({ key, ...v }))
      .sort((a, b) => b.rounds - a.rounds || b.wins - a.wins);
    return {
      key: p.key,
      name: p.name,
      rounds: p.rounds,
      wins: p.wins,
      points: round2(counted.reduce((a, b) => a + b, 0)),
      points_all: round2(p.points_all),
      counted_rounds: counted.length,
      beat_pct: p.beat_pct_n ? Math.round((p.beat_pct_sum / p.beat_pct_n) * 100) : null,
      form: p.history.slice(-5).map(h => ({ pos: h.pos, field: h.field, tied: h.tied, ...(h.no_place ? { no_place: true } : {}) })),
      history: [...p.history].reverse(),
      rivals,
      partners,
    };
  });

  list.sort((a, b) => b.points - a.points || b.wins - a.wins
    || (b.beat_pct ?? -1) - (a.beat_pct ?? -1) || a.name.localeCompare(b.name));
  let pos = 0;
  list.forEach((p, i) => {
    const prev = list[i - 1];
    if (!prev || prev.points !== p.points || prev.wins !== p.wins) pos = i + 1;
    p.pos = pos;
  });
  return list;
}

// ── Loading ───────────────────────────────────────────────────
// Bulk queries (one per table) so an org with many rounds stays well under
// the per-request query limit.
async function all(db, sql, ...binds) {
  try { const { results } = await db.prepare(sql).bind(...binds).all(); return results || []; }
  catch (e) {
    if (/no such (table|column)/i.test(String(e?.message || e))) return [];
    throw e;
  }
}

function groupBy(rows, key) {
  const m = {};
  rows.forEach(r => { (m[r[key]] ||= []).push(r); });
  return m;
}

export async function loadCompletedRounds(db, orgId, aliases = {}) {
  const evSql = "SELECT * FROM events WHERE org_id = ? AND status = 'completed'";
  const sub = "SELECT id FROM events WHERE org_id = ? AND status = 'completed'";
  const [events, teams, scores, points, bets, wolf, yours, holes] = await Promise.all([
    all(db, evSql + ' ORDER BY date, created_at', orgId),
    all(db, `SELECT * FROM teams WHERE event_id IN (${sub})`, orgId),
    all(db, `SELECT hs.team_id, hs.hole_number, hs.strokes, t.event_id FROM hole_scores hs JOIN teams t ON t.id = hs.team_id WHERE t.event_id IN (${sub})`, orgId),
    all(db, `SELECT event_id, team_id, hole_number, game_type, points FROM game_points WHERE event_id IN (${sub})`, orgId),
    all(db, `SELECT event_id, team_id, game_type, hole_number, value FROM event_bets WHERE bet_type = 'press' AND event_id IN (${sub})`, orgId),
    all(db, `SELECT event_id, hole_number, wolf_team_id, partner_team_id FROM wolf_picks WHERE event_id IN (${sub}) ORDER BY hole_number`, orgId),
    all(db, `SELECT y.team_id, y.hole_number, y.player_index, t.event_id FROM hole_your_holes y JOIN teams t ON t.id = y.team_id WHERE t.event_id IN (${sub})`, orgId),
    all(db, `SELECT event_id, hole_number, par, hcp_index FROM event_holes WHERE event_id IN (${sub})`, orgId),
  ]);
  const T = groupBy(teams, 'event_id'), S = groupBy(scores, 'event_id'), P = groupBy(points, 'event_id');
  const B = groupBy(bets, 'event_id'), W = groupBy(wolf, 'event_id'), Y = groupBy(yours, 'event_id');
  const H = groupBy(holes, 'event_id');

  return events.map(event => {
    const evTeams = T[event.id] || [];
    const evScores = S[event.id] || [];
    let round = { results: {}, parByHole: {}, ownStrokes: {}, end: {} };
    try {
      round = roundResults({
        event, teams: evTeams, scores: evScores, manualPoints: P[event.id] || [],
        presses: B[event.id] || [], wolfPicks: W[event.id] || [], yourHoles: Y[event.id] || [],
        eventHoles: H[event.id] || [],
      });
    } catch (e) { console.error('[season]', String(e?.message || e)); }
    return { event, teams: evTeams, scores: evScores, results: round.results, parByHole: round.parByHole, ownStrokes: round.ownStrokes, end: round.end, aliases };
  });
}

// FL-51: leagues. A league is a season with picked_only = 1; it counts only
// the rounds tagged to it (events.season_id). A plain date season counts what
// it always did, minus rounds tagged to a league, so a league round never
// lands in two tables. "All time" (no season id) counts every round.
export function isLeague(season) {
  return !!season && Number(season.picked_only) === 1;
}

export function leagueIds(seasons) {
  return new Set((seasons || []).filter(isLeague).map(s => s.id));
}

export function countsIn(event, season, leagues = new Set()) {
  if (Number(event.season_counts ?? 1) === 0) return false;
  const tagged = event.season_id || null;
  if (isLeague(season)) {
    if (tagged !== season.id) return false;
  } else if (season && season.id && tagged && leagues.has(tagged)) {
    return false;
  }
  return inSeason(roundDate(event), season);
}

export function seasonView(bundles, season, opts = {}) {
  const leagues = opts.leagueIds || new Set();
  const counted = bundles.filter(b => countsIn(b.event, season, leagues));
  const rounds = counted.map(b => scoreRound(b, season)).filter(r => r.field > 0);
  return { rounds: [...rounds].reverse(), standings: buildStandings(rounds, season) };
}

// Points rule in plain words, for the public page.
export function describeRule(season) {
  const r = normalizeSeason(season);
  const parts = [];
  if (r.points_mode === 'place_table') {
    parts.push(`Places score ${r.points_table.join(', ')} points; last place scores 0.`);
  } else {
    parts.push('You score 1 point for every player or team you finish ahead of, and ½ for a tie. Last place scores 0.');
  }
  if (r.show_up_points > 0) parts.push(`Everyone who plays gets ${r.show_up_points} more.`);
  parts.push('Teammates each get the team\'s points. Double-points rounds count twice.');
  if (r.best_rounds > 0) parts.push(`Your best ${r.best_rounds} rounds count.`);
  return parts.join(' ');
}

// Validates season settings from the admin form.
const SEASON_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function cleanSeason(b = {}) {
  const name = String(b.name ?? '').trim().slice(0, 80);
  if (!name) return { error: 'Give the season a name' };
  const starts_on = b.starts_on ? String(b.starts_on).slice(0, 10) : null;
  const ends_on = b.ends_on ? String(b.ends_on).slice(0, 10) : null;
  if ((starts_on && !SEASON_DATE.test(starts_on)) || (ends_on && !SEASON_DATE.test(ends_on))) return { error: 'Dates must look like 2027-04-01' };
  if (starts_on && ends_on && ends_on < starts_on) return { error: 'The season ends before it starts' };
  const points_mode = b.points_mode === 'place_table' ? 'place_table' : 'beat_field';
  let table = b.points_table ?? b.points_table_json ?? [5, 3, 2, 1];
  if (typeof table === 'string') table = table.trim().startsWith('[') ? JSON.parse(table) : table.split(/[\s,]+/).filter(Boolean);
  table = (Array.isArray(table) ? table : []).map(Number).filter(n => Number.isFinite(n) && n >= 0).slice(0, 30);
  if (points_mode === 'place_table' && !table.length) return { error: 'Add points for at least first place' };
  const show_up_points = Math.max(0, Math.min(100, Number(b.show_up_points) || 0));
  const best_rounds = Math.max(0, Math.min(200, Math.floor(Number(b.best_rounds) || 0)));
  const is_public = b.is_public === undefined ? 1 : (b.is_public ? 1 : 0);
  const picked_only = b.picked_only ? 1 : 0;
  return { name, starts_on, ends_on, points_mode, points_table_json: JSON.stringify(table.length ? table : [5, 3, 2, 1]), show_up_points, best_rounds, is_public, picked_only };
}

