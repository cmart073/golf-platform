// Helpers for the printable QR signs page (QRPack.jsx). Kept free of React
// so they can be unit-tested in plain Node.

// Team players: players_json may hold strings or { name } objects, or be
// missing or broken. Always returns an array of non-empty name strings.
export function parsePlayers(json) {
  if (json == null || json === '') return [];
  let list;
  try {
    list = typeof json === 'string' ? JSON.parse(json) : json;
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  return list
    .map((p) => (typeof p === 'string' ? p : (p && typeof p.name === 'string' ? p.name : '')))
    .map((s) => s.trim())
    .filter(Boolean);
}

// Cart order: by starting hole (teams with none go last), then team name.
// Returns a new array; the input is not changed.
export function sortTeamsForSigns(teams) {
  if (!Array.isArray(teams)) return [];
  return [...teams].sort((a, b) => {
    const ha = Number.isInteger(a?.starting_hole) ? a.starting_hole : Infinity;
    const hb = Number.isInteger(b?.starting_hole) ? b.starting_hole : Infinity;
    if (ha !== hb) return ha < hb ? -1 : 1;
    return String(a?.team_name || '').localeCompare(String(b?.team_name || ''), undefined, { sensitivity: 'base' });
  });
}

// Public leaderboard address for the clubhouse sign, or null when the event
// has no organization or slug yet.
export function leaderboardUrl(origin, org, event) {
  if (!org || !org.slug || !event || !event.slug) return null;
  return `${origin || ''}/o/${encodeURIComponent(org.slug)}/e/${encodeURIComponent(event.slug)}/leaderboard`;
}

// Event-wide sponsors only (FL-1 adds hole_number; rows without it, or with
// it null, are event-wide). Only https logos are shown.
export function eventWideSponsors(sponsors) {
  if (!Array.isArray(sponsors)) return [];
  return sponsors.filter((s) => s && s.hole_number == null && typeof s.logo_url === 'string' && s.logo_url.startsWith('https://'));
}
