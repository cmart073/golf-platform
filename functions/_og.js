// FL-66: link previews for public leaderboards and results pages.
//
// A texted leaderboard link used to preview as the home page's outing ad.
// These helpers set og:title to what the public page itself shows (the
// event name, or for a small group round the player names in their public
// form) and a neutral description. Kept free of D1 for unit tests.

import { GROUP_PLAN_IDS } from './_season.js';
import { applyName, nameMode } from './_names.js';
import { freeStatus } from './_free_retention.js';

export const OG_DESCRIPTION = 'Live scores on Fairways Live';
const MAX = 90;

function clean(s) {
  return String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
}

function cap(s) {
  return s.length > MAX ? `${s.slice(0, MAX - 1).trim()}\u2026` : s;
}

// { groupPlan, nameDisplay, eventName, status, teamNames, results }
// -> { title, description }
export function ogFor({ groupPlan, nameDisplay, eventName, status, teamNames = [], results = false }) {
  const name = clean(eventName) || 'Live golf scores';
  const group = GROUP_PLAN_IDS.includes(groupPlan);
  const state = results || status === 'completed' ? 'final' : status === 'live' ? 'live' : '';
  let title = name;
  // Group rounds of 2 to 4 sides: the names as the public board shows them
  // (always short on Free). Outings and bigger groups: the event name only.
  if (group && teamNames.length >= 2 && teamNames.length <= 4) {
    const mode = nameMode(groupPlan, nameDisplay);
    const names = teamNames.map((n) => clean(applyName(mode, n))).filter(Boolean);
    if (names.length >= 2) title = names.join(' vs ');
  }
  if (results) title = `${title}: results`;
  else if (state) title = `${title}, ${state}`;
  return { title: cap(title), description: OG_DESCRIPTION };
}

// HTML attribute escaping for anything we write into a tag ourselves.
export function escapeAttr(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Reads what the preview needs. Returns null when there is nothing safe to
// show (no such page, or an expired Free round), so the default tags stay.
export async function loadOg(db, orgSlug, eventSlug, { results = false, freeStatus = null } = {}) {
  const org = await db.prepare('SELECT id, group_plan FROM organizations WHERE slug = ?').bind(orgSlug).first();
  if (!org) return null;
  const event = await db.prepare('SELECT id, name, status, name_display, leaderboard_visible FROM events WHERE org_id = ? AND slug = ?')
    .bind(org.id, eventSlug).first();
  if (!event) return null;
  if (org.group_plan === 'group_free' && freeStatus) {
    const fs = await freeStatus(db, event);
    if (fs.free && fs.expired) return null;
  }
  let teamNames = [];
  if (Number(event.leaderboard_visible) !== 0 && GROUP_PLAN_IDS.includes(org.group_plan)) {
    const { results: rows } = await db.prepare('SELECT team_name FROM teams WHERE event_id = ? ORDER BY created_at LIMIT 5').bind(event.id).all();
    teamNames = (rows || []).map((r) => r.team_name);
  }
  return ogFor({ groupPlan: org.group_plan, nameDisplay: event.name_display, eventName: event.name, status: event.status, teamNames, results });
}

// Rewrites the served index.html for one public page. Only HTML is touched.
export async function withOg(context, { results = false } = {}) {
  const res = await context.next();
  const type = res.headers.get('Content-Type') || '';
  if (!res.ok || !type.includes('text/html')) return res;
  let og = null;
  try {
    og = await loadOg(context.env.DB, context.params.orgSlug, context.params.eventSlug, { results, freeStatus });
  } catch { og = null; }
  if (!og) return res;
  const url = new URL(context.request.url);
  const pageUrl = `${url.origin}${url.pathname}`;
  const set = (value) => ({ element(el) { el.setAttribute('content', value); } });
  return new HTMLRewriter()
    .on('meta[property="og:title"]', set(og.title))
    .on('meta[property="og:description"]', set(og.description))
    .on('meta[property="og:url"]', set(pageUrl))
    .on('meta[name="twitter:title"]', set(og.title))
    .on('meta[name="twitter:description"]', set(og.description))
    .transform(res);
}
