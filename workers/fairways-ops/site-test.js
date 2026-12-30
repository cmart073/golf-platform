// Tests the website's own alerts, so nobody has to do it by hand (FL-87).
//
// Each build of the site has a new id in /version.json (vite.config.js).
// When the id or the alert name is new, the monitor asks the site to send
// one quiet push ("Fairways Live: site alerts on"), with a proof that both
// hold the same alert name (functions/_alert_proof.js). The monitor's own
// "outage alerts on" message, seen on the phone, proves the name; this
// proves the site uses that same name and that ntfy takes its push.
//
// Row 'site_alerts' for Ops Watch:
//   ok        this build sent its test push to the same alert name
//   unproved  not proven yet. ntfy refused: tried again every 5 minutes
//             six times, then hourly. No answer: the message may have
//             arrived, so only as push.js mayRetry allows.
//   off       the site has no alert name, or a different one. After three
//             tries in a row one alert says so on the phone.
// Written before each test: when the row can't be read or saved, no test
// is sent, so a broken database never makes the message repeat.
import { alertTopic } from '../../functions/_secrets.js';
import { makeProof } from '../../functions/_alert_proof.js';
import { mayRetry, healthCheck } from './push.js';
import { short } from './checks.js';

const ANSWER_MS = 30000; // the site itself waits up to 22 s for ntfy
const FAST_TRIES = 6;
const SLOW_MS = 55 * 60 * 1000;
const OFF_TELLS = 3;
const UNPROVED_TELLS = 9;
const TOLD = '; phone told';
const MAYBE = '; may have arrived';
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

// The site's build id, null for an older site without one (it answers with
// the home page), or undefined when the file could not be read just now.
async function siteBuild(site, fetcher) {
  let text;
  try {
    const r = await fetcher(`${site}/version.json`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10000) });
    if (r.status !== 200) return undefined;
    text = await r.text();
  } catch { return undefined; }
  try {
    const build = JSON.parse(text)?.build;
    return /^[a-z0-9-]{3,40}$/.test(build) ? build : null;
  } catch { return null; }
}

async function ask(site, topic, build, nowIso, fetcher) {
  try {
    const r = await fetcher(`${site}/api/public/client-error`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': UA },
      body: JSON.stringify({ page: '/alert-test', message: `monitor test ${build}`, proof: await makeProof(topic) }),
      signal: AbortSignal.timeout(ANSWER_MS),
    });
    if (r.status !== 200) return { status: 'unproved', why: `the site answered HTTP ${r.status}` };
    const a = JSON.parse(await r.text());
    if (a.match === true && a.sent === true) return { status: 'ok' };
    if (a.match === true) return { status: 'unproved', why: `ntfy: ${typeof a.ntfy === 'number' ? `HTTP ${a.ntfy}` : 'no answer'}`, maybe: typeof a.ntfy !== 'number' };
    if (a.skipped === 'no destination') return { status: 'off', why: 'alert name missing on the site' };
    if (a.match === false) return { status: 'off', why: 'the site has a different alert name' };
    return { status: 'unproved', why: 'unexpected answer' };
  } catch (e) {
    return { status: 'unproved', why: e?.name === 'TimeoutError' ? 'the site did not answer in time' : 'no answer from the site', maybe: true };
  }
}

// mark: the short fingerprint of the alert name (worker.js). tell: sends an
// alert to the phone through the monitor's own, already proven, path.
export async function testSiteAlerts(env, { site, mark, tell, fetcher = fetch, nowIso = new Date().toISOString(), healthy = healthCheck(fetcher) }) {
  const topic = alertTopic(env);
  if (!topic) return null; // the 'alerts' row already says off
  let prev;
  try { prev = await env.DB.prepare('SELECT * FROM monitor_state WHERE check_id = ?').bind('site_alerts').first(); } catch { return null; }
  const base = { check_id: 'site_alerts', fails: 0, last_ok_at: prev?.last_ok_at ?? null, last_fail_at: prev?.last_fail_at ?? null, updated_at: nowIso };
  const build = await siteBuild(site, fetcher);
  if (build === undefined) return prev || null; // can't tell: change nothing
  if (!build) {
    if (!prev) return null;
    const state = { ...base, status: 'unproved', last_detail: 'this site version has no build id, so its alerts are not tested' };
    await save(env, state);
    return state;
  }
  const tag = `[${mark} ${build}]`;
  const same = String(prev?.last_detail || '').includes(tag);
  const ok = { ...base, status: 'ok', last_ok_at: nowIso, last_detail: `site alerts on ${tag}` };
  if ((same && prev.status === 'ok') || provenHere === tag) { await save(env, ok); return ok; }
  const fails = same ? Number(prev.fails || 0) : 0;
  const told = same && String(prev.last_detail).includes(TOLD);
  if (fails >= FAST_TRIES && Date.parse(nowIso) - Date.parse(prev.last_fail_at) < SLOW_MS) return prev;
  const maybe = same && String(prev.last_detail).includes(MAYBE);
  if (!(await mayRetry(maybe ? Math.max(1, fails) : 0, prev?.last_fail_at, nowIso, healthy))) return prev;
  // Written first, as a try that may have arrived, until the site answers.
  const trying = { ...base, status: same ? prev.status : 'unproved', fails, last_fail_at: nowIso, last_detail: `${tag} testing the site's alerts${MAYBE}${told ? TOLD : ''}` };
  if (!(await save(env, trying))) return trying;
  const r = await ask(site, topic, build, nowIso, fetcher);
  if (r.status === 'ok') {
    provenHere = tag;
    await save(env, ok);
    return ok;
  }
  const n = fails + 1;
  const tellNow = !told && n >= (r.status === 'off' ? OFF_TELLS : UNPROVED_TELLS);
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
