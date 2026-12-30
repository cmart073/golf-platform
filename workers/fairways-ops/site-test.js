// Tests the website's own alerts, so nobody has to do it by hand (FL-87).
//
// Each build of the site has a new id in /version.json (vite.config.js).
// When it is new, the monitor asks the site to send one email ("Fairways
// Live: site alerts on"), with a one-time key only the monitor can make
// (functions/_alert_key.js).
//
// Row 'site_alerts' for Ops Watch:
//   ok        this build sent its test email
//   unproved  not proven yet. Refused: tried again every 5 minutes six
//             times, then hourly. No clear answer: the email may have
//             arrived, so only as push.js mayRetry allows. Also a build from
//             before alerts went by email: that one is left alone.
//   off       the site has no MAIL_WORKER binding. After three tries in a
//             row one alert email says so.
// Written before each test: when the row can't be read or saved, no test
// is sent, so a broken database never makes the email repeat.
import { CAPPED, overLimit } from '../../functions/_alert_mail.js';
import { makeKey } from '../../functions/_alert_key.js';
import { mayRetry } from './push.js';
import { short } from './checks.js';

const ANSWER_MS = 30000; // the site itself waits up to 20 s for our mail
const FAST_TRIES = 6;
const SLOW_MS = 55 * 60 * 1000;
const OFF_TELLS = 3;
const UNPROVED_TELLS = 9;
const UNREAD_MS = 2 * 3600 * 1000;
const TOLD = '; told';
const MAYBE = '; may have arrived';
const UNREAD = 'proven earlier, but the version file can not be read now';
const UA = 'fairways-ops-monitor';

let provenHere = null;
export function _resetSiteTest() { provenHere = null; }

async function save(env, s) {
  try {
    await env.DB.prepare(
      `INSERT INTO monitor_state (check_id, status, fails, last_ok_at, last_fail_at, last_detail, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(check_id) DO UPDATE SET status = excluded.status, fails = excluded.fails,
         last_ok_at = excluded.last_ok_at, last_fail_at = excluded.last_fail_at,
         last_detail = excluded.last_detail, updated_at = excluded.updated_at`
    ).bind(s.check_id, s.status, s.fails, s.last_ok_at ?? null, s.last_fail_at ?? null, short(s.last_detail), s.updated_at).run();
    return true;
  } catch { return false; }
}

// The site's build id; null for a build whose alerts don't go by email (an
// older one, or one without an id); undefined when it can't be read now.
async function siteBuild(site, fetcher) {
  let text;
  try {
    const r = await fetcher(`${site}/version.json`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10000) });
    if (r.status !== 200) return undefined;
    text = await r.text();
  } catch { return undefined; }
  try {
    const v = JSON.parse(text);
    return v?.alerts === 'email' && /^[a-z0-9-]{3,40}$/.test(v.build) ? v.build : null;
  } catch { return null; }
}

async function ask(site, key, build, fetcher) {
  try {
    const r = await fetcher(`${site}/api/public/client-error`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': UA },
      body: JSON.stringify({ page: '/alert-test', message: `monitor test ${build}`, key }),
      signal: AbortSignal.timeout(ANSWER_MS),
    });
    if (r.status !== 200) return { status: 'unproved', why: `the site answered HTTP ${r.status}` };
    const a = JSON.parse(await r.text());
    if (a.sent === true) return { status: 'ok' };
    if (a.skipped === 'no destination') return { status: 'off', why: 'mail is not connected on the site' };
    if (a.skipped === CAPPED) return { status: 'unproved', why: 'the daily number of test emails was used up', later: true };
    if (a.refused) return { status: 'unproved', why: `mail refused it: ${a.refused}`, later: overLimit(a.refused) };
    if (a.unsure) return { status: 'unproved', why: 'mail gave no clear answer', maybe: true };
    return { status: 'unproved', why: 'unexpected answer' };
  } catch (e) {
    return { status: 'unproved', why: e?.name === 'TimeoutError' ? 'the site did not answer in time' : 'no answer from the site', maybe: true };
  }
}

// tell: sends an alert through the monitor's own, already proven, path.
export async function testSiteAlerts(env, { site, tell, fetcher = fetch, nowIso = new Date().toISOString() }) {
  let prev;
  try { prev = await env.DB.prepare('SELECT * FROM monitor_state WHERE check_id = ?').bind('site_alerts').first(); } catch { return null; }
  const base = { check_id: 'site_alerts', fails: 0, last_ok_at: prev?.last_ok_at ?? null, last_fail_at: prev?.last_fail_at ?? null, updated_at: nowIso };
  const build = await siteBuild(site, fetcher);
  const before = String(prev?.last_detail || '');
  if (build === undefined) {
    // One bad read changes nothing; hours of them do, or the row would keep
    // saying ok for a build that may be gone.
    if (prev?.status !== 'ok' || Date.parse(nowIso) - Date.parse(prev.updated_at) < UNREAD_MS) return prev || null;
    const state = { ...base, status: 'unproved', last_detail: `${/\[email [^\]]*\]/.exec(before)?.[0] || ''} ${UNREAD}` };
    await save(env, state);
    return state;
  }
  if (!build) {
    if (!prev) return null;
    const state = { ...base, status: 'unproved', last_detail: "this site version doesn't send its alerts by email yet, so they are not tested" };
    await save(env, state);
    return state;
  }
  const tag = `[email ${build}]`;
  const same = before.includes(tag);
  const ok = { ...base, status: 'ok', last_ok_at: nowIso, last_detail: `site alerts on ${tag}` };
  if ((same && (prev.status === 'ok' || before.includes(UNREAD))) || provenHere === tag) { await save(env, ok); return ok; }
  const fails = same ? Number(prev.fails || 0) : 0;
  const told = same && before.includes(TOLD);
  if (fails >= FAST_TRIES && Date.parse(nowIso) - Date.parse(prev.last_fail_at) < SLOW_MS) return prev;
  if (same && before.includes(MAYBE) && !mayRetry(Math.max(1, fails), prev.last_fail_at, nowIso)) return prev;
  // Written first, as a try that may have arrived, until the site answers.
  const trying = { ...base, status: same ? prev.status : 'unproved', fails, last_fail_at: nowIso, last_detail: `${tag} testing the site's alerts${MAYBE}${told ? TOLD : ''}` };
  if (!(await save(env, trying))) return trying;
  let key;
  try { key = await makeKey(env.DB, Date.parse(nowIso)); } catch { return trying; }
  const r = await ask(site, key, build, fetcher);
  if (r.status === 'ok') {
    provenHere = tag;
    await save(env, ok);
    return ok;
  }
  const n = r.later ? Math.max(fails, FAST_TRIES) : fails + 1;
  const tellNow = !told && !r.later && n >= (r.status === 'off' ? OFF_TELLS : UNPROVED_TELLS);
  const state = { ...base, status: r.status, fails: n, last_fail_at: nowIso, last_detail: `${tag} ${r.why}; trying again${r.maybe ? MAYBE : ''}${told || tellNow ? TOLD : ''}` };
  const saved = await save(env, state);
  if (tellNow && saved) {
    await tell({
      title: r.status === 'off' ? 'Fairways Live: site alerts off' : 'Fairways Live: site alerts not proven',
      body: `The outage monitor works, but the website's own error alerts are not getting through: ${r.why}.`,
      priority: 'default',
    });
  }
  return state;
}
