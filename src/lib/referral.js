// FL-34: referral from our own "Live scoring by Fairways Live" links.
// The link carries ?ref=<org slug>&via=<lb|tv|recap|embed|grp>. The page it
// opens keeps it for this tab only (sessionStorage, no cookie, no localStorage),
// removes it from the address bar and sends it with a booking request.
// Pure helpers so tests can run them without a browser.

import { START_PATH } from './startLinks.js';

// FL-66: 'grp' is a group board's link; it opens the start page (FL-94).
export const VIA = ['lb', 'tv', 'recap', 'embed', 'grp'];
export const REF_KEY = 'fl-ref';
export const REF_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;

export function cleanRef(ref) {
  if (typeof ref !== 'string') return null;
  return SLUG_RE.test(ref) ? ref : null;
}

export function cleanVia(via) {
  return typeof via === 'string' && VIA.includes(via) ? via : null;
}

// Link to the home page (or, from a group's board, the start page) carrying the referral. Base is '' for same-site links
// and 'https://fairwayslive.com' for the embed (it runs on other sites).
export function referralHref(orgSlug, via, base = '') {
  const ref = cleanRef(orgSlug);
  const v = cleanVia(via);
  if (!ref || !v) return `${base}/`;
  if (v === 'grp') return `${base}${START_PATH}?ref=${encodeURIComponent(ref)}&via=grp`;
  return `${base}/?ref=${encodeURIComponent(ref)}&via=${v}`;
}

// Read ref/via from a URL search string. Returns { found, saved, rest }:
// saved is the clean { ref, via } (or null), rest is the search string with
// ref and via removed (other params such as plan kept).
export function parseReferral(search) {
  const params = new URLSearchParams(search || '');
  const found = params.has('ref') || params.has('via');
  const ref = cleanRef(params.get('ref'));
  const via = cleanVia(params.get('via'));
  params.delete('ref');
  params.delete('via');
  const qs = params.toString();
  return { found, saved: ref && via ? { ref, via } : null, rest: qs ? `?${qs}` : '' };
}

// Run once on a page's first load (src/App.jsx), before anything rewrites the
// address. storage and win are passed in for tests.
export function captureReferral(win = typeof window !== 'undefined' ? window : null, storage = safeSession(win), now = Date.now()) {
  if (!win) return null;
  const { found, saved, rest } = parseReferral(win.location.search);
  if (!found) return null;
  if (saved && storage) {
    try { storage.setItem(REF_KEY, JSON.stringify({ ...saved, at: now })); } catch { /* storage blocked */ }
  }
  try { win.history.replaceState(null, '', `${win.location.pathname}${rest}${win.location.hash || ''}`); } catch { /* ignore */ }
  return saved;
}

// The saved referral if it's under 24 hours old, else null.
export function readReferral(storage = safeSession(typeof window !== 'undefined' ? window : null), now = Date.now()) {
  if (!storage) return null;
  let v;
  try { v = JSON.parse(storage.getItem(REF_KEY) || 'null'); } catch { return null; }
  if (!v || typeof v !== 'object') return null;
  const ref = cleanRef(v.ref);
  const via = cleanVia(v.via);
  if (!ref || !via || typeof v.at !== 'number' || now - v.at > REF_MAX_AGE_MS || v.at > now + 60000) return null;
  return { ref, via };
}

function safeSession(win) {
  try { return win?.sessionStorage || null; } catch { return null; }
}
