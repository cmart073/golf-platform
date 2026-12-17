// Roster fill-in links (FL-6), shared by the admin card and tests.

export function rosterUrl(origin, token) {
  return `${origin}/roster/${token}`;
}

export function teamNames(team) {
  return Array.isArray(team?.players) ? team.players.filter((p) => String(p || '').trim()) : [];
}

// Same rule as functions/_roster.js isIncomplete: fewer names than the
// planned team size, or none at all when no team size was set.
export function missingNames(event, team) {
  const have = teamNames(team).length;
  const size = Number(event?.team_size);
  if (Number.isInteger(size) && size >= 1) return have < Math.min(size, 8);
  return have === 0;
}

export function hasScores(team) {
  return !!team?.scores && Object.keys(team.scores).length > 0;
}

// One line per team, ready to paste into a text or an email.
export function copyAllText(origin, links) {
  return links.map((l) => `${l.team_name}: ${rosterUrl(origin, l.roster_token)}`).join('\n');
}
