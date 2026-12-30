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
//   updated_at    newest news      last_detail   JSON { title, priority, tags, lines, why, maybe }
//
// maybe = tries that got no answer at all. ntfy may have taken those, so
// they are not simply sent again (workers/fairways-ops/push.js). A clear
// refusal (any HTTP status) is safe to send again.
//
// The text is exactly what would have gone to ntfy: scorecard links masked,
// no personal details (functions/_alert.js). Rows go away once sent.
import { alertTopic } from './_secrets.js';

// Long enough to hear Cloudflare's own "ntfy did not connect" (HTTP 522,
// about 20 seconds), which is a clear refusal, and short enough to save the
// alert before Cloudflare ends a request's background work (30 seconds).
export const PUSH_TIMEOUT_MS = 22000;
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

// One push to ntfy. Never throws. Returns { ntfy: status } or { ntfy_error } or { skipped }.
export async function pushNtfy(env, { title, body, priority = 'high', tags = 'warning,golf', click }, fetcher = fetch, timeoutMs = PUSH_TIMEOUT_MS) {
  const topic = alertTopic(env);
  if (!topic) return { skipped: 'no topic' };
  try {
    const headers = { Title: title, Priority: priority, Tags: tags };
    if (click) headers.Click = click;
    const r = await fetcher(`https://ntfy.sh/${encodeURIComponent(topic)}`, {
      method: 'POST', headers, body: fitBytes(body, MAX_BODY_BYTES), signal: AbortSignal.timeout(timeoutMs),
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

const INSERT = `INSERT INTO monitor_state (check_id, status, fails, last_ok_at, last_fail_at, last_detail, updated_at)`;

// Keep a site error that ntfy did not take. The same error waiting already
// is not kept twice. When too many wait, one line says there were more.
// Never throws; returns true when this error is waiting.
export async function holdSiteAlert(db, { place, text, why = 'refused', nowIso = new Date().toISOString() }) {
  try {
    const kind = String(place).startsWith('browser ') ? 'browser' : 'server';
    const id = `waiting:site:${kind}:${await shortHash(String(text).slice(0, 300))}`;
    const detail = (line) => JSON.stringify({ title: 'Fairways Live error', priority: 'high', tags: 'warning,golf', lines: [`${centralTime(nowIso)} ${line}`], why, maybe: why === 'no answer' ? 1 : 0 });
    const r = await db.prepare(
      `${INSERT}
       SELECT ?, 'waiting', 1, NULL, ?, ?, ?
       WHERE (SELECT COUNT(*) FROM monitor_state WHERE check_id LIKE ?) < ? OR EXISTS (SELECT 1 FROM monitor_state WHERE check_id = ?)
       ON CONFLICT(check_id) DO UPDATE SET updated_at = excluded.updated_at`
    ).bind(id, nowIso, detail(text), nowIso, `waiting:site:${kind}:%`, MAX_WAITING[kind], id).run();
    if (r?.meta?.changes !== 0) return true;
    await db.prepare(`${INSERT} VALUES (?, 'waiting', 1, NULL, ?, ?, ?) ON CONFLICT(check_id) DO UPDATE SET updated_at = excluded.updated_at`)
      .bind(`waiting:site:${kind}:more`, nowIso, detail(`More ${kind} errors happened than could be kept. The rest are only in Cloudflare's logs.`), nowIso).run();
    return false;
  } catch (e) {
    console.error('[fairways-live] alert not kept:', String(e?.message || e).slice(0, 200));
    return false;
  }
}
