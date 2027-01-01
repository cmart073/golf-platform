// FL-99, FL-101: a group code or a pasted scorecard link -> where to go. Used
// by the log in page and the not found page. Answers { to, state }, { noRound }
// or { error }. A code opens the group's page; one with no round behind it yet
// starts the first. state goes along to "start a round" (GroupFirst).
import { api } from '../api';
import { parseScorecardLink, saveFreeRound } from './freeRound';

export async function findRound(code) {
  const link = parseScorecardLink(code);
  if (link) return { to: link };
  if (!code.trim()) return { error: 'Type your group code, or paste your scorecard link.' };
  try {
    const tidy = code.trim().toLowerCase().replace(/[\s_]+/g, '-'); // kept the way it was handed out
    const r = await api.groupLogin(code);
    if (!r.scorer_url) {
      const next = r.can_start ? { to: '/group/new', state: { code: tidy, group: r.group, slug: r.season_url?.split('/')[2], start: r.start } } : null;
      if (next && !r.ended) return next;
      return { noRound: { group: r.group, season_url: r.season_url, ended: r.ended, next } };
    }
    // FL-86: this phone may have played with another group before; its
    // code, names and board must not show on this one's card.
    saveFreeRound({ scorer_url: r.scorer_url, season_url: r.season_url, group: r.group, group_code: tidy, leaderboard_url: undefined, players: undefined });
    return { to: r.scorer_url.replace('/match/', '/group/') };
  } catch (ex) {
    return { error: ex.status ? ex.message : 'No signal. Try again in a moment.' };
  }
}

export const noRoundWords = (n) => `Found ${n.group || 'your group'}. ${n.next ? 'Your organizer has ended the links of your last round. You can start the next one.'
  : n.ended ? "Your organizer has ended the links. Ask them for today's scorecard link."
    : "There's no group scorecard open right now. Ask your organizer for today's scorecard link."}`;

// Loads the page afresh, with what "start a round" needs: the not found page
// can stand where the app has no pages of its own.
export function loadFresh({ to, state }) {
  if (!state) { window.location.assign(to); return; }
  window.history.pushState({ usr: state, key: 'start', idx: 0 }, '', to);
  window.location.reload();
}
