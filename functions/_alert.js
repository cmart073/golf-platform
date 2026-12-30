// Error alerts (FL-31, FL-90). They go to Chris by email, for errors and
// outages only; never put personal details in one: no names, emails, phones,
// notes or form fields. Booking and upgrade requests have their own email
// (functions/_mail.js).
//
// Every failure is logged (Cloudflare dashboard → Workers & Pages →
// golf-platform → Logs). On the live site
//   - an error on the server is emailed right away (_alert_mail.js),
//   - an error a visitor's browser reports waits for the once-a-day summary,
//     because anyone can send one,
//   - a request email that failed waits until mail works again.
// ALERT_WEBHOOK_URL (Slack, Discord) still works too if it is ever set as a
// secret.
//
// To keep the inbox quiet: the same error once in 3 hours, a few new ones
// per 10 minutes per Worker instance, a daily number for each kind of alert,
// scorecard links masked, and preview deployments never send.
//
// What our mail does not take, or what is over the daily number, waits in
// the database and the fairways-ops monitor sends it (_alert_queue.js).
import { sendAlertMail, takeSlot, giveBack, isLast, firstLately, mailReady, whyNot, CAPPED, LAST_LINE } from './_alert_mail.js';
import { holdSiteAlert, errorHash } from './_alert_queue.js';

const recent = new Map();
const QUIET_MS = 10 * 60 * 1000;
const MAX_PER_WINDOW = 6;
// Browser reports are counted apart, so they never use up a server error's place.
const windows = { server: { start: 0, n: 0 }, browser: { start: 0, n: 0 } };

const LIVE_HOSTS = new Set(['fairwayslive.com', 'www.fairwayslive.com']);

// Scorer, match and roster links are bearer tokens: never put them in an alert.
export function maskTokens(text) {
  return String(text)
    .replace(/\/(score|match|roster)\/(match\/)?[A-Za-z0-9_-]{6,}/g, (_, kind, sub) => `/${kind}/${sub || ''}…`)
    .replace(/\/api\/score\/(match\/)?[A-Za-z0-9_-]{6,}/g, (_, sub) => `/api/score/${sub || ''}…`);
}

// Web addresses out: an alert must never carry a link someone planted.
export function noLinks(text) {
  return String(text || '')
    .replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[link removed]')
    .replace(/\b(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|co|app|dev|xyz|info|ru|cn|me|ly|gl|link|click)\b\S*/gi, (m) =>
      /\.(js|jsx|mjs)\b/.test(m) || /fairwayslive\.com/i.test(m) ? m : '[link removed]');
}

function shouldSend(kind, key) {
  const now = Date.now();
  const w = windows[kind];
  if (now - (recent.get(key) || 0) < QUIET_MS) return false;
  if (now - w.start > QUIET_MS) { w.start = now; w.n = 0; }
  if (w.n >= MAX_PER_WINDOW) return false;
  w.n++;
  if (recent.size > 200) recent.clear();
  recent.set(key, now);
  return true;
}

function hostOf(context) {
  try { return new URL(context.request.url).hostname; } catch { return ''; }
}

// One error on the server: email it now, or keep it. Never throws.
async function mailError(env, { place, text }) {
  if (env.DB && !(await firstLately(env.DB, await errorHash(text)))) return { skipped: 'same error emailed lately' };
  const slot = await takeSlot(env.DB, 'error');
  if (!slot.ok) return { skipped: CAPPED, held: await holdSiteAlert(env.DB, { place, text, why: CAPPED }) };
  const body = (await isLast(slot, 'error')) ? `${text}\n\n${LAST_LINE}` : text;
  const r = await sendAlertMail(env, { title: 'Fairways Live error', body });
  if (r.sent) return r;
  console.error(`[fairways-live] alert email not sent: ${whyNot(r)}`);
  if (r.refused) await giveBack(slot);
  return { ...r, held: await holdSiteAlert(env.DB, { place, text, why: whyNot(r), unsure: !!r.unsure }) };
}

// keepOnly: don't email it now, only keep it for the monitor (a request
// email just failed, so another email is the wrong way to say so).
export function reportError(context, where, error, { keepOnly = false } = {}) {
  const detail = maskTokens(String(error?.stack || error?.message || error).slice(0, 1500));
  const place = noLinks(maskTokens(where).slice(0, 1000)).slice(0, 300); // a huge address must not push the error out
  console.error(`[fairways-live] ${place}: ${detail}`);

  const env = context?.env || {};
  const hook = env.ALERT_WEBHOOK_URL;
  if (!mailReady(env) && !hook) return Promise.resolve({ skipped: 'no destination' });
  if (!LIVE_HOSTS.has(hostOf(context))) return Promise.resolve({ skipped: 'not the live site' });
  const kind = place.startsWith('browser ') ? 'browser' : 'server';
  // One row per kind of failure anyway, and it must not be missed.
  if (!keepOnly && !shouldSend(kind, `${place}|${String(error?.message || error).slice(0, 200)}`)) return Promise.resolve({ skipped: 'quiet period' });

  const text = `${place}\n${detail.slice(0, 600)}`;
  const sends = [];
  if (mailReady(env)) {
    sends.push(keepOnly || kind === 'browser'
      ? holdSiteAlert(env.DB, { place, text }).then((held) => ({ held }))
      : mailError(env, { place, text }));
  }
  if (hook) {
    const msg = `Fairways Live error at ${text}`;
    sends.push(fetch(hook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: msg, content: msg }),
    }).then((r) => ({ webhook: r.status })).catch(() => ({ webhook: 'failed' })));
  }
  const all = Promise.all(sends).then((rs) => Object.assign({}, ...rs));
  if (context?.waitUntil) context.waitUntil(all);
  return all;
}

// The monitor's test after each release: one email that says the site's own
// alerts reach the inbox. Same sending code as a real error; live site only,
// never kept.
export async function sendAlertTest(context) {
  const env = context?.env || {};
  if (!mailReady(env)) return { skipped: 'no destination' };
  if (!LIVE_HOSTS.has(hostOf(context))) return { skipped: 'not the live site' };
  const slot = await takeSlot(env.DB, 'test');
  if (!slot.ok) return { skipped: CAPPED };
  const r = await sendAlertMail(env, { title: 'Fairways Live: site alerts on', body: 'The website can email you about errors. Nothing is wrong.' });
  if (r.refused) await giveBack(slot);
  return r;
}

// One short summary of a booking request, used in the email body to Chris
// (functions/_mail.js), never in an alert. The form now asks only for
// name, email, plan, an optional organization and a note; older requests
// may still carry event details, so those are added when present.
export function leadSummary(lead) {
  const who = [lead.name, lead.organization].filter(Boolean).join(', ');
  const plan = `Plan: ${lead.package || 'not picked'}`;
  const event = [
    lead.event_name,
    lead.event_date ? `on ${lead.event_date}` : null,
    lead.course ? `at ${lead.course}` : null,
    lead.teams ? `${lead.teams} teams` : null,
  ].filter(Boolean).join(' ');
  return [who, plan, event].filter(Boolean).join('\n').slice(0, 600);
}
