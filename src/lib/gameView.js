// What a screen shows for each game: its parts, who is where and the text
// beside each name. One list for the scorecard, the leaderboard, the results
// page, the organizer's page and the printout (FL-108), so a part can't be on
// one of them and missing on another. Plain JS, tested in Node.
import { fmtToPar, matchPlayText, upText } from './format.js';
import { dayText, dayWords, matchWords, sideWords } from '../../functions/_partners.js';

export const GAME_NAMES = {
  stroke_play: 'Stroke Play', match_play: 'Match Play', skins: 'Skins', net_skins: 'Net Skins',
  stableford: 'Stableford', nassau: 'Nassau', wolf: 'Wolf', nine_points: 'Nine Points',
  bingo_bango_bongo: 'Bingo Bango Bongo', jeff_martin: 'Jeff Martin',
};
const ORDER = Object.keys(GAME_NAMES);
export const gameName = (k) => GAME_NAMES[k] || String(k).replaceAll('_', ' ');

export const PRESS_NAMES = {
  nassau_front: 'Front 9', nassau_back: 'Back 9', nassau_overall: 'Overall', match_play: 'Match Play', skins: 'Skins',
};
export const pressName = (game) => PRESS_NAMES[game] || String(game).replace(/_/g, ' ');

// The number a row is placed by, and its text.
export function gameScore(game, row) {
  if (game === 'stroke_play') return row.holes_scored ? (row.net_to_par ?? row.net_strokes) : null;
  if (game === 'skins' || game === 'net_skins') return row.skins_won ?? 0;
  return row.points ?? null;
}
export function gameText(game, row) {
  if (game === 'stroke_play') {
    if (!row.holes_scored) return 'No scores yet';
    // Older results without to-par fields fall back to the stroke total.
    if (row.net_to_par == null) return `${row.net_strokes} strokes`;
    if (row.missing) return `${gameText(game, { ...row, missing: null })}, ${row.holes_scored} of ${row.holes_scored + row.missing.length} holes`;
    return row.net_to_par !== row.gross_to_par ? `${fmtToPar(row.net_to_par)} net (${fmtToPar(row.gross_to_par)} gross)` : fmtToPar(row.net_to_par);
  }
  if (game === 'match_play' || game === 'nassau') return matchPlayText(row.points);
  if (game === 'skins' || game === 'net_skins') return `${row.skins_won} skin${row.skins_won === 1 ? '' : 's'}`;
  return `${row.points} pts`;
}

// The main table of a board: what a row is ranked by, its text and the head of
// its column, the same on the leaderboard, the TV, the embed, the results page
// and the organizer's page. rankBy: 'gross', 'net' or a game.
export function boardPoints(rankBy, t) {
  if (rankBy === 'jeff_martin') return t.jm_points ?? 0;
  if (rankBy === 'stableford') return t.sf_points ?? 0;
  if (rankBy === 'match_play') return t.mp_points ?? 0;
  return t.main_points ?? 0;
}
export function boardText(rankBy, t) {
  if (t.side_text) return t.side_text; // a match between sides
  if (rankBy === 'nassau') return t.main_up == null ? matchPlayText(t.main_points ?? 0) : upText(t.main_up);
  const v = boardPoints(rankBy, t);
  return gameText(rankBy, { points: v, skins_won: v });
}
export const boardHead = (rankBy) => (rankBy === 'match_play' || rankBy === 'nassau' ? 'Match' : rankBy === 'skins' || rankBy === 'net_skins' ? 'Skins' : 'Points');
// Is the score words ("2 up") and not a number?
export const inWords = (t) => t.main_up != null || !!t.side_text;
// The line above the table.
export function boardRule(rankBy, results) {
  if (results?.partners?.turns && rankBy === 'match_play') return `Ranked by matches won. Partners switch every ${results.partners.turns[0].holes.length} holes.`;
  if (results?.partners && (rankBy === 'match_play' || rankBy === 'nassau')) return 'Best ball of each side. Everyone\u2019s own score is beside it.';
  if (rankBy === 'match_play') return 'Ranked by holes won. A halved hole is half.';
  if (rankBy === 'nassau') return 'Ranked by the overall match of the Nassau.';
  if (rankBy === 'skins' || rankBy === 'net_skins') return `Ranked by ${rankBy === 'skins' ? '' : 'net '}skins won.`;
  return `Ranked by ${gameName(rankBy)} points.`;
}

// Places: level sides share one and show a T. No place before anyone scores,
// and none in stroke play with a hole missing once the round is finished.
function placed(game, list, anyScores) {
  const rows = (Array.isArray(list) ? list : []).filter((r) => r && r.team_id);
  const scores = rows.map((r) => (r.missing ? null : gameScore(game, r)));
  return rows.map((r, i) => {
    const same = scores.filter((s) => s === scores[i]).length > 1;
    const none = !anyScores || scores[i] == null;
    return { ...r, score: gameScore(game, r), text: !anyScores ? 'No scores yet' : game === 'nassau' && rows.length === 2 ? upText(r.points - rows[1 - i].points) : gameText(game, r), place: none ? '–' : `${same ? 'T' : ''}${scores.indexOf(scores[i]) + 1}` };
  });
}

// "holes 3 to 9", or "holes 12 to 18 and 1 to 9" in a round that started on
// another hole than the first.
export function holesText(p) {
  const list = p.holes || [];
  const turn = list.findIndex((h, i) => i && h < list[i - 1]);
  const run = (a, b) => (a === b ? `${a}` : `${a} to ${b}`);
  if (turn > 0) return `holes ${run(list[0], list[turn - 1])} and ${run(list[turn], list[list.length - 1])}`;
  return p.from_hole === p.to_hole ? `hole ${p.from_hole}` : `holes ${p.from_hole} to ${p.to_hole}`;
}

const pressPart = (game, p, anyScores) => ({
  key: `press-${p.game_type}-${p.pressed_by}-${p.from_hole}`, press: true,
  label: `Press by ${p.pressed_by_name}: ${game === 'nassau' ? `${pressName(p.game_type)}, ` : ''}${holesText(p)}`,
  rows: placed(game, p.results, anyScores),
});

// A match between sides (FAIR-79): one row for each side, the one ahead first.
// The text says how it stands, the same words on every screen. When partners
// switch each match has its own sides, so they are in its line.
function sidesPart(m, both, anyScores) {
  const sides = m.sides || both, turn = !!m.sides && !m.press;
  const rows = sides.map((s, i) => {
    const ahead = m.points[i] - m.points[1 - i], played = anyScores && m.played > 0 && m.text !== 'not played';
    return { team_id: s.ids.join('+'), team_name: s.name, points: m.points[i], side: i, score: played ? m.points[i] : null,
      text: !anyScores ? 'No scores yet' : sideWords(m, i), place: !played ? '–' : ahead > 0 ? '1' : ahead < 0 ? '2' : 'T1' };
  });
  const label = m.press ? `Press by ${sides[m.pressed_by].name}: ${m.game === 'nassau' ? `${pressName(m.game_type)}, ` : ''}${holesText(m)}` : turn ? holesText(m).replace(/^h/, 'H') : m.label;
  const words = matchWords(m, sides);
  const line = turn && words && (m.over ? m.winner == null : !m.up) ? `${sides[0].name} v ${sides[1].name}, ${words[0].toLowerCase()}${words.slice(1)}` : words;
  return { key: m.key, label, press: m.press, sided: true, over: m.over, line, rows: rows.sort((a, b) => b.points - a.points) };
}

// Partners who switch: how many of the three matches each golfer won.
function dayPart(partners, anyScores) {
  const { day, counted } = partners; const at = (d) => day.findIndex((x) => x.points === d.points) + 1;
  const rows = day.map((d) => ({ ...d, score: counted ? d.points : null, text: !anyScores ? 'No scores yet' : dayText(d), place: !counted ? '–' : `${day.filter((x) => x.points === d.points).length > 1 ? 'T' : ''}${at(d)}` }));
  // Stopped early: a match nobody began is "not played" and holds nothing up.
  const over = partners.matches.every((m) => m.over || m.press || m.text === 'not played');
  return { key: 'day', label: 'Matches won', press: false, sided: true, over, line: over ? dayWords(partners) : '', rows, winners: over && counted ? rows.filter((r) => r.points === day[0].points).map((r) => r.team_name) : [] };
}

// The matches of one game between sides, for the top of a board: [{ key, label,
// line, press, main }]. Empty without sides, and before anybody has a score.
// main: the one that says it. Partners who switch: the day once it's over, and
// until then the match they are in.
export function sideLines(results, game) {
  const p = results?.partners;
  const parts = (p?.matches || []).filter((m) => m.game === game).map((m) => sidesPart(m, p.sides, true)).filter((x) => x.line);
  if (!parts.length) return [];
  if (p.turns) { const day = dayPart(p, true); if (day.line) parts.unshift({ ...day, label: '' }); }
  const main = p.turns ? parts.find((x) => x.key === 'day') || [...parts].reverse().find((x) => !x.press) : parts.find((x) => x.key === 'overall') || parts[0];
  return parts.map((x) => ({ ...x, main: x === main }));
}

// [{ game, name, parts: [{ key, label, press, rows }] }] in one order on every
// screen. label is '' for a game with one part.
export function gameSections(results, { anyScores = true } = {}) {
  const r = results || {};
  const out = [];
  for (const game of [...ORDER, ...Object.keys(r).filter((k) => !ORDER.includes(k))]) {
    const data = r[game];
    if (!data || !GAME_NAMES[game]) continue;
    const parts = [];
    const sided = (r.partners?.matches || []).filter((m) => m.game === game);
    if (sided.length) parts.push(...(r.partners.turns ? [dayPart(r.partners, anyScores)] : []), ...sided.map((m) => sidesPart(m, r.partners.sides, anyScores)));
    else if (game === 'nassau') {
      for (const [k, label] of [['front', 'Front 9'], ['back', 'Back 9'], ['overall', 'Overall']]) {
        if (data[k]) parts.push({ key: k, label: data.front ? label : '', press: false, rows: placed(game, data[k], anyScores) });
      }
      for (const p of data.presses || []) parts.push(pressPart(game, p, anyScores));
    } else {
      parts.push({ key: 'all', label: '', press: false, rows: placed(game, game === 'wolf' ? data.standings : data, anyScores) });
      for (const p of r[`${game}_presses`] || []) parts.push(pressPart(game, p, anyScores));
    }
    const shown = parts.filter((p) => p.rows.length);
    if (shown.length) out.push({ game, name: gameName(game), parts: shown });
  }
  return out;
}
