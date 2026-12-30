// Alerts that wait (FL-87, FL-90): the ones our mail did not take, the ones
// over the daily number, and browser crashes for the once-a-day summary.
//
// Each waits as a row in monitor_state (migration 0037) and the fairways-ops
// monitor sends it (workers/fairways-ops/push.js).
//
//   check_id      waiting:ops:<check>            the monitor's own alerts
//                 waiting:site:server:<hash>     errors on the server
//                 waiting:site:browser:<hash>    errors browsers reported
//                 waiting:site:mail:<hash>       a booking email that failed
//   fails         tries so far     last_fail_at  last try
//   updated_at    newest news      last_detail   JSON { title, priority, lines, why, maybe, since }
//
// n (mail only) = how many booking emails failed since the row was made.
// maybe = tries with no clear answer. Those may have arrived, so they are
// not simply sent again. since = when the row was made.
//
// The text is exactly what would have been emailed: scorecard links masked,
// no personal details (functions/_alert.js). Rows go away once sent.
import { CAPPED } from './_alert_mail.js';

// Anyone can report a browser error, so those have their own, smaller limit
// and can never push out a real server error. News of a failed booking email
// is apart from both.
export const MAX_WAITING = { server: 20, browser: 10, mail: 5 };

// "Dec 28, 8:20 PM CT"
export function centralTime(iso) {
  const d = new Date(iso);
  return `${d.toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} CT`;
}

export async function shortHash(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].slice(0, 8).map((x) => x.toString(16).padStart(2, '0')).join('');
}

// Each failed booking email is one more, in the same row.
const COUNT = { mail: ", last_detail = json_set(monitor_state.last_detail, '$.n', COALESCE(json_extract(monitor_state.last_detail, '$.n'), 1) + 1)" };

const INSERT = `INSERT INTO monitor_state (check_id, status, fails, last_ok_at, last_fail_at, last_detail, updated_at)`;

// Keep a site alert for the monitor to send. kind: server, browser or mail.
// key: what makes two of them the same (the text, if not given). why: what
// our mail said, or CAPPED or '' when it was not tried. unsure: it may have
// gone out. The same one waiting already is not kept twice. When too many wait, one line says
// there were more. Never throws; true when this error is waiting.
export async function holdSiteAlert(db, { kind, text, key = text, title = 'Fairways Live error', why = '', unsure = false, nowIso = new Date().toISOString() }) {
  try {
    const id = `waiting:site:${kind}:${await shortHash(key)}`;
    const tried = why && why !== CAPPED;
    const detail = (line) => JSON.stringify({ title, priority: 'high', lines: [`${centralTime(nowIso)} ${line}`], why, maybe: unsure ? 1 : 0, since: nowIso });
    const values = (line) => [tried ? 1 : 0, tried ? nowIso : null, detail(line), nowIso];
    const r = await db.prepare(
      `${INSERT}
       SELECT ?, 'waiting', ?, NULL, ?, ?, ?
       WHERE (SELECT COUNT(*) FROM monitor_state WHERE check_id LIKE ?) < ? OR EXISTS (SELECT 1 FROM monitor_state WHERE check_id = ?)
       ON CONFLICT(check_id) DO UPDATE SET updated_at = excluded.updated_at${COUNT[kind] || ''}`
    ).bind(id, ...values(text), `waiting:site:${kind}:%`, MAX_WAITING[kind], id).run();
    if (r?.meta?.changes !== 0) return true;
    await db.prepare(`${INSERT} VALUES (?, 'waiting', ?, NULL, ?, ?, ?) ON CONFLICT(check_id) DO UPDATE SET updated_at = excluded.updated_at`)
      .bind(`waiting:site:${kind}:more`, ...values(`More ${kind} errors happened than could be kept. The rest are only in Cloudflare's logs.`)).run();
    return false;
  } catch (e) {
    console.error('[fairways-live] alert not kept:', String(e?.message || e).slice(0, 200));
    return false;
  }
}
