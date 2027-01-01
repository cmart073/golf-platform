// Results recap helpers (FL-5). Plain JS, no React, so they can be tested
// in Node.
import { positionLabels } from './leaderboard.js';
import { gameSections } from './gameView.js';

// How a board row is scored, the same way the live leaderboard ranks it.
export function rankScoreOf(rankBy) {
  if (rankBy === 'jeff_martin') return (t) => t.jm_points ?? 0;
  if (rankBy === 'stableford') return (t) => t.sf_points ?? 0;
  if (rankBy === 'match_play') return (t) => t.mp_points ?? 0;
  if (rankBy === 'net') return (t) => t.net_to_par;
  return (t) => t.to_par;
}

// Ranked by points or holes won: most is best, and level teams share a place
// (no matching of cards).
export const byPoints = (rankBy) => ['jeff_martin', 'stableford', 'match_play'].includes(rankBy);

// Standings with golf-style places (T2, T2, 4) for teams in server order.
export function standings(teams, { holes, rankBy }) {
  const list = Array.isArray(teams) ? teams : [];
  const labels = positionLabels(list, { holes, scoreOf: rankScoreOf(rankBy), cardOff: !byPoints(rankBy) });
  return list.map((team, i) => ({ team, place: labels[i].place, label: labels[i].label }));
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
// the same as the main board is skipped too, but its presses are not.
export function gameWinners(gameResults, { showSideGames = true, rankBy } = {}) {
  if (!showSideGames || !gameResults || typeof gameResults !== 'object') return [];
  const out = [];
  for (const { game, parts } of gameSections(gameResults)) {
    if (game === 'stroke_play') continue;
    for (const p of parts) {
      if (game === rankBy && !p.press) continue;
      const top = p.rows[0].score;
      if (top == null || top === 0) continue;
      const winners = p.rows.filter((r) => r.score === top).map((r) => r.team_name);
      out.push({ game, ...(p.label ? { part: p.label } : {}), winners, score: top });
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
