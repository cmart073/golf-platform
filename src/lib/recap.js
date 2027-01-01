// Results recap helpers (FL-5). Plain JS, no React, so they can be tested
// in Node.
import { positionLabels } from './leaderboard.js';

// How a board row is scored, the same way the live leaderboard ranks it.
export function rankScoreOf(rankBy) {
  if (rankBy === 'jeff_martin') return (t) => t.jm_points ?? 0;
  if (rankBy === 'stableford') return (t) => t.sf_points ?? 0;
  if (rankBy === 'net') return (t) => t.net_to_par;
  return (t) => t.to_par;
}

// Standings with golf-style places (T2, T2, 4) for teams in server order.
export function standings(teams, { holes, rankBy }) {
  const list = Array.isArray(teams) ? teams : [];
  const byPoints = rankBy === 'jeff_martin' || rankBy === 'stableford';
  const labels = positionLabels(list, { holes, scoreOf: rankScoreOf(rankBy), cardOff: !byPoints });
  return list.map((team, i) => ({ team, place: labels[i].place, label: labels[i].label }));
}

// Top three places for the podium. Ties keep their shared label, so a T2
// pair both show. Teams with no score yet are left off.
export function podium(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.filter((r) => r && r.place != null && r.place <= 3);
}

function winnerRows(game, data) {
  if (game === 'nassau') return Array.isArray(data?.overall) ? data.overall : [];
  if (game === 'wolf') return Array.isArray(data?.standings) ? data.standings : [];
  if (!Array.isArray(data)) return [];
  return data.filter((r) => r && r.team_id);
}

function gameScore(game, row) {
  if (game === 'stroke_play') return row.holes_scored ? (row.net_to_par ?? row.net_strokes) : null;
  if (game === 'skins' || game === 'net_skins') return row.skins_won ?? 0;
  return row.points ?? null;
}

// The leader(s) of each side game, shown only when the organizer left side
// games on. Stroke play is the main board, so it isn't repeated. A game
// ranked the same as the main board is skipped too.
export function gameWinners(gameResults, { showSideGames = true, rankBy } = {}) {
  if (!showSideGames || !gameResults || typeof gameResults !== 'object') return [];
  const out = [];
  for (const [game, data] of Object.entries(gameResults)) {
    if (game === 'stroke_play') continue;
    if (game === 'stableford' && rankBy === 'stableford') continue;
    if (game === 'jeff_martin' && rankBy === 'jeff_martin') continue;
    const rows = winnerRows(game, data);
    if (rows.length === 0) continue;
    const top = gameScore(game, rows[0]);
    if (top == null || top === 0) continue;
    const winners = rows.filter((r) => gameScore(game, r) === top).map((r) => r.team_name);
    out.push({ game, winners, score: top });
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
