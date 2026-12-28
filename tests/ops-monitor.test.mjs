// FL-38: fairways-ops site monitor and scheduled jobs.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkHome, checkBoard, checkAdmin, nextState, jobsFor, CRONS } from '../workers/fairways-ops/checks.js';
import { runChecks, runSweepJob, runMailJob, runJobs, _resetMemory } from '../workers/fairways-ops/worker.js';
import worker from '../workers/fairways-ops/worker.js';

console.log = () => {};
console.warn = () => {};
console.error = () => {};
let failed = 0;
const out = (...a) => process.stdout.write(a.join(' ') + '\n');
async function test(name, fn) {
  try { await fn(); out('PASS', name); } catch (e) { failed++; out('FAIL', name, '\n  ', e.stack || e.message); }
}

const res = (status, headers = {}) => new Response(status === 204 ? null : '', { status, headers });
const SHELL = '<!doctype html><html><head><script type="module" crossorigin src="/assets/index-abc123.js"></script></head><body><div id="root"></div></body></html>';
const T0 = '2026-12-18T22:00:00.000Z';
const T5 = '2026-12-18T22:05:00.000Z';
const T10 = '2026-12-18T22:10:00.000Z';
const T30 = '2026-12-18T22:30:00.000Z';

await test('home: 200 with shell and main script passes; missing parts and 500 fail', () => {
  assert.equal(checkHome(res(200), SHELL).ok, true);
  assert.equal(checkHome(res(200), '<html><body>maintenance</body></html>').ok, false);
  assert.equal(checkHome(res(200), '<div id="root"></div>').detail, 'main script missing');
  const r = checkHome(res(500), SHELL);
  assert.equal(r.ok, false);
  assert.equal(r.detail, 'HTTP 500');
});

await test('board: JSON with event passes; 502, non-JSON and no event fail', () => {
  assert.equal(checkBoard(res(200), JSON.stringify({ event: { name: 'x' }, teams: [] })).ok, true);
  assert.equal(checkBoard(res(502), '{}').detail, 'HTTP 502');
  assert.equal(checkBoard(res(200), '<html>').detail, 'not JSON');
  assert.equal(checkBoard(res(200), '{"error":"x"}').detail, 'no event in reply');
  assert.equal(checkBoard(res(410), '{"expired":true}').ok, false);
});

await test('admin: redirect to Access passes; open admin fails at once; other redirects fail', () => {
  assert.equal(checkAdmin(res(302, { Location: 'https://cmart.cloudflareaccess.com/cdn-cgi/access/login/fairwayslive.com?x=1' })).ok, true);
  assert.equal(checkAdmin(res(303, { Location: 'https://cmart.cloudflareaccess.com/' })).ok, true);
  const open = checkAdmin(res(200));
  assert.equal(open.ok, false);
  assert.equal(open.immediate, true);
  assert.equal(checkAdmin(res(302, { Location: 'https://evil.example/cloudflareaccess.com' })).ok, false);
  assert.equal(checkAdmin(res(302, { Location: 'https://cloudflareaccess.com.evil.example/' })).ok, false);
  assert.equal(checkAdmin(res(302)).ok, false);
  assert.equal(checkAdmin(res(500)).ok, false);
});

await test('one failure: no alert; two: one alert; three: no repeat; recovery: one alert', () => {
  const bad = { ok: false, detail: 'HTTP 502' };
  let s = nextState('board', null, { ok: true, detail: 'HTTP 200' }, T0);
  assert.equal(s.alert, null);
  assert.equal(s.state.status, 'ok');
  s = nextState('board', s.state, bad, T5);
  assert.equal(s.alert, null);
  assert.equal(s.state.status, 'ok');
  assert.equal(s.state.fails, 1);
  s = nextState('board', s.state, bad, T10);
  assert.ok(s.alert);
  assert.equal(s.state.status, 'down');
  assert.match(s.alert.title, /down$/);
  assert.match(s.alert.body, /failed twice in a row: HTTP 502/);
  s = nextState('board', s.state, bad, T10);
  assert.equal(s.alert, null, 'no repeat while down');
  assert.equal(s.state.fails, 3);
  s = nextState('board', s.state, { ok: true, detail: 'HTTP 200' }, T30);
  assert.ok(s.alert);
  assert.match(s.alert.title, /back up$/);
  assert.match(s.alert.body, /30 min/);
  assert.equal(s.state.status, 'ok');
  assert.equal(s.state.fails, 0);
  s = nextState('board', s.state, { ok: true }, T30);
  assert.equal(s.alert, null);
});

await test('a single blip that recovers never pushes', () => {
  let s = nextState('home', null, { ok: false, detail: 'timeout' }, T0);
  assert.equal(s.alert, null);
  s = nextState('home', s.state, { ok: true }, T5);
  assert.equal(s.alert, null);
  assert.equal(s.state.fails, 0);
});

await test('open admin alerts on the first failure, urgent', () => {
  const s = nextState('admin', null, checkAdmin(res(200)), T0);
  assert.ok(s.alert);
  assert.equal(s.alert.priority, 'urgent');
  assert.equal(s.state.status, 'down');
});

await test('detail is short and has no response body', () => {
  const s = nextState('home', null, { ok: false, detail: 'x'.repeat(500) }, T0);
  assert.equal(s.state.last_detail.length, 200);
});

await test('crons map to the right jobs', () => {
  assert.deepEqual(jobsFor(CRONS.CHECKS), ['checks']);
  assert.deepEqual(jobsFor(CRONS.SWEEP), ['sweep']);
  assert.deepEqual(jobsFor(CRONS.MAIL), ['mail']);
  assert.deepEqual(jobsFor(CRONS.BACKUP), ['backup']);
  assert.deepEqual(jobsFor('0 0 * * *'), []);
  const toml = readFileSync(new URL('../workers/fairways-ops/wrangler.toml', import.meta.url), 'utf8');
  for (const c of Object.values(CRONS)) assert.ok(toml.includes(`"${c}"`), `wrangler.toml cron ${c}`);
});

// Fake D1 with just monitor_state.
function fakeDb({ missing = false } = {}) {
  const rows = new Map();
  return {
    rows,
    prepare(sql) {
      return {
        bind(...a) {
          return {
            async first() {
              if (missing) throw new Error('no such table: monitor_state');
              return sql.startsWith('SELECT') ? (rows.get(a[0]) || null) : null;
            },
            async run() {
              if (missing) throw new Error('no such table: monitor_state');
              const [check_id, status, fails, last_ok_at, last_fail_at, last_detail, updated_at] = a;
              rows.set(check_id, { check_id, status, fails, last_ok_at, last_fail_at, last_detail, updated_at });
              return { meta: { changes: 1 } };
            },
          };
        },
      };
    },
  };
}

function fakeFetch(map) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (String(url).startsWith('https://ntfy.sh/')) return new Response('', { status: 200 });
    const h = map(String(url), init);
    if (h instanceof Error) throw h;
    return h;
  };
  fn.calls = calls;
  return fn;
}

// FL-85: the first check run with a working topic also sends one "outage
// alerts on" proof push and writes an 'alerts' row; outage counts skip it.
const outage = (f) => f.calls.filter((c) => c.url.startsWith('https://ntfy.sh/') && c.init.headers?.Title !== 'Fairways Live: outage alerts on');
const env = (db, extra = {}) => ({ DB: db, ALERT_TOPIC_SECRET: 'madeup-test-topic-Rt8Kp3Wn6Yb1', SITE: 'https://fairwayslive.com', MONITOR_BOARD: '/api/public/org/o/event/e/leaderboard', ...extra });
const healthy = (url) => {
  if (url.endsWith('/admin')) return new Response(null, { status: 302, headers: { Location: 'https://cmart.cloudflareaccess.com/cdn-cgi/access/login' } });
  if (url.endsWith('/leaderboard')) return new Response(JSON.stringify({ event: {} }), { status: 200 });
  return new Response(SHELL, { status: 200 });
};

await test('runChecks: healthy site writes ok rows, no push, never follows the Access redirect', async () => {
  _resetMemory();
  const db = fakeDb();
  const f = fakeFetch(healthy);
  await runChecks(env(db), { fetcher: f, nowIso: T0 });
  assert.deepEqual([...db.rows.keys()].sort(), ['admin', 'alerts', 'board', 'home']);
  for (const r of db.rows.values()) assert.equal(r.status, 'ok');
  assert.equal(outage(f).length, 0);
  const adminCall = f.calls.find((c) => c.url.endsWith('/admin'));
  assert.equal(adminCall.init.redirect, 'manual');
  assert.ok(!f.calls.some((c) => c.url.includes('cloudflareaccess.com')), 'Access redirect followed');
  for (const c of f.calls) assert.ok(!c.init.headers?.Cookie && !c.init.headers?.Authorization, 'monitor sends no cookies or tokens');
});

await test('runChecks: board down twice pushes one ntfy with no URL or body', async () => {
  _resetMemory();
  const db = fakeDb();
  const broken = (url) => (url.endsWith('/leaderboard') ? new Response('<html>error 1101 secret stack</html>', { status: 502 }) : healthy(url));
  const f = fakeFetch(broken);
  await runChecks(env(db), { fetcher: f, nowIso: T0 });
  await runChecks(env(db), { fetcher: f, nowIso: T5 });
  await runChecks(env(db), { fetcher: f, nowIso: T10 });
  const pushes = outage(f);
  assert.equal(pushes.length, 1);
  assert.equal(pushes[0].url, 'https://ntfy.sh/madeup-test-topic-Rt8Kp3Wn6Yb1');
  assert.match(pushes[0].init.headers.Title, /live leaderboard API down/);
  assert.ok(!/secret|https?:\/\//.test(pushes[0].init.body), `push body: ${pushes[0].init.body}`);
  assert.equal(db.rows.get('board').status, 'down');
  await runChecks(env(db), { fetcher: fakeFetch(healthy), nowIso: T30 });
  assert.equal(db.rows.get('board').status, 'ok');
});

await test('runChecks: empty MONITOR_BOARD turns the board check off, no fetch, no push', async () => {
  _resetMemory();
  const db = fakeDb();
  const f = fakeFetch(healthy);
  for (const t of [T0, T5, T10]) await runChecks(env(db, { MONITOR_BOARD: '' }), { fetcher: f, nowIso: t });
  assert.equal(db.rows.get('board').status, 'ok');
  assert.equal(db.rows.get('board').last_detail, 'off: no event set');
  assert.ok(!f.calls.some((c) => c.url.includes('/leaderboard')), 'board fetched with no MONITOR_BOARD');
  assert.equal(outage(f).length, 0);
});

await test('runChecks: timeouts and network errors count as failures', async () => {
  _resetMemory();
  const db = fakeDb();
  const f = fakeFetch((url) => (url.endsWith('/') ? Object.assign(new Error('timed out'), { name: 'TimeoutError' }) : healthy(url)));
  await runChecks(env(db), { fetcher: f, nowIso: T0 });
  assert.equal(db.rows.get('home').fails, 1);
  assert.equal(db.rows.get('home').last_detail, 'timeout');
});

await test('runChecks: without the monitor_state table it keeps state in memory and still alerts', async () => {
  _resetMemory();
  const db = fakeDb({ missing: true });
  const broken = (url) => (url.endsWith('/') ? new Response('down', { status: 503 }) : healthy(url));
  const f = fakeFetch(broken);
  await runChecks(env(db), { fetcher: f, nowIso: T0 });
  await runChecks(env(db), { fetcher: f, nowIso: T5 });
  assert.equal(outage(f).length, 1);
});

await test('sweep job runs the FL-19 sweep (limit 50) and records counts, no slugs', async () => {
  _resetMemory();
  const db = fakeDb();
  let seen = null;
  const sweep = async (e, o) => { seen = { e, o }; return { enabled: true, expired: 3, rounds_removed: 2, groups_removed: 1 }; };
  await runSweepJob(env(db, { FREE_RETENTION_ENABLED: '1' }), { fetcher: fakeFetch(healthy), nowIso: T0, sweep });
  assert.equal(seen.e.FREE_RETENTION_ENABLED, '1');
  assert.equal(seen.o.limit, 50);
  assert.equal(db.rows.get('sweep').status, 'ok');
  assert.equal(db.rows.get('sweep').last_detail, 'cleared 2 rounds, 1 groups');
});

await test('sweep errors push after two runs in a row', async () => {
  _resetMemory();
  const db = fakeDb();
  const f = fakeFetch(healthy);
  const sweep = async () => { throw new Error('D1 overloaded'); };
  await runSweepJob(env(db), { fetcher: f, nowIso: T0, sweep });
  assert.equal(f.calls.length, 0);
  await runSweepJob(env(db), { fetcher: f, nowIso: T5, sweep });
  assert.equal(outage(f).length, 1);
});

await test('sweep job against a real database shape runs the real sweep in test mode', async () => {
  _resetMemory();
  const db = fakeDb();
  // The real runSweep with the delete switched off only reads; give it an
  // empty answer for its queries.
  const realish = {
    ...db,
    prepare(sql) {
      if (sql.includes('monitor_state')) return db.prepare(sql);
      return { bind: () => ({ all: async () => ({ results: [] }), first: async () => null, run: async () => ({}) }) };
    },
  };
  await runSweepJob({ DB: realish, FREE_RETENTION_ENABLED: '' }, { fetcher: fakeFetch(healthy), nowIso: T0 });
  assert.equal(db.rows.get('sweep').last_detail, 'test mode: 0 expired, nothing deleted');
});

await test('mail job: health ok is ok; a broken mail Worker pushes at once', async () => {
  _resetMemory();
  const db = fakeDb();
  const f = fakeFetch(healthy);
  const asked = [];
  const good = { fetch: async (u, i) => { asked.push({ u, i }); return new Response('ok'); } };
  await runMailJob(env(db, { MAIL_WORKER: good }), { fetcher: f, nowIso: T0 });
  assert.equal(db.rows.get('mail').status, 'ok');
  assert.equal(asked[0].u, 'https://fairways-mail/health');
  assert.equal(asked[0].i.method, undefined, 'GET, never a send');
  const bad = { fetch: async () => new Response('bad', { status: 500 }) };
  await runMailJob(env(db, { MAIL_WORKER: bad }), { fetcher: f, nowIso: T5 });
  assert.equal(db.rows.get('mail').status, 'down');
  assert.equal(outage(f).length, 1);
});

await test('scheduled() runs the job for its cron; fetch answers 404', async () => {
  _resetMemory();
  const waits = [];
  const db = fakeDb();
  const prevFetch = globalThis.fetch;
  globalThis.fetch = fakeFetch(healthy);
  try {
    await worker.scheduled({ cron: CRONS.CHECKS }, env(db), { waitUntil: (p) => waits.push(p) });
    await Promise.all(waits);
  } finally { globalThis.fetch = prevFetch; }
  assert.equal(db.rows.size, 4, 'home, board, admin and the alerts setting');
  assert.equal((await worker.fetch(new Request('https://x/'))).status, 404);
  const none = await runJobs('1 2 3 4 5', env(db));
  assert.deepEqual(none, {});
});

await test('fairways-ops has no public address; site config never lost its crons', () => {
  const toml = readFileSync(new URL('../workers/fairways-ops/wrangler.toml', import.meta.url), 'utf8');
  assert.match(toml, /^workers_dev = false$/m);
  assert.ok(!/^\s*routes?\s*=/m.test(toml) && !/\[\[routes\]\]/.test(toml), 'no routes');
  assert.match(toml, /^name = "fairways-ops"$/m);
  const site = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  const id = site.match(/database_id = "([^"]+)"/)[1];
  assert.ok(toml.includes(`database_id = "${id}"`), 'same database as the site');
});

await test('fairways-mail GET /health answers ok without sending', async () => {
  const src = readFileSync(new URL('../workers/fairways-mail/worker.js', import.meta.url), 'utf8')
    .replace('import { EmailMessage } from "cloudflare:email";', 'class EmailMessage { constructor(...a) { this.a = a; } }');
  const dir = mkdtempSync(join(tmpdir(), 'fwmail-'));
  const file = join(dir, 'worker.mjs');
  writeFileSync(file, src);
  const mod = (await import(file)).default;
  let sends = 0;
  const env = { EMAIL: { send: async () => { sends++; } } };
  const r = await mod.fetch(new Request('https://fairways-mail/health'), env);
  assert.equal(r.status, 200);
  assert.equal(await r.text(), 'ok');
  assert.equal(sends, 0);
  const other = await mod.fetch(new Request('https://fairways-mail/other'), env);
  assert.equal(other.status, 405);
  assert.equal(sends, 0);
});

if (failed) { out(`${failed} failed`); process.exit(1); }
