// FL-99: a group code or a pasted scorecard link -> where to go. Used by the
// log in page and the not found page. Answers { to }, { noRound } or { error }.
import { api } from '../api';
import { parseScorecardLink, saveFreeRound } from './freeRound';

export async function findRound(code) {
  const link = parseScorecardLink(code);
  if (link) return { to: link };
  if (!code.trim()) return { error: 'Type your group code, or paste your scorecard link.' };
  try {
    const r = await api.groupLogin(code);
    if (!r.scorer_url) return { noRound: { group: r.group, season_url: r.season_url } };
    // FL-86: this phone may have played with another group before; its
    // code, names and board must not show on this one's card.
    saveFreeRound({ scorer_url: r.scorer_url, season_url: r.season_url, group: r.group, group_code: code.trim(), leaderboard_url: undefined, players: undefined });
    return { to: r.scorer_url };
  } catch (ex) {
    return { error: ex.message || "We couldn't find that code." };
  }
}
