// fairways-ops (FL-38): site monitor and scheduled jobs for Fairways Live.
// A separate Worker with cron triggers only: no workers.dev address, no
// routes, and its fetch handler answers 404 to everything.
//
// Every 5 min  : home page, one public leaderboard API, and the two
//                signed-in areas, page and API (each must redirect to
//                Cloudflare Access; never followed).
// Every hour   : the FL-19 Free 72-hour sweep (same code as the site).
// Every day    : fairways-mail answers GET /health.
// Every Monday : FL-40 weekly backup of paid data into KV (backup.js).
//
// State goes to D1 table monitor_state (migration 0037) so the ops watch
// routine can read it. Two failures in a row send one alert email, then one
// "back up" email (checks.js), through the fairways-mail Worker (FL-90). An
// alert our mail does not take is kept and sent again until it does
// (push.js), and after each release the monitor tests the site's own alerts
// (site-test.js). Alerts are for errors and outages only (FL-31): no
// personal details, no tokens, no response bodies.

import { runSweep, logCounts } from '../../functions/_free_retention.js';
import { runBackup } from './backup.js';
import { mailReady, overLimit, takeSlot, giveBack, whyNot, _resetSlots } from '../../functions/_alert_mail.js';
import { pushAlert, deliver, sendWaiting, recordQueue, mayRetry, _resetPush } from './push.js';
import { testSiteAlerts, _resetSiteTest } from './site-test.js';
import { MANAGE_PATH, OWNER_URL } from '../../functions/_areas.js';
import { checkHome, checkBoard, checkArea, nextState, jobsFor, short, LABELS } from './checks.js';

const TIMEOUT_MS = 10000;
const UA = 'fairways-ops-monitor';
const SWEEP_LIMIT = 50;

// Fallback when monitor_state isn't there yet (migration not run): state
// lives in this isolate's memory, so alerts still work, just less reliably.
const memory = new Map();
let warnedNoTable = false;

export function _resetMemory() { memory.clear(); warnedNoTable = false; proofSent = false; _resetPush(); _resetSiteTest(); _resetSlots(); }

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

async function record(env, checkId, result, nowIso) {
  const prev = await loadState(env, checkId);
  const { state, alert } = nextState(checkId, prev, result, nowIso);
  await saveState(env, state);
  if (alert) await deliver(env, checkId, alert, nowIso);
  return { state, alert };
}

export async function runChecks(env, { fetcher = fetch, nowIso = new Date().toISOString() } = {}) {
  // Alerts that waited go first, before anything new.
  const queue = await sendWaiting(env, nowIso);
  const site = String(env.SITE || 'https://fairwayslive.com').replace(/\/$/, '');
  const board = String(env.MONITOR_BOARD || '');
  const guard = (url) => get(fetcher, url, { redirect: 'manual' });
  const [home, lb, managePage, manageApi, ownerPage, ownerApi] = await Promise.all([
    get(fetcher, site + '/'),
    board ? get(fetcher, site + board) : Promise.resolve(null),
    guard(site + MANAGE_PATH),
    guard(`${site}${MANAGE_PATH}/api/me`),
    guard(OWNER_URL),
    guard(`${OWNER_URL}/api/me`),
  ]);
  const manage = checkArea(managePage, manageApi);
  const results = {
    home: orFail(home, () => checkHome(home.res, home.text)),
    // No MONITOR_BOARD = no live event to watch yet (Dec 21, 2026: test and
    // WeaverRidge events removed). The board check reports "off", never down.
    board: lb ? orFail(lb, () => checkBoard(lb.res, lb.text)) : { ok: true, detail: 'off: no event set' },
    manage,
    owner: checkArea(ownerPage, ownerApi, manage.tag),
  };
  const out = {};
  for (const [id, r] of Object.entries(results)) out[id] = await record(env, id, r, nowIso);
  out.alerts = await recordAlertsSetting(env, nowIso);
  if (results.home.ok && mailReady(env)) {
    out.site_alerts = await testSiteAlerts(env, { site, fetcher, nowIso, tell: (alert) => deliver(env, 'site_alerts', alert, nowIso) });
  }
  out.alert_queue = await recordQueue(env, queue, nowIso);
  return out;
}

// Alerts can be off without anyone knowing, since the monitor can't email
// about that. So every check run writes a monitor_state row 'alerts' that
// Ops Watch reads:
//   ok        a first email was taken by our mail
//   unproved  mail is connected, but that email has not been taken yet
//             (refused: tried again on the next run; no clear answer: it
//             may have arrived, so only as push.js mayRetry allows. 'fails'
//             counts those tries.)
//   off       the MAIL_WORKER binding is missing
// That email ("Fairways Live: outage alerts on") goes out once. It is sent
// only when the row was really read AND an 'unproved' row was really saved
// first, so a database that is down or can't save never makes it repeat.
let proofSent = false; // this copy never repeats one it sent
const ON = 'email alerts on';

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

export async function recordAlertsSetting(env, nowIso = new Date().toISOString()) {
  let prev = null;
  let readOk = true;
  try {
    prev = await env.DB.prepare('SELECT * FROM monitor_state WHERE check_id = ?').bind('alerts').first();
  } catch {
    readOk = false;
  }
  const base = { check_id: 'alerts', fails: 0, last_ok_at: prev?.last_ok_at ?? null, last_fail_at: prev?.last_fail_at ?? null, updated_at: nowIso };
  const save = async (state) => { await saveAlertsRow(env, state); return state; };
  if (!mailReady(env)) return save({ ...base, status: 'off', last_fail_at: nowIso, last_detail: 'alerts OFF: the MAIL_WORKER binding is missing' });
  const on = { ...base, status: 'ok', last_ok_at: nowIso, last_detail: ON };
  if (prev?.status === 'ok' && prev.last_detail === ON) return save(on);
  const maybe = prev?.status === 'unproved' && String(prev.last_detail || '').startsWith('email alerts') ? Number(prev.fails || 0) : 0;
  const waiting = { ...base, status: 'unproved', fails: maybe, last_detail: 'email alerts set, first email not taken yet' };
  // State unknown (database down), already sent from here, or a pause after
  // a try with no clear answer: send nothing.
  const limited = prev?.status === 'unproved' && overLimit(prev.last_detail) && Date.parse(nowIso) - Date.parse(prev.last_fail_at) < 55 * 60000;
  if (limited) return save({ ...waiting, last_detail: prev.last_detail });
  if (!readOk || proofSent || !mayRetry(maybe, prev?.last_fail_at, nowIso)) return save(waiting);
  const slot = await takeSlot(env.DB, 'test', Date.parse(nowIso));
  if (!slot.ok) return save(waiting);
  // Written first, as a try with no clear answer. Can't save: never send.
  if (!(await saveAlertsRow(env, { ...waiting, fails: maybe + 1, last_fail_at: nowIso }))) { await giveBack(slot); return waiting; }
  const r = await pushAlert(env, { title: 'Fairways Live: outage alerts on', body: 'The outage monitor can email you. Nothing is wrong.' });
  if (r.sent) { proofSent = true; return save(on); }
  if (r.refused) await giveBack(slot);
  return save({ ...waiting, fails: r.refused ? maybe : maybe + 1, last_fail_at: nowIso, last_detail: `email alerts set, first email ${r.refused ? 'refused' : 'got no clear answer'} (${whyNot(r)}); trying again` });
}

export async function runSweepJob(env, { nowIso = new Date().toISOString(), sweep = runSweep } = {}) {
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
  return record(env, 'sweep', result, nowIso);
}

// Once a day, so one failure is enough. While our mail is down the alert
// about it can only wait; Ops Watch reads the 'mail' row every morning.
export async function runMailJob(env, { nowIso = new Date().toISOString() } = {}) {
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
  return record(env, 'mail', result, nowIso);
}

export async function runJobs(cron, env, deps = {}) {
  const out = {};
  for (const job of jobsFor(cron)) {
    try {
      if (job === 'checks') out.checks = await runChecks(env, deps);
      if (job === 'sweep') out.sweep = await runSweepJob(env, deps);
      if (job === 'mail') out.mail = await runMailJob(env, deps);
      if (job === 'backup') out.backup = await runBackup(env);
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
