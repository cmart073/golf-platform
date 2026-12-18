// Name display on public pages (FL-30). Names stay stored in full; public
// replies shorten them on the server, so a full name never leaves in a
// public reply when the short form is on. Kept free of D1 for unit tests.
//
//   'Mary Ann Smith'      -> 'Mary S.'
//   'Mike Jones & Dave'   -> 'Mike J. & Dave'
//   'Smith/Jones'         -> 'Smith/Jones' (single words stay)

export const NAME_MODES = ['full', 'short'];
const MAX_LEN = 80;
const SUFFIX = /^(jr|sr|ii|iii|iv|v)\.?$/i;
const SPLIT = /(\s*(?:&|\/|,|\+|\band\b)\s*)/i;

function shortOne(part) {
  const words = String(part).trim().split(/\s+/).filter(Boolean);
  while (words.length > 2 && SUFFIX.test(words[words.length - 1])) words.pop();
  if (words.length < 2) return words.join(' ');
  const last = words[words.length - 1].replace(/^[^\p{L}\p{N}]+/u, '');
  if (!last) return words[0];
  return `${words[0]} ${last[0].toUpperCase()}.`;
}

export function shortName(name) {
  const s = String(name ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return s;
  const out = s.split(SPLIT).map((piece, i) => (i % 2 === 1 ? piece : shortOne(piece))).join('');
  return out.slice(0, MAX_LEN);
}

// Free group rounds always short; otherwise the event's own setting.
export function nameMode(groupPlan, nameDisplay) {
  if (groupPlan === 'group_free') return 'short';
  return nameDisplay === 'short' ? 'short' : 'full';
}

export function applyName(mode, name) {
  return mode === 'short' ? shortName(name) : name;
}

export function cleanNameDisplay(v) {
  return NAME_MODES.includes(v) ? v : null;
}

// Season view (from _season.js seasonView) with every name shortened and
// player keys (which are lower-cased full names) swapped for opaque ones.
export function shortenSeasonView(view) {
  const keys = new Map();
  const k = (key) => {
    if (!keys.has(key)) keys.set(key, `p${keys.size + 1}`);
    return keys.get(key);
  };
  const standings = (view.standings || []).map((p) => ({
    ...p,
    key: k(p.key),
    name: shortName(p.name),
    history: (p.history || []).map((h) => ({ ...h, team_name: shortName(h.team_name), partners: (h.partners || []).map(shortName) })),
    rivals: (p.rivals || []).map((r) => ({ ...r, key: k(r.key), name: shortName(r.name) })),
    partners: (p.partners || []).map((r) => ({ ...r, key: k(r.key), name: shortName(r.name) })),
  }));
  const rounds = (view.rounds || []).map((r) => ({
    ...r,
    entries: (r.entries || []).map((e) => ({
      ...e,
      team_name: shortName(e.team_name),
      players: (e.players || []).map((pl) => ({ ...pl, key: k(pl.key), name: shortName(pl.name) })),
    })),
  }));
  return { ...view, standings, rounds };
}
