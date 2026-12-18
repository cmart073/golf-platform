// Birdie and eagle highlights for the TV ticker and the public leaderboard
// (FL-9). Built from the hole_scores rows the leaderboard already loads, so
// nothing new leaves the database. Kept free of D1 so it can be unit-tested
// in plain Node.
//
// Highlights use gross team strokes against par, which is what players call
// a birdie, even when the board ranks by net.

export const HIGHLIGHT_WINDOW_MIN = 60;
export const HIGHLIGHT_MAX = 8;

const RANK = { ace: 4, albatross: 3, eagle: 2, birdie: 1 };

// Kind of highlight for a score, or null for par or worse / no par.
export function highlightKind(strokes, par) {
  const s = Number(strokes);
  const p = Number(par);
  if (!Number.isInteger(s) || !Number.isInteger(p) || s < 1 || p < 1) return null;
  if (s === 1) return 'ace';
  const diff = s - p;
  if (diff <= -3) return 'albatross';
  if (diff === -2) return 'eagle';
  if (diff === -1) return 'birdie';
  return null;
}

// D1 datetime('now') text ("2026-12-17 18:04:11") or ISO; read as UTC.
function toMs(at) {
  if (!at) return NaN;
  const s = String(at);
  const iso = /[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s.replace(' ', 'T') + 'Z';
  return Date.parse(iso);
}

// scores: [{ team_id, hole_number, strokes, updated_at }]
// parMap: { hole: par }; teamsById: { id: team_name }
// holeSponsors: { hole: { name, logo_url, link_url } } (already plan-gated)
// opts: { now (ms), completed, windowMin, max }
export function buildHighlights(scores, parMap, teamsById, holeSponsors, opts = {}) {
  const nowMs = Number.isFinite(opts.now) ? opts.now : Date.now();
  const windowMin = Number.isFinite(opts.windowMin) ? opts.windowMin : HIGHLIGHT_WINDOW_MIN;
  const max = Number.isFinite(opts.max) ? opts.max : HIGHLIGHT_MAX;
  const completed = !!opts.completed;
  const seen = new Set();
  const out = [];
  for (const s of scores || []) {
    if (!s) continue;
    const hole = Number(s.hole_number);
    const kind = highlightKind(s.strokes, parMap ? parMap[hole] : undefined);
    if (!kind) continue;
    const key = `${s.team_id}:${hole}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const teamName = teamsById ? teamsById[s.team_id] : undefined;
    if (typeof teamName !== 'string' || !teamName) continue;
    const ms = toMs(s.updated_at);
    if (!completed && !(Number.isFinite(ms) && nowMs - ms <= windowMin * 60000)) continue;
    const sp = holeSponsors ? holeSponsors[hole] : null;
    const spLogo = sp && typeof sp.logo_url === 'string' && sp.logo_url.startsWith('https://') ? sp.logo_url : null;
    const spName = sp && typeof sp.name === 'string' && sp.name ? sp.name : null;
    out.push({
      kind,
      team_name: teamName,
      hole,
      strokes: Number(s.strokes),
      par: Number(parMap[hole]),
      at: s.updated_at || null,
      _ms: Number.isFinite(ms) ? ms : 0,
      sponsor: spName || spLogo ? { name: spName, logo_url: spLogo } : null,
    });
  }
  if (completed) {
    // Top moments: best first, then newest.
    out.sort((a, b) => (RANK[b.kind] - RANK[a.kind]) || (b._ms - a._ms));
  } else {
    out.sort((a, b) => b._ms - a._ms);
  }
  return out.slice(0, Math.max(0, max)).map(({ _ms, ...h }) => h);
}

// The words shown for one highlight. Plain text only.
export function highlightText(h) {
  if (!h) return '';
  const who = h.team_name;
  if (h.kind === 'ace') return `Hole in one! ${who} on hole ${h.hole}`;
  if (h.kind === 'albatross') return `Albatross! ${who} on hole ${h.hole}`;
  if (h.kind === 'eagle') return `Eagle! ${who} on hole ${h.hole}`;
  return `Birdie: ${who} on hole ${h.hole}`;
}
