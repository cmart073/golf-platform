// FL-38: pure checks and alert state for the fairways-ops monitor.
// No network, no database: worker.js does the fetching and storing.
//
// Alert rule: two failures in a row turn a check "down" and send ONE alert;
// the first good run after that turns it "ok" again and sends ONE "back up"
// alert. A signed-in area that answers without the Access redirect is down at
// once (immediate), because Access no longer guards it.

export const CHECK_IDS = ['home', 'board', 'manage', 'owner', 'sweep', 'mail'];
export const FAILS_TO_ALERT = 2;
export const DETAIL_MAX = 200;

export const LABELS = {
  home: 'home page',
  board: 'live leaderboard API',
  manage: 'customer sign-in (Access)',
  owner: 'owner sign-in (Access)',
  sweep: 'Free 72-hour sweep',
  mail: 'request email Worker',
  alerts: 'alert email setting',
  site_alerts: 'site alert test',
  alert_queue: 'alerts waiting to be emailed',
};

export function short(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, DETAIL_MAX);
}

const pass = (detail = 'ok') => ({ ok: true, detail: short(detail) });
const fail = (detail, extra = {}) => ({ ok: false, detail: short(detail), ...extra });

// Home page: a 200 with the app shell and its main script.
export function checkHome(res, text) {
  if (!res) return fail('no answer');
  if (res.status !== 200) return fail(`HTTP ${res.status}`);
  const body = String(text || '');
  if (!body.includes('<div id="root">')) return fail('page shell missing');
  if (!/src="\/assets\/[^"]+\.js"/.test(body)) return fail('main script missing');
  return pass(`HTTP 200`);
}

// Public leaderboard API: a 200 JSON reply with an event.
export function checkBoard(res, text) {
  if (!res) return fail('no answer');
  if (res.status !== 200) return fail(`HTTP ${res.status}`);
  let data;
  try { data = JSON.parse(String(text || '')); } catch { return fail('not JSON'); }
  if (!data || typeof data !== 'object' || !('event' in data)) return fail('no event in reply');
  return pass('HTTP 200');
}

// One address of a signed-in area (FL-91), asked with no sign-in and without
// following redirects: it must send the browser to the Cloudflare Access
// sign-in. An answer from the site itself means Access is not in front of it
// any more: down at once, urgent, even when the site's own lock still said no
// (401 or 404). Anything else (an error, a block at the edge) is a plain
// failure.
function checkGuard(what, { res, error } = {}) {
  if (!res) return fail(`${what}: ${error || 'no answer'}`);
  const s = res.status;
  if ([301, 302, 303, 307, 308].includes(s)) {
    let to = null;
    try { to = new URL(res.headers?.get?.('location') || ''); } catch { to = null; }
    const host = to?.hostname || '';
    if (host === 'cloudflareaccess.com' || host.endsWith('.cloudflareaccess.com')) return { ...pass(`HTTP ${s} to Access`), tag: to.searchParams.get('kid') || '' };
    return fail(`${what}: HTTP ${s} redirect not to Access`);
  }
  const urgent = { immediate: true, priority: 'urgent' };
  if (s >= 200 && s < 300) return fail(`${what} answered without the Access sign-in`, urgent);
  if (s === 401 || s === 404) return fail(`${what} has no Access sign-in in front of it; the site's own lock still refused (HTTP ${s})`, urgent);
  return fail(`${what}: HTTP ${s}`);
}

// An area's page and its API, each { res } or { error }. otherTag: the Access application the other
// area's sign-in belongs to. Both areas on one application would let a
// customer's sign-in through to the owner's.
export function checkArea(page, api, otherTag = '') {
  const both = [checkGuard('page', page), checkGuard('API', api)];
  const bad = both.find((r) => r.priority === 'urgent') || both.find((r) => !r.ok);
  if (bad) return bad;
  if (otherTag && both.some((r) => r.tag === otherTag)) {
    return fail("uses the same Access application as the customers' sign-in", { immediate: true, priority: 'urgent' });
  }
  return both[0];
}

function minutesBetween(fromIso, toIso) {
  const a = Date.parse(fromIso || '');
  const b = Date.parse(toIso || '');
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(1, Math.round((b - a) / 60000));
}

// prev: a monitor_state row or null. result: { ok, detail, immediate?, priority? }.
// Returns { state, alert } where alert is null or { title, body, priority }.
export function nextState(checkId, prev, result, nowIso) {
  const base = prev || { check_id: checkId, status: 'ok', fails: 0, last_ok_at: null, last_fail_at: null, last_detail: null };
  const label = LABELS[checkId] || checkId;
  if (result.ok) {
    const state = { ...base, check_id: checkId, status: 'ok', fails: 0, last_ok_at: nowIso, last_detail: short(result.detail), updated_at: nowIso };
    if (base.status === 'down') {
      const mins = minutesBetween(base.last_ok_at, nowIso);
      return { state, alert: { title: `Fairways Live: ${label} back up`, body: mins ? `${label} is back up after about ${mins} min.` : `${label} is back up.`, priority: 'default' } };
    }
    return { state, alert: null };
  }
  const fails = Number(base.fails || 0) + 1;
  const state = { ...base, check_id: checkId, fails, last_fail_at: nowIso, last_detail: short(result.detail), updated_at: nowIso };
  // Down already: nothing new to say, unless it is now the urgent kind (the
  // page failed first, and then answered without the sign-in).
  const nowUrgent = result.priority === 'urgent' && base.last_detail !== state.last_detail;
  if (base.status === 'down' && !nowUrgent) return { state: { ...state, status: 'down' }, alert: null };
  if (result.immediate || fails >= FAILS_TO_ALERT) {
    const why = result.immediate ? short(result.detail) : `failed twice in a row: ${short(result.detail)}`;
    return {
      state: { ...state, status: 'down' },
      alert: { title: `Fairways Live: ${label} down`, body: `${label} ${why}`, priority: result.priority || 'high' },
    };
  }
  return { state: { ...state, status: 'ok' }, alert: null };
}

// Which jobs a cron string runs (wrangler.toml crons, UTC).
export const CRONS = {
  CHECKS: '*/5 * * * *',
  SWEEP: '7 * * * *',
  MAIL: '17 11 * * *',
  BACKUP: '29 9 * * 1',
};

export function jobsFor(cron) {
  if (cron === CRONS.CHECKS) return ['checks'];
  if (cron === CRONS.SWEEP) return ['sweep'];
  if (cron === CRONS.MAIL) return ['mail'];
  if (cron === CRONS.BACKUP) return ['backup'];
  return [];
}
