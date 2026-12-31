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

// FL-18: paid group scorecard links this device has opened, by group slug,
// so the group's season page can offer Rematch on its finished rounds only
// on a phone that already holds the group's key. Kept only in this browser.
export const GROUP_KEY = 'fl-group-scorers';

export function orgSlugFromLinks(links) {
  const m = /^\/o\/([a-z0-9-]+)\//.exec(links?.season_url || links?.leaderboard_url || '');
  return m ? m[1] : null;
}

export function saveGroupScorer(orgSlug, scorerUrl) {
  if (!orgSlug || !/^\/match\/[A-Za-z0-9]{16,64}$/.test(scorerUrl || '')) return;
  try {
    const all = JSON.parse(localStorage.getItem(GROUP_KEY) || '{}') || {};
    all[orgSlug] = scorerUrl;
    localStorage.setItem(GROUP_KEY, JSON.stringify(all));
  } catch {}
}

// This device's scorecard key for a group: a paid group's saved link, or
// the Free round this device started for that group.
export function groupScorerToken(orgSlug) {
  try {
    const all = JSON.parse(localStorage.getItem(GROUP_KEY) || '{}') || {};
    const m = /^\/match\/([A-Za-z0-9]{16,64})$/.exec(all[orgSlug] || '');
    if (m) return m[1];
  } catch {}
  const saved = savedFreeRound();
  if (saved && saved.season_url === `/o/${orgSlug}/season`) {
    const m = /^\/match\/([A-Za-z0-9]{16,64})$/.exec(saved.scorer_url || '');
    if (m) return m[1];
  }
  return null;
}
