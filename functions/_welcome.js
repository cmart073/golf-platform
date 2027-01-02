// FL-55: Chris approves a paid booking, the site sets up the customer's
// account and emails them a plain-text welcome.
//
// Sending: Pages builds refuse send_email bindings, so the welcome goes
// through the "fairways-mail" Worker (service binding MAIL_WORKER), path
// /welcome. That Worker holds a second send_email binding, CUSTOMER_MAIL,
// on Cloudflare Email Sending (fairwayslive.com is an onboarded sending
// domain; the account is on Workers Paid, which can send to any address and
// includes 3,000 emails a month). The binding may only send from
// welcome@fairwayslive.com. Replies go to chris@fairwayslive.com.
//
// Only the owner's Approve (and Send again) call this, and only to the
// lead's own address. Nothing here is reachable from a public route.
//
// Access: when CF_ACCESS_TOKEN (secret), CF_ACCOUNT_ID and
// ACCESS_ORGANIZERS_GROUP_ID are all set, the organizer email is added to
// the Access group "Organizers" so the one-time-code sign-in works at once.
// Without them (the normal case) nothing is needed: the Access policy
// "Organizers" asks /api/access/evaluate, which lets in anyone in org_members
// (FL-55b, functions/_access_eval.js), so the org member Approve adds is enough.

import { GROUP_PLANS } from './_season.js';
import { isLiveHost, MANAGE_URL } from './_areas.js';
import { FOUNDING, nonprofitPrice } from './_pricing.js';

export const WELCOME_FROM = 'welcome@fairwayslive.com';
export const WELCOME_FROM_NAME = 'Fairways Live';
export const REPLY_TO = 'chris@fairwayslive.com';
export const SIGN_IN_URL = MANAGE_URL;

// Booking form plan label -> what the account gets. The nonprofit and
// founding prices come from _pricing.js.
const PACKAGES = {
  'Group: Foursome': { plan: 'foursome', price: 29, kind: 'group', name: 'Foursome' },
  'Group: Crew': { plan: 'crew', price: 79, kind: 'group', name: 'Crew' },
  'Group: League': { plan: 'league', price: 149, kind: 'group', name: 'League' },
  'Trip pass': { plan: 'trip', price: 99, kind: 'group', name: 'Trip pass' },
  'Outing': { plan: 'outing', price: 299, kind: 'outing', name: 'Outing' },
  'Outing + On-site': { plan: 'outing_onsite', price: 499, kind: 'outing', name: 'Outing + On-site' },
  'Course Season': { plan: 'course_season', price: FOUNDING.standard, founding: FOUNDING.price, kind: 'season', name: 'Course Season' },
};
export const FOUNDING_UNTIL = FOUNDING.bookBy;

export function packageInfo(pkg) {
  return PACKAGES[String(pkg || '').trim()] || { plan: 'full', price: null, kind: 'other', name: String(pkg || '').trim() || 'Not sure yet' };
}

// Plans Chris can pick in the Approve panel. Group Free has its own
// self-serve start, so it isn't offered here.
export const APPROVE_PLANS = Object.values(GROUP_PLANS).filter((p) => p.id !== 'group_free').map((p) => p.id);

// Founding rate counts when the booking came in on or before March 1, 2027.
export function foundingEligible(lead) {
  const t = Date.parse(lead?.created_at || '');
  return Number.isFinite(t) && t < Date.parse(`${FOUNDING_UNTIL}T23:59:59-06:00`);
}

// FL-97: true when the booking said nonprofit or park district on a plan that
// has that price. The Approve panel starts with its box ticked from this.
export function nonprofitBooked(lead) {
  return Number(lead?.nonprofit) === 1 && nonprofitPrice(packageInfo(lead.package).plan) != null;
}

// FL-104: the invoice follows the plan they get, not the one they booked: the
// owner can pick another one in the panel. null: that plan has no set price
// (Full access). The founding rate is for the Course Season only.
export function invoiceForPlan(plan, { nonprofit = false, founding = false } = {}) {
  const pkg = Object.keys(PACKAGES).find((k) => PACKAGES[k].plan === plan);
  return pkg ? invoiceAmount(pkg, { nonprofit, founding }) : null;
}

// Invoice amount for the panel (Chris still sends the invoice by hand).
// Nonprofits pay the nonprofit price the pricing section shows ($50 off an
// outing, 20% off the standard Course Season). It never stacks with the
// founding rate, and group plans have none.
export function invoiceAmount(pkg, { nonprofit = false, founding = false } = {}) {
  const info = packageInfo(pkg);
  if (info.price == null) return null;
  if (founding && info.founding) return info.founding;
  return (nonprofit && nonprofitPrice(info.plan)) || info.price;
}

function oneLine(v, max = 120) {
  return String(v ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

export function firstName(name) {
  const f = oneLine(name, 60).split(' ')[0] || '';
  return /^[\p{L}'.-]{1,40}$/u.test(f) ? f : '';
}

// The welcome email. Plain text, no tracking, no links but the sign-in page.
// FL-78: held is true for a group that started playing on its booking's
// play-now link (FL-70) and is now approved: it already has a scorecard
// link and a group code, so the email says to keep using them.
export function welcomeEmail({ name, email, orgName, plan, held = false }) {
  const p = GROUP_PLANS[plan] || GROUP_PLANS.full;
  const org = oneLine(orgName, 100) || 'your group';
  const hi = firstName(name);
  const next = held && p.trip
    ? [
        `Your Trip pass for ${org} is approved. Keep using your scorecard link or group code. Sign in below to add rounds (up to 4 days within one week) and players.`,
      ]
    : held && p.group
    ? [
        `Your ${p.name} group ${org} is approved. Keep using your scorecard link or group code to play. Sign in below for team games, players and settings.`,
      ]
    : p.trip
    ? [
        `Your Trip pass for ${org} is ready. Sign in, add your players and your trip's rounds (up to 4 days within one week), and the leaderboard covers the whole trip.`,
      ]
    : p.group
    ? [
        `Your ${p.name} group is ready. Sign in, open ${org}, and start your first round. Your season standings fill in as you play.`,
      ]
    : [
        `Your account for ${org} is ready. Sign in to set up your event: the course, the format and your teams. If you'd like me to do the setup for you, just reply with the details.`,
      ];
  const subject = held && p.group ? 'Your Fairways Live group is approved' : 'Your Fairways Live account is ready';
  const text = [
    hi ? `Hi ${hi},` : 'Hi,',
    '',
    `Thanks for booking Fairways Live. ${next[0]}`,
    '',
    'How to sign in:',
    `1. Go to ${SIGN_IN_URL}`,
    `2. Enter this email address: ${oneLine(email, 200)}`,
    '3. Type in the one-time code we email you. No password needed.',
    '',
    `Your invoice comes separately from ${REPLY_TO}. Questions or help: just reply to this email.`,
    '',
    'Chris',
    'Fairways Live',
  ].join('\n');
  return { subject, text };
}

// A mailto: link with the same text, so Chris can send it from his own mail
// with one tap when the automatic send can't go.
export function mailtoLink(to, { subject, text }) {
  return `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
}

function hostOf(request) {
  try { return new URL(request.url).hostname; } catch { return ''; }
}

// Sends through the mail Worker. Returns { sent, message_id } or
// { skipped } or { error, code }. Never throws.
export async function sendWelcome(context, { to, subject, text }) {
  const env = context?.env || {};
  if (!env.MAIL_WORKER || typeof env.MAIL_WORKER.fetch !== 'function') return { skipped: 'no mail worker' };
  if (!isLiveHost(hostOf(context.request))) return { skipped: 'not the live site' };
  try {
    const res = await env.MAIL_WORKER.fetch('https://fairways-mail/welcome', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ to, subject, text }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok && body.sent) return { sent: true, message_id: body.message_id || null };
    return { error: oneLine(body.error || `mail worker ${res.status}`, 160), code: body.code || null };
  } catch (e) {
    return { error: oneLine(e?.message || e, 160), code: null };
  }
}

// Adds one email to the Access group's include list. Keeps every other rule.
// Returns { added } | { already } | { skipped } | { error }. Never throws and
// never returns or logs the token.
export async function addToOrganizersGroup(env, email, fetchImpl = fetch) {
  const token = env?.CF_ACCESS_TOKEN;
  const account = env?.CF_ACCOUNT_ID;
  const group = env?.ACCESS_ORGANIZERS_GROUP_ID;
  if (!token || !account || !group) return { automatic: true };
  if (!/^[a-f0-9]{32}$/i.test(account) || !/^[A-Za-z0-9-]{8,64}$/.test(group)) return { error: 'Access settings look wrong' };
  const url = `https://api.cloudflare.com/client/v4/accounts/${account}/access/groups/${group}`;
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  try {
    const got = await fetchImpl(url, { headers });
    const g = await got.json().catch(() => ({}));
    if (!got.ok || !g?.result) return { error: `Access group read failed (${got.status})` };
    const include = Array.isArray(g.result.include) ? g.result.include : [];
    const e = String(email).toLowerCase();
    if (include.some((r) => String(r?.email?.email || '').toLowerCase() === e)) return { already: true };
    const body = {
      name: g.result.name,
      include: [...include, { email: { email: e } }],
      exclude: g.result.exclude || [],
      require: g.result.require || [],
    };
    const put = await fetchImpl(url, { method: 'PUT', headers, body: JSON.stringify(body) });
    if (!put.ok) return { error: `Access group update failed (${put.status})` };
    return { added: true };
  } catch {
    return { error: 'Access group update failed' };
  }
}
