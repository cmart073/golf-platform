// fairways-ops (FL-38): site monitor and scheduled jobs for Fairways Live.
// A separate Worker with cron triggers only: no workers.dev address, no
// routes, and its fetch handler answers 404 to everything.
//
// Every 5 min  : home page, one public leaderboard API, and /admin (must
//                redirect to Cloudflare Access; never followed).
// Every hour   : the FL-19 Free 72-hour sweep (same code as the site).
// Every day    : fairways-mail answers GET /health.
// Every Monday : FL-40 weekly backup of paid data into KV (backup.js).
//
// State goes to D1 table monitor_state (migration 0037) so the ops watch
// routine can read it. Two failures in a row push one ntfy alert, then one
// "back up" push (checks.js). An alert ntfy refuses is kept and sent again
// every 5 minutes until accepted (push.js), and after each release the
// monitor tests the site's own alerts (site-test.js). ntfy is for errors and outages only (FL-31):
// no personal details, no tokens, no response bodies.

import { runSweep, logCounts } from '../../functions/_free_retention.js';
import { runBackup } from './backup.js';
import { alertTopic } from '../../functions/_secrets.js';
import { pushAlert, deliver, sendWaiting, recordQueue, healthCheck, mayRetry, _resetPush } from './push.js';
import { testSiteAlerts, _resetSiteTest } from './site-test.js';
import { checkHome, checkBoard, checkAdmin, nextState, jobsFor, short, LABELS } from './checks.js';

const TIMEOUT_MS = 10000;
const UA = 'fairways-ops-monitor';
const SWEEP_LIMIT = 50;

// Fallback when monitor_state isn't there yet (migration not run): state
// lives in this isolate's memory, so alerts still work, just less reliably.
const memory = new Map();
let warnedNoTable = false;

export function _resetMemory() { memory.clear(); warnedNoTable = false; proofSentFor = null; _resetPush(); _resetSiteTest(); }

export async function loadState(env, checkId) {
  try {
    const row = await env.DB.prepare('SELECT * FROM monitor_state WHERE check_id = ?').bind(checkId).first();
    // If the last save failed, this copy's memory is newer than the table:
    // go by it, or "back up" would be missed or sent twice.
    const mine = memory.get(checkId);
    return mine && row && String(mine.updated_at) > String(row.updated_at) ? mine : row || null;
  } catch (e) {
    if (!warnedNoTable) { console.warn('[fairways-ops] monitor_state unavailable, keeping state in memory:', short(e?.message || e)); warnedNoTable = true; }
    return memory.get(checkId) || null;
  }
}

export async function saveState(env, s) {
  memory.set(s.check_id, s);
  try {
    await env.DB.prepare(
      `INSERT INTO monitor_state (check_id, status, fails, last_ok_at, last_fail_at, last_detail, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(check_id) DO UPDATE SET status = excluded.status, fails = excluded.fails,
         last_ok_at = excluded.last_ok_at, last_fail_at = excluded.last_fail_at,
         last_detail = excluded.last_detail, updated_at = excluded.updated_at`
    ).bind(s.check_id, s.status, s.fails, s.last_ok_at ?? null, s.last_fail_at ?? null, s.last_detail ?? null, s.updated_at).run();
  } catch { /* memory copy above */ }
}

export { pushAlert };

async function get(fetcher, url, init = {}) {
  try {
    const res = await fetcher(url, {
      ...init,
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return { res, text: init.redirect === 'manual' ? '' : await res.text() };
  } catch (e) {
    const timeout = e?.name === 'TimeoutError' || e?.name === 'AbortError';
    return { res: null, error: timeout ? 'timeout' : `network error: ${short(e?.message || e)}` };
  }
}

const orFail = (r, check) => (r.res ? check() : { ok: false, detail: r.error || 'no answer' });

async function record(env, checkId, result, nowIso, fetcher) {
  const prev = await loadState(env, checkId);
  const { state, alert } = nextState(checkId, prev, result, nowIso);
  await saveState(env, state);
  if (alert) await deliver(env, checkId, alert, fetcher, nowIso);
  return { state, alert };
}

export async function runChecks(env, { fetcher = fetch, nowIso = new Date().toISOString() } = {}) {
  // Alerts ntfy refused earlier go first, before anything new.
  const healthy = healthCheck(fetcher);
  const queue = await sendWaiting(env, fetcher, nowIso, healthy);
  const site = String(env.SITE || 'https://fairwayslive.com').replace(/\/$/, '');
  const board = String(env.MONITOR_BOARD || '');
  const [home, lb, admin] = await Promise.all([
    get(fetcher, site + '/'),
    board ? get(fetcher, site + board) : Promise.resolve(null),
    get(fetcher, site + '/admin', { redirect: 'manual' }),
  ]);
  const results = {
    home: orFail(home, () => checkHome(home.res, home.text)),
    // No MONITOR_BOARD = no live event to watch yet (Dec 21, 2026: test and
    // WeaverRidge events removed). The board check reports "off", never down.
    board: lb ? orFail(lb, () => checkBoard(lb.res, lb.text)) : { ok: true, detail: 'off: no event set' },
    admin: orFail(admin, () => checkAdmin(admin.res)),
  };
  const out = {};
  for (const [id, r] of Object.entries(results)) out[id] = await record(env, id, r, nowIso, fetcher);
  out.alerts = await recordAlertsSetting(env, nowIso, fetcher, healthy);
  if (results.home.ok && alertTopic(env)) {
    out.site_alerts = await testSiteAlerts(env, {
      site, mark: await fingerprint(alertTopic(env)), fetcher, nowIso, healthy,
      tell: (alert) => deliver(env, 'site_alerts', alert, fetcher, nowIso),
    });
  }
  out.alert_queue = await recordQueue(env, queue, nowIso);
  return out;
}

// FL-85: phone alerts can be off without anyone knowing (secret missing or
// mistyped: the monitor can't push about that). So every check run writes a
// monitor_state row 'alerts' that Ops Watch reads:
//   ok        a working topic, and a proof push to it was accepted
//   unproved  a topic is set, but its proof push has not been accepted yet
//             (refused: sent again on the next run; no answer: ntfy may
//             have taken it, so only as push.js mayRetry allows. 'fails'
//             counts the tries that got no answer.)
//   off       ALERT_TOPIC_SECRET missing or not a valid long topic
// The proof push ("Fairways Live: outage alerts on") goes once per topic: a
// short fingerprint of the topic (never the topic) is kept in last_detail,
// so a new topic gets its own proof push. It is sent only when the row was
// really read AND an 'unproved' row was really saved first, so a database
// that is down or can't save never makes it repeat, and never while the
// state is unknown.
let proofSentFor = null; // this isolate never repeats a proof push it sent

export function _resetProof() { proofSentFor = null; }

async function fingerprint(topic) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`fairways-alerts:${topic}`));
  return [...new Uint8Array(d)].slice(0, 4).map((x) => x.toString(16).padStart(2, '0')).join('');
}

async function saveAlertsRow(env, state) {
  memory.set('alerts', state);
  try {
    await env.DB.prepare(
      `INSERT INTO monitor_state (check_id, status, fails, last_ok_at, last_fail_at, last_detail, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(check_id) DO UPDATE SET status = excluded.status, fails = excluded.fails,
         last_ok_at = excluded.last_ok_at, last_fail_at = excluded.last_fail_at,
         last_detail = excluded.last_detail, updated_at = excluded.updated_at`
    ).bind(state.check_id, state.status, state.fails, state.last_ok_at ?? null, state.last_fail_at ?? null, state.last_detail ?? null, state.updated_at).run();
    return true;
  } catch {
    return false;
  }
}

export async function recordAlertsSetting(env, nowIso = new Date().toISOString(), fetcher = fetch, healthy = healthCheck(fetcher)) {
  let prev = null;
  let readOk = true;
  try {
    prev = await env.DB.prepare('SELECT * FROM monitor_state WHERE check_id = ?').bind('alerts').first();
  } catch {
    readOk = false;
  }
  const topic = alertTopic(env);
  const base = { check_id: 'alerts', fails: 0, last_ok_at: prev?.last_ok_at ?? null, last_fail_at: prev?.last_fail_at ?? null, updated_at: nowIso };
  if (!topic) {
    const state = { ...base, status: 'off', last_fail_at: nowIso, last_detail: 'phone alerts OFF: ALERT_TOPIC_SECRET missing or not a valid long topic' };
    await saveAlertsRow(env, state);
    return state;
  }
  const mark = await fingerprint(topic);
  const onDetail = `phone alerts on [${mark}]`;
  if (prev?.status === 'ok' && String(prev.last_detail || '').includes(`[${mark}]`)) {
    const state = { ...base, status: 'ok', last_ok_at: nowIso, last_detail: onDetail };
    await saveAlertsRow(env, state);
    return state;
  }
  const maybe = prev?.status === 'unproved' && String(prev.last_detail || '').includes(`[${mark}]`) ? Number(prev.fails || 0) : 0;
  const waiting = { ...base, status: 'unproved', fails: maybe, last_detail: `phone alerts set [${mark}], proof push not accepted yet` };
  if (!readOk || proofSentFor === mark || !(await mayRetry(maybe, prev?.last_fail_at, nowIso, healthy))) {
    // State unknown (database down), already sent from here, or a pause
    // after a try that got no answer: no push.
    await saveAlertsRow(env, waiting);
    return waiting;
  }
  // Written first, as a try with no answer. Can't save: never push.
  if (!(await saveAlertsRow(env, { ...waiting, fails: maybe + 1, last_fail_at: nowIso }))) return waiting;
  const r = await pushAlert(env, { title: 'Fairways Live: outage alerts on', body: 'The site monitor can reach this phone. Nothing is wrong.', priority: 'low' }, fetcher);
  if (typeof r.ntfy === 'number' && r.ntfy < 300) {
    proofSentFor = mark;
    const state = { ...base, status: 'ok', last_ok_at: nowIso, last_detail: onDetail };
    await saveAlertsRow(env, state);
    return state;
  }
  const why = r.ntfy ? `refused (HTTP ${r.ntfy})` : 'got no answer';
  const failed = { ...waiting, fails: r.ntfy ? maybe : maybe + 1, last_fail_at: nowIso, last_detail: `phone alerts set [${mark}], proof push ${why}; trying again` };
  await saveAlertsRow(env, failed);
  return failed;
}

export async function runSweepJob(env, { fetcher = fetch, nowIso = new Date().toISOString(), sweep = runSweep } = {}) {
  let result;
  try {
    const counts = await sweep(env, { limit: SWEEP_LIMIT });
    logCounts(counts);
    result = counts.enabled
      ? { ok: true, detail: `cleared ${counts.rounds_removed} rounds, ${counts.groups_removed} groups` }
      : { ok: true, detail: `test mode: ${counts.expired} expired, nothing deleted` };
  } catch (e) {
    result = { ok: false, detail: `sweep error: ${short(e?.message || e)}` };
  }
  return record(env, 'sweep', result, nowIso, fetcher);
}

// Once a day, so one failure is enough to push.
export async function runMailJob(env, { fetcher = fetch, nowIso = new Date().toISOString() } = {}) {
  let result;
  if (!env.MAIL_WORKER?.fetch) {
    result = { ok: false, detail: 'MAIL_WORKER binding missing', immediate: true };
  } else {
    try {
      const r = await env.MAIL_WORKER.fetch('https://fairways-mail/health', { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      const t = (await r.text()).trim();
      result = r.status === 200 && t === 'ok' ? { ok: true, detail: 'HTTP 200' } : { ok: false, detail: `HTTP ${r.status}`, immediate: true };
    } catch (e) {
      result = { ok: false, detail: `no answer: ${short(e?.message || e)}`, immediate: true };
    }
  }
  return record(env, 'mail', result, nowIso, fetcher);
}

export async function runJobs(cron, env, deps = {}) {
  const out = {};
  for (const job of jobsFor(cron)) {
    try {
      if (job === 'checks') out.checks = await runChecks(env, deps);
      if (job === 'sweep') out.sweep = await runSweepJob(env, deps);
      if (job === 'mail') out.mail = await runMailJob(env, deps);
      if (job === 'backup') out.backup = await runBackup(env, deps.fetcher ? { fetchFn: deps.fetcher } : {});
    } catch (e) {
      console.error(`[fairways-ops] ${job} failed:`, short(e?.message || e));
    }
  }
  return out;
}

export default {
  async fetch() {
    return new Response('not found', { status: 404 });
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runJobs(event.cron, env));
  },
};

export { LABELS };
