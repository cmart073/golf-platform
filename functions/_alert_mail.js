// Alert emails to Chris (FL-90): one send, and how many may go out.
//
// The site and the fairways-ops monitor both send through the fairways-mail
// Worker (MAIL_WORKER), like request emails, to the same fixed address. This
// file is the only place that sends an alert. It never reports its own
// failures: a failed alert is kept as a waiting row (_alert_queue.js, and
// push.js in the monitor), so a failure can never set off more emails.
//
// Alerts and request emails share one sending limit at Cloudflare, so each
// kind of alert has its own small number of emails a day (LIMITS), counted
// in the database (table rate_limits). A day runs from midnight UTC, 6 PM CT
// (7 PM in summer); the summary's from early morning.
import { MAIL_FROM, MAIL_TO, rawMessage } from './_mail_raw.js';

// Short enough to save the alert before Cloudflare ends a request's
// background work (30 seconds).
export const SEND_TIMEOUT_MS = 20000;
export const MAX_BODY_BYTES = 8000; // the mail Worker takes 20,000 with headers and encoding

// Emails a day: 20 together. An outage, and a signed-in area without its sign-in,
// still get through after that: at most one an hour each, with everything
// that came in between.
export const LIMITS = {
  error: { day: 10 },               // errors on the server
  outage: { day: 5, hourly: true }, // down, back up, backup failed, a booking email that failed
  test: { day: 4 },                 // "alerts on" after a release
  summary: { day: 1, turns: 13 },   // the once-a-day summary; its day turns at 13:00 UTC, before 8 AM CT
  urgent: { day: 3, hourly: true }, // a signed-in area has no sign-in; not part of the 20
};
export const CAPPED = 'daily limit';

export const mailReady = (env) => typeof env?.MAIL_WORKER?.fetch === 'function';

// Codes that say this one message is wrong, not that mail is down.
const BAD_MESSAGE = /^(E_VALIDATION_ERROR|E_FIELD_MISSING|E_CONTENT_TOO_LARGE|E_HEADER\w*|HTTP 4\d\d)$/;

// Cuts text to a number of bytes without breaking a character.
export function fitBytes(text, max) {
  const bytes = new TextEncoder().encode(String(text));
  if (bytes.length <= max) return String(text);
  return new TextDecoder().decode(bytes.slice(0, max)).replace(/\uFFFD+$/, '');
}

// Send one alert. Never throws. Returns one of
//   { sent: true }
//   { refused: code, bad? }  Cloudflare said no: it did not go out, so it is
//                            safe to send again. bad = this message only.
//   { unsure: why }          no clear answer: it may have gone out
//   { skipped: 'no mail' }   no MAIL_WORKER binding
export async function sendAlertMail(env, { title, body, urgent = false }, timeoutMs = SEND_TIMEOUT_MS) {
  if (!mailReady(env)) return { skipped: 'no mail' };
  const subject = `${urgent ? 'URGENT: ' : ''}${title}`.replace(/[^\x20-\x7e]+/g, ' ').slice(0, 120);
  try {
    const r = await env.MAIL_WORKER.fetch('https://fairways-mail/send', {
      method: 'POST',
      headers: { 'content-type': 'message/rfc822' },
      body: rawMessage({ subject, text: fitBytes(body, MAX_BODY_BYTES), to: MAIL_TO }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = (await r.text()).trim();
    if (r.ok) return { sent: true };
    // The mail Worker passes on Cloudflare's own code. Anything else (a
    // crash, no code) doesn't say whether the message left.
    const code = /^E_[A-Z_]{3,50}$/.test(text) ? text : r.status < 500 ? `HTTP ${r.status}` : null;
    if (!code || code === 'E_INTERNAL_SERVER_ERROR') return { unsure: code || `HTTP ${r.status}` };
    return { refused: code, ...(BAD_MESSAGE.test(code) ? { bad: true } : {}) };
  } catch (e) {
    return { unsure: e?.name === 'TimeoutError' ? 'no answer in time' : 'no answer' };
  }
}

export const whyNot = (r) => r.refused || r.unsure || r.skipped || '';
// Cloudflare's own daily sending limit is reached: leave it alone for an
// hour, so kept alerts don't take the first places that booking emails need.
// (E_RATE_LIMIT_EXCEEDED is about a short burst: that one goes again soon.)
export const overLimit = (why) => /E_DAILY_LIMIT/.test(String(why || ''));

const HOUR = 3600;
const DAY = 24 * HOUR;
// While the database can't count, each running copy of the code counts for
// itself, and holds back more.
const local = new Map();
export function _resetSlots() { local.clear(); }
const localLimit = { error: [[1, HOUR]], outage: [[5, DAY], [1, HOUR]], urgent: [[3, DAY], [1, HOUR]], test: [], summary: [] };

// Take one place under a limit. true, false (full), or null: can't tell.
async function take(db, k, limit, expiresSec) {
  try {
    const { results } = await db.prepare(
      `INSERT INTO rate_limits (k, n, expires_at) VALUES (?, 1, ?)
       ON CONFLICT(k) DO UPDATE SET n = n + 1 WHERE n < ?
       RETURNING n`
    ).bind(k, expiresSec, limit).all();
    return Array.isArray(results) ? results.length > 0 : null;
  } catch { return null; }
}

// May one more email of this kind go out now? Returns { ok, ... }; hand the
// answer to giveBack() when the email was refused, so a mail outage doesn't
// use up the day.
export async function takeSlot(db, kind, nowMs = Date.now()) {
  const sec = Math.floor(nowMs / 1000);
  const windows = [[LIMITS[kind].day, DAY], ...(LIMITS[kind].hourly ? [[1, HOUR]] : [])];
  for (const [limit, len] of windows) {
    const shift = len === DAY ? (LIMITS[kind].turns || 0) * HOUR : 0;
    const start = sec - ((sec - shift) % len);
    const k = `alert-mail:${kind}:${len}|${start}`;
    const got = await take(db, k, limit, start + len);
    if (got) return { ok: true, k, db, hourly: len === HOUR };
    if (got === null) return takeLocal(kind, sec);
  }
  return { ok: false };
}

function takeLocal(kind, sec) {
  for (const [limit, len] of localLimit[kind]) {
    const k = `${kind}:${len}|${sec - (sec % len)}`;
    const n = local.get(k) || 0;
    if (n >= limit) continue;
    if (local.size > 100) local.clear();
    local.set(k, n + 1);
    return { ok: true, k, hourly: len === HOUR && kind !== 'error' };
  }
  return { ok: false };
}

export async function giveBack(slot) {
  if (!slot?.ok) return;
  if (!slot.db) { local.set(slot.k, Math.max(0, (local.get(slot.k) || 0) - 1)); return; }
  try { await slot.db.prepare('UPDATE rate_limits SET n = n - 1 WHERE k = ? AND n > 0').bind(slot.k).run(); } catch { /* one place fewer today */ }
}

// Was that the last place of the day? For the "no more today" line.
export async function isLast(slot, kind) {
  if (!slot?.db) return false;
  try { return Number((await slot.db.prepare('SELECT n FROM rate_limits WHERE k = ?').bind(slot.k).first())?.n) >= LIMITS[kind].day; } catch { return false; }
}
export const LAST_LINE = 'This is the last error email for today, so alerts never crowd out booking emails. More errors are kept and sent after 6 PM (7 PM in summer).';

// The same error is emailed once in 3 hours, whichever copy of the site it
// happens on. True the first time, and when the database can't say.
export async function firstLately(db, hash, nowMs = Date.now()) {
  const sec = Math.floor(nowMs / 1000);
  const start = sec - (sec % (3 * HOUR));
  return (await take(db, `alert-same:${hash}|${start}`, 1, start + 3 * HOUR)) !== false;
}
