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
//   - news of a request email that failed waits for the monitor's next run.
// ALERT_WEBHOOK_URL (Slack, Discord) still works too if it is ever set as a
// secret.
//
// To keep the inbox quiet: the same error once in 3 hours, a few new ones
// per 10 minutes per Worker instance (more wait for the monitor), a daily
// number for each kind of alert, scorecard links masked, and preview
// deployments never send.
//
// An email about a server error says where, what kind of error and which
// line of our code. It never passes on what a visitor sent (describeError).
//
// What our mail does not take, or what is over the daily number, waits in
// the database and the fairways-ops monitor sends it (_alert_queue.js).
import { sendAlertMail, takeSlot, giveBack, isLast, firstLately, mailReady, whyNot, CAPPED, LAST_LINE } from './_alert_mail.js';
import { holdSiteAlert, shortHash } from './_alert_queue.js';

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

// Web addresses out: an alert must never carry a link someone planted. Mail
// apps turn anything like name.ending or 1.2.3.4 into a link, so all of those
// go, with the rest of the word. Only our own host, exactly, and file names
// (index-a1.js) stay.
const OUR_HOST = /^(www\.)?fairwayslive\.com$/i;
const FILE = /\.(js|jsx|mjs|css|html|json|map|png|svg|webp)$/i;
const LINK_OUT = '[link removed]';
function isAddress(token) {
  if (OUR_HOST.test(token)) return false;
  if (/^\d+(\.\d+){3}$/.test(token)) return true;
  const parts = token.replace(FILE, '').split('.');
  return parts.slice(1).some((p) => /^(\p{L}\p{L}|xn--)/iu.test(p));
}
export function noLinks(text) {
  return String(text ?? '').replace(/[\u3002\uFF0E\uFF61]/g, '.').replace(/\S+/g, (word) => {
    const scheme = word.search(/[a-z][a-z0-9+.-]{0,20}:\/\//i);
    let at = scheme < 0 ? word.length : scheme;
    for (const m of word.matchAll(/[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)+/gu)) {
      if (m.index >= at) break;
      if (isAddress(m[0])) at = m.index;
    }
    return at < word.length ? word.slice(0, at) + LINK_OUT : word;
  });
}

// What an email says about an error on the server: the kind of error, what
// we know to be our own or the system's words, and where in the code it was.
// An error can quote what a visitor sent, so anything that may be a quote is
// left out here. Cloudflare's logs have the whole error.
const OUR_CODE = [
  /^Cannot (?:read|set) properties of (?:undefined|null) \((?:reading|setting) '[\w$]{1,40}'\)$/,
  /^[\w$.() ]{1,80} is not (?:a function|a constructor|iterable|defined)$/,
];
const SYSTEM_TYPE = /^(D1_TYPE_ERROR: Type '[a-z]{1,12}' not supported)(?: for value|$)/;
export function describeError(error) {
  const isError = error instanceof Error;
  const name = isError && /^[A-Za-z]{1,40}$/.test(error.name || '') ? error.name : 'Error';
  const full = String((isError && error.message) || '');
  const message = full.slice(0, 600).replace(/\s+/g, ' ').trim();
  let said = '';
  if (OUR_CODE.some((re) => re.test(message))) said = message;
  else if (SYSTEM_TYPE.test(message)) said = SYSTEM_TYPE.exec(message)[1];
  // A plain Error is thrown by our code or by Cloudflare. Up to the first
  // quote mark; the language's own errors can put a value in without one.
  else if (name === 'Error') said = noLinks(maskTokens(message.split(/(?:^| )for value |["'`\u2018\u201C]/)[0])).slice(0, 200).trim();
  // Lines of the stack after the message, rebuilt from function, file and line.
  const stack = String((isError && error.stack) || '');
  const start = full ? stack.indexOf(full) : 0;
  const frames = start < 0 || start > 60 ? [] : stack.slice(start + full.length, start + full.length + 3000).split('\n').slice(1, 7)
    .map((l) => /^\s*at (?:async )?(?:([\w$.]{1,60}) .*?)?\(?(?:[^\s()]*\/)?([\w.-]{1,60}):(\d{1,7}):(\d{1,7})\)?$/.exec(l.slice(0, 300)))
    .filter(Boolean).map((m) => `at ${m[1] ? `${m[1]} ` : ''}(${m[2]}:${m[3]}:${m[4]})`);
  return { what: said ? `${name}: ${said}` : `${name} (what it said is only in Cloudflare's logs)`, frames };
}

// The part of an address that names a group, an event or one row is not a
// different error.
const samePlace = (place) => place.replace(/\/(orgs?|events?|teams?|courses?|leads?|leagues?|seasons?|sponsors?|members?|roster|score|match)\/[^/\s]+/g, '/$1/…');

// 'send', 'hold' (too many right now, so only keep it) or 'same'.
function turnFor(kind, key) {
  const now = Date.now();
  const w = windows[kind];
  if (now - (recent.get(key) || 0) < QUIET_MS) return 'same';
  if (now - w.start > QUIET_MS) { w.start = now; w.n = 0; }
  if (recent.size > 200) recent.clear();
  recent.set(key, now);
  w.n++;
  return w.n > MAX_PER_WINDOW ? 'hold' : 'send';
}

function hostOf(context) {
  try { return new URL(context.request.url).hostname; } catch { return ''; }
}

// One error on the server: email it now, or keep it. Never throws.
async function mailError(env, { text, key, holdOnly }) {
  if (env.DB && !(await firstLately(env.DB, await shortHash(key)))) return { skipped: 'same error emailed lately' };
  const hold = (why, unsure = false) => holdSiteAlert(env.DB, { kind: 'server', text, key, why, unsure });
  if (holdOnly) return { skipped: 'too many right now', held: await hold('') };
  const slot = await takeSlot(env.DB, 'error');
  if (!slot.ok) return { skipped: CAPPED, held: await hold(CAPPED) };
  const body = (await isLast(slot, 'error')) ? `${text}\n\n${LAST_LINE}` : text;
  const r = await sendAlertMail(env, { title: 'Fairways Live error', body });
  if (r.sent) return r;
  console.error(`[fairways-live] alert email not sent: ${whyNot(r)}`);
  if (r.refused) await giveBack(slot);
  return { ...r, held: await hold(whyNot(r), !!r.unsure) };
}

export function reportError(context, where, error) {
  const place = noLinks(maskTokens(where).slice(0, 1000)).slice(0, 300); // a huge address must not push the error out
  const logged = maskTokens(String(error?.stack || error?.message || error).slice(0, 1500));
  console.error(`[fairways-live] ${place}: ${logged}`);

  const env = context?.env || {};
  const hook = env.ALERT_WEBHOOK_URL;
  if (!mailReady(env) && !hook) return Promise.resolve({ skipped: 'no destination' });
  if (!LIVE_HOSTS.has(hostOf(context))) return Promise.resolve({ skipped: 'not the live site' });
  const kind = place.startsWith('browser ') ? 'browser' : 'server';
  // A browser report is all a visitor's words. It only goes in the daily
  // summary, under a line that says so.
  const { what, frames } = kind === 'browser' ? { what: noLinks(logged).slice(0, 600), frames: [] } : describeError(error);
  const text = [place, what, ...frames].join('\n');
  const key = `${what}|${frames[0] || ''}|${samePlace(place)}`;
  const turn = turnFor(kind, key);
  if (turn === 'same' || (turn === 'hold' && kind === 'browser')) return Promise.resolve({ skipped: 'quiet period' });

  const sends = [];
  if (mailReady(env)) {
    sends.push(kind === 'browser'
      ? holdSiteAlert(env.DB, { kind, text, key }).then((held) => ({ held }))
      : mailError(env, { text, key, holdOnly: turn === 'hold' }));
  }
  if (hook && turn === 'send') {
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

// A booking or upgrade email did not go out, so mail is in trouble and
// another email right now is the wrong way to say so. Kept for the monitor,
// apart from errors: neither their daily number nor a full line of them can
// hold this news back. code: Cloudflare's own code or a short reason.
export async function reportMailTrouble(context, code, { unsure = false } = {}) {
  const text = `A booking or upgrade email did not go out${unsure ? ', as far as we can tell' : ''} (${code}). The request itself is saved in the admin page.`;
  console.error(`[fairways-live] request email: ${text}`);
  if (!LIVE_HOSTS.has(hostOf(context))) return { skipped: 'not the live site' };
  return { held: await holdSiteAlert(context?.env?.DB, { kind: 'mail', title: 'Fairways Live: a booking email did not go out', text, key: 'request email' }) };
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
