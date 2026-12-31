// FL-42: the 8 steps from a booking request to a live, paid customer.
// Stored on leads.onboarding_json as { key: { done, at } }. Keys are fixed;
// values are booleans and times only, never customer data.
// The how-to lines are the short form of docs/runbook.md.

import { MANAGE_URL } from './_areas.js';

export const ONBOARDING_STEPS = [
  { key: 'org', label: 'Organization made', how: 'Done by Approve and set up on this request (by hand: owner home, Create Organization).' },
  { key: 'organizer', label: 'Organizer added', how: 'Done by Approve and set up (by hand: Organization page, Organizers, add the email).' },
  { key: 'plan', label: 'Plan set', how: 'Done by Approve and set up (by hand: Organization page, Plan card).' },
  { key: 'access', label: 'Access allowed', how: 'Automatic: Access lets in anyone on an organization\'s Organizers list (FL-55b).' },
  { key: 'login_tested', label: 'Login tested', how: 'Open ' + MANAGE_URL.replace('https://', '') + ' in a private window as a spare organizer of this org, or confirm they signed in.' },
  { key: 'welcome_sent', label: 'Welcome sent', how: 'Sent by Approve when ticked there; otherwise Send welcome again, or the email link it offers.' },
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

// FL-42: tick the onboarding steps Approve just did, so the checklist on the
// booking request shows what is left (login test, invoice). Best effort:
// before migration 0034 there is no column and nothing is ticked.
export async function tickApproved(db, leadId, { access, welcome } = {}) {
  const steps = { org: true, organizer: true, plan: true };
  if (access && (access.added || access.already || access.automatic)) steps.access = true;
  if (welcome && welcome.sent) steps.welcome_sent = true;
  try {
    const row = await db.prepare('SELECT onboarding_json FROM leads WHERE id = ?').bind(leadId).first();
    const { next } = applyOnboarding(row?.onboarding_json ?? null, steps);
    await db.prepare('UPDATE leads SET onboarding_json = ? WHERE id = ?').bind(JSON.stringify(next), leadId).run();
    return next;
  } catch {
    return null;
  }
}
