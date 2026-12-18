// FL-42: the 8 steps from a booking request to a live, paid customer.
// Stored on leads.onboarding_json as { key: { done, at } }. Keys are fixed;
// values are booleans and times only, never customer data.
// The how-to lines are the short form of docs/runbook.md.

export const ONBOARDING_STEPS = [
  { key: 'org', label: 'Organization made', how: 'Admin home: Create Organization with the club or event name.' },
  { key: 'organizer', label: 'Organizer added', how: 'Organization page: Organizers, add the email from this request.' },
  { key: 'plan', label: 'Plan set', how: 'Organization page: Plan card, pick the plan they booked.' },
  { key: 'access', label: 'Access allowed', how: 'Cloudflare Zero Trust: add the email to the Organizers Access group.' },
  { key: 'login_tested', label: 'Login tested', how: 'Open /admin in a private window with a spare email first, then confirm theirs signs in.' },
  { key: 'welcome_sent', label: 'Welcome sent', how: 'Welcome note from chris@fairwayslive.com with the login link and how to reach you on event day.' },
  { key: 'invoice_sent', label: 'Invoice sent', how: 'Invoice template from the runbook, due in 14 days, Terms line included.' },
  { key: 'invoice_paid', label: 'Invoice paid', how: 'Zelle, Venmo business or check received.' },
];

export const ONBOARDING_KEYS = ONBOARDING_STEPS.map((s) => s.key);

// Never throws: bad or empty JSON reads as no steps done.
export function parseOnboarding(raw) {
  let obj = {};
  try { obj = raw ? JSON.parse(raw) : {}; } catch { obj = {}; }
  const out = {};
  for (const k of ONBOARDING_KEYS) {
    const v = obj && typeof obj === 'object' ? obj[k] : null;
    out[k] = v && v.done === true ? { done: true, at: typeof v.at === 'string' ? v.at : null } : { done: false, at: null };
  }
  return out;
}

export function onboardingCount(ob) {
  return ONBOARDING_KEYS.filter((k) => ob?.[k]?.done).length;
}

// Validates a PATCH body's onboarding object: known keys, booleans only.
// Returns { error } or { next } (the merged state to store).
export function applyOnboarding(currentRaw, patch, now = new Date().toISOString()) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return { error: 'onboarding must be an object of step: true|false' };
  const keys = Object.keys(patch);
  if (!keys.length) return { error: 'onboarding is empty' };
  for (const k of keys) {
    if (!ONBOARDING_KEYS.includes(k)) return { error: `Unknown onboarding step: ${k}` };
    if (typeof patch[k] !== 'boolean') return { error: `Onboarding step ${k} must be true or false` };
  }
  const next = parseOnboarding(currentRaw);
  for (const k of keys) next[k] = patch[k] ? { done: true, at: next[k].done ? next[k].at : now } : { done: false, at: null };
  return { next };
}
