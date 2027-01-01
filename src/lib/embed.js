// Leaderboard embed helpers (FL-20). Plain JS, no React, so they can be
// tested in Node.
import { standings } from './recap.js';
import { fmtToPar, matchPlayText } from './format.js';

const SLUG = /^[a-z0-9][a-z0-9-]{0,80}$/;

// The one path that other websites may put in a frame.
export function embedPath(orgSlug, eventSlug) {
  if (!SLUG.test(orgSlug || '') || !SLUG.test(eventSlug || '')) return null;
  return `/embed/o/${orgSlug}/e/${eventSlug}`;
}

// The snippet an organizer pastes into their own site.
export function embedSnippet(origin, orgSlug, eventSlug) {
  const p = embedPath(orgSlug, eventSlug);
  if (!p || !/^https?:\/\/[a-z0-9.:-]+$/i.test(origin || '')) return '';
  return `<iframe src="${origin}${p}" title="Live leaderboard" width="100%" height="600" style="border:0" loading="lazy"></iframe>`;
}

// Score cell, ranked the same way as the live leaderboard.
export function embedScore(team, rankBy) {
  if (!team || !team.holes_completed) return '–';
  if (rankBy === 'jeff_martin') return `${team.jm_points ?? 0} pts`;
  if (rankBy === 'stableford') return `${team.sf_points ?? 0} pts`;
  if (rankBy === 'match_play') return matchPlayText(team.mp_points ?? 0);
  if (rankBy === 'net' && team.net_to_par != null) return fmtToPar(team.net_to_par);
  return fmtToPar(team.to_par);
}

export function embedThru(team, holes) {
  const n = team?.holes_completed || 0;
  if (n === 0) return '–';
  if (holes && n >= holes) return 'F';
  return String(n);
}

// Rows for the embed table. A hidden board gives none.
export function embedRows(data) {
  if (!data || data.hidden || !data.event) return [];
  const ev = data.event;
  const enabled = ev.enabled_games || [];
  const rankBy = ev.rank_by || (enabled.includes('jeff_martin') ? 'jeff_martin' : 'gross');
  return standings(data.teams || [], { holes: ev.holes, rankBy }).map((r) => ({
    pos: r.label,
    name: String(r.team?.team_name || r.team?.name || 'Team'),
    score: embedScore(r.team, rankBy),
    thru: embedThru(r.team, ev.holes),
  }));
}

// Live events refresh every 30 s; finished ones every 5 minutes.
export function embedPollMs(data) {
  return data?.event?.status === 'completed' ? 5 * 60 * 1000 : 30000;
}
