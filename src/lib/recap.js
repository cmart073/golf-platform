// Results recap helpers (FL-5). Plain JS, no React, so they can be tested
// in Node.
import { positionLabels } from './leaderboard.js';
import { gameSections, boardPoints, gameText } from './gameView.js';
import { and, holesText } from './blankWords.js';

// How a board row is scored, the same way the live leaderboard ranks it.
export function rankScoreOf(rankBy) {
  if (byPoints(rankBy)) return (t) => boardPoints(rankBy, t);
  if (rankBy === 'net') return (t) => t.net_to_par;
  return (t) => t.to_par;
}

// Ranked by points, holes or skins won: most is best, and level teams share a place
// (no matching of cards).
export const byPoints = (rankBy) => !!rankBy && rankBy !== 'gross' && rankBy !== 'net';

// Standings with golf-style places (T2, T2, 4) for teams in server order.
export function standings(teams, { holes, rankBy }) {
  const list = Array.isArray(teams) ? teams : [];
  const labels = positionLabels(list, { holes, scoreOf: rankScoreOf(rankBy), cardOff: !byPoints(rankBy) });
  return list.map((team, i) => ({ team, place: labels[i].place, label: labels[i].label }));
}

// The total of a multi-day event that isn't total strokes.
export const totalText = (rankBy, total) => gameText(rankBy, { points: total, skins_won: total });
// The line under that total when somebody has no place in it, or ''.
export function missedNote(rows) {
  const day = rows.some((r) => r.missed), hole = rows.some((r) => r.short);
  return day || hole ? `No place: missed ${and([day && 'a day', hole && 'a score on a hole'].filter(Boolean))}. Total strokes need every ${hole ? 'hole' : 'round'}.` : '';
}
export const STOPPED = 'The round stopped early. Places go by score to par on the holes played.';
// The same for one round of stroke play, and that it was stopped early. teams:
// the board's rows.
export function noPlaceNote(teams) {
  const played = (teams || []).filter((t) => t.holes_completed > 0), out = played.filter((t) => t.missing);
  const early = played.length > 1 && played.some((t) => t.stopped) ? STOPPED : '';
  if (!out.length) return early;
  if (out.length === played.length) return 'Nobody has a score on every hole, so nobody has a place in stroke play.';
  const why = early || 'Stroke play needs a score on every hole.';
  if (out.length > 3) return `${out.length} have no place, because a hole has no score. ${why}`;
  return `${out.map((t) => `${t.team_name} has no place: no score on ${t.missing.length > 1 ? 'holes' : 'hole'} ${holesText(t.missing)}.`).join(' ')} ${why}`;
}

// Top three places for the podium. Ties keep their shared label, so a T2
// pair both show. Teams with no score yet are left off.
export function podium(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.filter((r) => r && r.place != null && r.place <= 3);
}

// The leader(s) of each side game, shown only when the organizer left side
// games on. Nassau has one line for each of its matches, and every press has
// its own. Stroke play is the main board, so it isn't repeated. A game ranked
// the same as the main board is skipped too, but its presses are not, and of a
// Nassau only the overall match is the main board. text: what to say beside the
// names, "halved" for a match of two that nobody won.
export function gameWinners(gameResults, { showSideGames = true, rankBy } = {}) {
  if (!showSideGames || !gameResults || typeof gameResults !== 'object') return [];
  const out = [];
  for (const { game, parts } of gameSections(gameResults)) {
    if (game === 'stroke_play') continue;
    for (const p of parts) {
      if (p.sided) { // between sides: the main one is at the top of the page
        if (game !== rankBy && p.line) out.push({ game, ...(p.label ? { part: p.label } : {}), line: p.line, winners: p.winners || (p.over ? p.rows.filter((r) => r.place === '1').map((r) => r.team_name) : []), text: p.line });
        continue;
      }
      if (game === rankBy && !p.press && (game !== 'nassau' || p.key === 'overall')) continue;
      const top = p.rows[0].score;
      if (top == null || top === 0) continue;
      const first = p.rows.filter((r) => r.score === top);
      const halved = ['nassau', 'match_play'].includes(game) && p.rows.length === 2 && first.length === 2;
      out.push({ game, ...(p.label ? { part: p.label } : {}), winners: first.map((r) => r.team_name), score: top, text: halved ? 'halved' : first[0].text });
    }
  }
  return out;
}

// Text that goes with the link in the phone's share sheet.
export function shareText(eventName) {
  const name = typeof eventName === 'string' && eventName.trim() ? eventName.trim() : 'the event';
  return `Final results for ${name}`;
}

// Public results address for an event.
export function resultsPath(orgSlug, eventSlug) {
  return `/o/${encodeURIComponent(orgSlug)}/e/${encodeURIComponent(eventSlug)}/results`;
}
