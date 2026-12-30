// Alerts that ntfy did not take are kept and sent again (FL-87).
//
// ntfy sometimes refuses or does not answer Cloudflare for a while (seen
// live Dec 28, 2026: HTTP 522 twice). An alert used to be tried once and
// was then gone. Now it waits as a row in monitor_state (migration 0037, no
// new table) and the fairways-ops monitor sends it again every 5 minutes
// until ntfy takes it (workers/fairways-ops/push.js).
//
//   check_id      waiting:ops:<check>            the monitor's own alerts
//                 waiting:site:server:<hash>     errors on the server
//                 waiting:site:browser:<hash>    errors browsers reported
//   fails         tries so far     last_fail_at  last try
//   updated_at    when it happened last_detail   JSON { title, priority, tags, lines, why }
//
// The text is exactly what would have gone to ntfy: scorecard links masked,
// no personal details (functions/_alert.js). Rows go away once sent.
import { alertTopic } from './_secrets.js';

export const PUSH_TIMEOUT_MS = 10000;
export const MAX_BODY_BYTES = 3900; // ntfy turns more than 4,096 bytes into a file
// Anyone can report a browser error, so those have their own, smaller limit
// and can never push out a real server error.
export const MAX_WAITING = { server: 20, browser: 10 };

const okStatus = (r) => typeof r?.ntfy === 'number' && r.ntfy < 300;
export const accepted = okStatus;
export const whyNot = (r) => (typeof r?.ntfy === 'number' ? `HTTP ${r.ntfy}` : 'no answer');

// Cuts text to a number of bytes without breaking a character.
export function fitBytes(text, max) {
  const bytes = new TextEncoder().encode(String(text));
  if (bytes.length <= max) return String(text);
  return new TextDecoder().decode(bytes.slice(0, max)).replace(/\uFFFD+$/, '');
}

// One push to ntfy. Never throws. Gives up after 10 seconds, so a refused
// alert is saved before Cloudflare ends the request's background work.
// Returns { ntfy: status } or { ntfy_error } or { skipped }.
export async function pushNtfy(env, { title, body, priority = 'high', tags = 'warning,golf', click }, fetcher = fetch) {
  const topic = alertTopic(env);
  if (!topic) return { skipped: 'no topic' };
  try {
    const headers = { Title: title, Priority: priority, Tags: tags };
    if (click) headers.Click = click;
    const r = await fetcher(`https://ntfy.sh/${encodeURIComponent(topic)}`, {
      method: 'POST', headers, body: fitBytes(body, MAX_BODY_BYTES), signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
    });
    return { ntfy: r.status };
  } catch (e) {
    return { ntfy_error: String(e?.message || e).slice(0, 200) };
  }
}

// "Dec 28, 8:20 PM CT"
export function centralTime(iso) {
  const d = new Date(iso);
  return `${d.toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} CT`;
}

async function shortHash(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].slice(0, 8).map((x) => x.toString(16).padStart(2, '0')).join('');
}

// Keep a site error that ntfy did not take. The same error waiting already
// is not kept twice. Never throws; returns true when it is waiting.
export async function holdSiteAlert(db, { place, text, why = 'no answer', nowIso = new Date().toISOString() }) {
  try {
    const kind = String(place).startsWith('browser ') ? 'browser' : 'server';
    const id = `waiting:site:${kind}:${await shortHash(String(text).slice(0, 300))}`;
    const detail = JSON.stringify({ title: 'Fairways Live error', priority: 'high', tags: 'warning,golf', lines: [`${centralTime(nowIso)} ${text}`], why });
    await db.prepare(
      `INSERT INTO monitor_state (check_id, status, fails, last_ok_at, last_fail_at, last_detail, updated_at)
       SELECT ?, 'waiting', 1, NULL, ?, ?, ?
       WHERE (SELECT COUNT(*) FROM monitor_state WHERE check_id LIKE ?) < ?
       ON CONFLICT(check_id) DO NOTHING`
    ).bind(id, nowIso, detail, nowIso, `waiting:site:${kind}:%`, MAX_WAITING[kind]).run();
    return true;
  } catch (e) {
    console.error('[fairways-live] alert not kept:', String(e?.message || e).slice(0, 200));
    return false;
  }
}
