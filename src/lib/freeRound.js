// The Free round this device started or last scored (FL-13, FL-14). The
// scorecard link is the group's key; the group code is the way back on
// another device. Both are kept only in this browser.
export const SAVED_KEY = 'fl-free-round';

export function savedFreeRound() {
  try {
    const r = JSON.parse(localStorage.getItem(SAVED_KEY) || 'null');
    return r && typeof r.scorer_url === 'string' && /^\/match\/[A-Za-z0-9]+$/.test(r.scorer_url) ? r : null;
  } catch { return null; }
}

// Merges into what's saved, so a later save keeps the group code.
export function saveFreeRound(r) {
  try {
    const old = JSON.parse(localStorage.getItem(SAVED_KEY) || 'null') || {};
    const next = { ...old, ...r, saved_at: Date.now() };
    if (!next.group_code) delete next.group_code;
    localStorage.setItem(SAVED_KEY, JSON.stringify(next));
  } catch {}
}

// A pasted scorecard link (full address on this site, or just the path)
// becomes its /match/<token> path; anything else is null. Never another site.
export function parseScorecardLink(input, origin = typeof window === 'undefined' ? 'https://fairwayslive.com' : window.location.origin) {
  const text = String(input ?? '').trim();
  if (!text) return null;
  let path = text;
  if (/^[a-z][a-z0-9+.-]*:/i.test(text) || text.startsWith('//')) {
    try {
      const u = new URL(text, origin);
      if (u.origin !== origin && !/^https:\/\/(www\.)?fairwayslive\.com$/.test(u.origin)) return null;
      path = u.pathname;
    } catch { return null; }
  } else if (/^(www\.)?fairwayslive\.com\//i.test(text)) {
    path = text.slice(text.indexOf('/'));
  }
  const m = /^\/(match|score)\/([A-Za-z0-9]{16,64})\/?$/.exec(path);
  return m ? `/${m[1]}/${m[2]}` : null;
}
