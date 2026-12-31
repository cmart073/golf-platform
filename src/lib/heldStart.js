// FL-77: a paid group's one-time play-now link, kept in this tab only
// (sessionStorage), so a refresh, Back or a reload before the first round
// still shows the start form. Cleared once the group starts (or the server
// says the link was used). Never localStorage: a shared computer doesn't
// keep it after the tab closes, and it expires after a day anyway.
export const HELD_KEY = 'fl-held-start';
export const HELD_MAX_MS = 24 * 3600 * 1000;
const PLANS = ['foursome', 'crew', 'trip'];
// FL-94: booking and starting are two pages now. A browser that refuses to
// store anything still gets from one to the other on this copy.
let memory = null;

function store(storage) {
  if (storage) return storage;
  try { return typeof window === 'undefined' ? null : window.sessionStorage; } catch { return null; }
}

// { token, plan, name, until } or null.
export function cleanHeldStart(v, nowMs = Date.now()) {
  if (!v || typeof v !== 'object') return null;
  if (typeof v.token !== 'string' || !/^[A-Za-z0-9]{32}$/.test(v.token)) return null;
  const until = Number(v.until);
  if (!Number.isFinite(until) || until <= nowMs || until > nowMs + HELD_MAX_MS) return null;
  const plan = PLANS.includes(v.plan) ? v.plan : null;
  const name = typeof v.name === 'string' ? v.name.slice(0, 40) : null;
  return { token: v.token, plan, name, until };
}

export function saveHeldStart({ token, plan, name }, storage = null, nowMs = Date.now()) {
  const s = store(storage);
  const v = cleanHeldStart({ token, plan, name, until: nowMs + HELD_MAX_MS }, nowMs);
  if (!storage) memory = v;
  if (!s || !v) return;
  try { s.setItem(HELD_KEY, JSON.stringify(v)); } catch {}
}

export function readHeldStart(storage = null, nowMs = Date.now()) {
  const s = store(storage);
  const kept = storage ? null : cleanHeldStart(memory, nowMs);
  if (!s) return kept;
  try {
    const v = cleanHeldStart(JSON.parse(s.getItem(HELD_KEY) || 'null'), nowMs);
    if (!v) s.removeItem(HELD_KEY);
    return v || kept;
  } catch {
    try { s.removeItem(HELD_KEY); } catch {}
    return kept;
  }
}

export function clearHeldStart(storage = null) {
  const s = store(storage);
  if (!storage) memory = null;
  try { s?.removeItem(HELD_KEY); } catch {}
}
