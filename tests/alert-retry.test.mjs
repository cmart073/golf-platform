// FL-87: a refused phone alert is kept and sent again until ntfy takes it,
// and the outage monitor tests the site's own alerts by itself. Real
// endpoints and the real monitor, a real SQLite database built from
// migrations/, made-up values and a fake network. Nothing leaves here.
// Run: node tests/alert-retry.test.mjs
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onRequest as siteGate } from '../functions/_middleware.js';
import { onRequestPost as clientError } from '../functions/api/public/client-error.js';
import { runChecks, runMailJob, runJobs, _resetMemory } from '../workers/fairways-ops/worker.js';
import { runBackup } from '../workers/fairways-ops/backup.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const TOPIC = 'madeup-retry-topic-Kd8Wq2Lp5Zx7Vb3N';
const OTHER = 'madeup-other-topic-Hs4Jm9Tc6Rf1Yg8P';
console.error = () => {}; console.warn = () => {}; console.log = ((l) => (...a) => { if (/^(PASS|FAIL|alert-retry)/.test(String(a[0]))) l(...a); })(console.log);

let passed = 0; let failed = 0;
async function test(name, fn) {
  _resetMemory();
  try { await fn(); passed++; console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '\n  ', e.message); }
}

function d1() {
  const db = new DatabaseSync(':memory:');
  const dir = join(root, 'migrations');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) db.exec(readFileSync(join(dir, f), 'utf8'));
  const out = { raw: db, broken: null };
  const guard = (sql) => { if (out.broken && out.broken(sql)) throw new Error('D1 down'); };
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async (col) => { guard(sql); const r = db.prepare(sql).get(...args) ?? null; return col && r ? r[col] : r; },
    all: async () => { guard(sql); return { results: db.prepare(sql).all(...args) }; },
    run: async () => { guard(sql); const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) }, results: [] }; },
  });
  out.prepare = (sql) => stmt(sql);
  out.batch = async (l) => Promise.all(l.map((s) => s.run()));
  return out;
}
const rows = (db, like = '%') => db.raw.prepare('SELECT * FROM monitor_state WHERE check_id LIKE ? ORDER BY check_id').all(like);
const row = (db, id) => db.raw.prepare('SELECT * FROM monitor_state WHERE check_id = ?').get(id);

// One made-up world: the site (real endpoints), ntfy (takes or refuses) and
// the monitor, all on one database.
function world({ siteTopic = TOPIC, opsTopic = TOPIC, build = 'abc1234-k1' } = {}) {
  const w = { db: d1(), ntfy: 200, home: 200, build, siteTopic, opsTopic, pushes: [], accepted: [], siteCalls: [], nip: 0, t: Date.now() };
  w.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    if (u.hostname === 'ntfy.sh') {
      const p = { topic: decodeURIComponent(u.pathname.slice(1)), title: init.headers.Title, priority: init.headers.Priority, body: String(init.body) };
      w.pushes.push(p);
      const answer = typeof w.ntfy === 'function' ? w.ntfy(p) : w.ntfy;
      if (answer === 'no answer') throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
      if (answer < 300) w.accepted.push(p);
      return new Response('{}', { status: answer });
    }
    assert.equal(u.hostname, 'fairwayslive.com', `unexpected request to ${u.hostname}`);
    if (w.home !== 200 && u.pathname === '/') return new Response('down', { status: w.home });
    if (u.pathname === '/admin') return new Response(null, { status: 302, headers: { Location: 'https://t.cloudflareaccess.com/login' } });
    if (u.pathname === '/version.json' && w.build) return Response.json({ build: w.build });
    if (u.pathname === '/api/public/client-error') {
      w.siteCalls.push(String(init.body));
      const headers = new Headers(init.headers); headers.set('CF-Connecting-IP', `10.7.0.${++w.nip}`);
      return w.site(new Request(u, { ...init, headers }));
    }
    return new Response('<div id="root"></div><script src="/assets/index-a1.js"></script>');
  };
  w.siteEnv = () => ({ DB: w.db, ALERT_TOPIC_SECRET: w.siteTopic });
  w.site = async (request, next) => {
    const waits = [];
    const ctx = { request, env: w.siteEnv(), waitUntil: (p) => waits.push(p) };
    const res = await siteGate({ ...ctx, next: next || (() => clientError(ctx)) });
    await Promise.all(waits);
    return res;
  };
  // A visitor's request that makes the server fail.
  w.crash = (message, path = '/api/public/x') => w.site(new Request(`https://fairwayslive.com${path}`), async () => { throw new Error(message); });
  w.browserError = (message) => w.fetch('https://fairwayslive.com/api/public/client-error', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ page: '/o/x', message }) });
  w.env = () => ({ DB: w.db, SITE: 'https://fairwayslive.com', MONITOR_BOARD: '', ALERT_TOPIC_SECRET: w.opsTopic });
  w.tick = async (min = 5) => { w.t += min * 60000; await runChecks(w.env(), { fetcher: w.fetch, nowIso: new Date(w.t).toISOString() }); };
  w.titles = () => w.accepted.map((p) => p.title);
  globalThis.fetch = w.fetch;
  return w;
}
const settled = async (w) => { await w.tick(); await w.tick(); w.pushes.length = 0; w.accepted.length = 0; };
let n = 0;
const uniq = (s) => `${s} ${++n}`;

// ---- A refused alert is not lost -------------------------------------------
for (const refusal of [522, 429, 'no answer']) {
  await test(`outage alert refused (${refusal}): kept, sent again, arrives once`, async () => {
    const w = world(); await settled(w);
    w.ntfy = refusal; w.home = 503;
    await w.tick(); await w.tick();
    assert.equal(w.accepted.length, 0);
    _resetMemory(); // Cloudflare starts a fresh copy
    await w.tick();
    w.ntfy = 200;
    await w.tick(); await w.tick(); await w.tick();
    const downs = w.accepted.filter((p) => /home page down/.test(p.title));
    assert.equal(downs.length, 1, JSON.stringify(w.titles()));
    assert.match(downs[0].body, /failed twice in a row: HTTP 503/);
    assert.match(downs[0].body, /CT/, 'a late alert says when it happened');
    assert.equal(rows(w.db, 'waiting:%').length, 0, 'nothing left waiting');
  });
}

await test('site down and back before ntfy answers: one message that tells both, never "down" as the last word', async () => {
  const w = world(); await settled(w);
  w.ntfy = 522; w.home = 503; await w.tick(); await w.tick();
  w.home = 200; await w.tick();
  w.ntfy = 200; await w.tick(); await w.tick();
  const home = w.accepted.filter((p) => /home page/.test(p.title));
  assert.equal(home.length, 1, JSON.stringify(w.titles()));
  assert.match(home[0].title, /back up/);
  assert.match(home[0].body, /failed twice/); assert.match(home[0].body, /back up after/);
});

await test('daily mail check and weekly backup alerts are kept too', async () => {
  const w = world(); await settled(w); w.ntfy = 522;
  await runMailJob({ ...w.env(), MAIL_WORKER: { fetch: async () => new Response('x', { status: 500 }) } }, { fetcher: w.fetch });
  await runBackup({ DB: w.db, ALERT_TOPIC_SECRET: TOPIC }, { fetchFn: w.fetch });
  assert.equal(w.accepted.length, 0);
  w.ntfy = 200; await w.tick();
  assert.deepEqual(w.titles().sort(), ['Fairways Live: backup failed', 'Fairways Live: request email Worker down']);
});

await test('site error refused: the monitor sends it for the site, once', async () => {
  const w = world(); await settled(w); w.ntfy = 522;
  const msg = uniq('db exploded');
  assert.equal((await w.crash(msg, '/api/score/SECRETTOKEN1/holes')).status, 500, 'the visitor still gets the plain answer');
  await w.tick();
  assert.equal(w.accepted.length, 0);
  w.ntfy = 200; await w.tick(); await w.tick();
  const got = w.accepted.filter((p) => p.body.includes(msg));
  assert.equal(got.length, 1); assert.match(got[0].title, /error/i);
  assert.ok(!JSON.stringify(w.pushes).includes('SECRETTOKEN1'), 'scorecard link leaked');
  assert.ok(!JSON.stringify(rows(w.db)).includes('SECRETTOKEN1'));
});

await test('an alert ntfy takes the first time is not kept or repeated', async () => {
  const w = world(); await settled(w);
  const msg = uniq('plain error'); await w.crash(msg);
  assert.equal(rows(w.db, 'waiting:%').length, 0);
  await w.tick(); await w.tick();
  assert.equal(w.accepted.filter((p) => p.body.includes(msg)).length, 1);
});

await test('several held site errors come as one message', async () => {
  const w = world(); await settled(w); w.ntfy = 522;
  const a = uniq('err a'); const b = uniq('err b'); await w.crash(a); await w.crash(b);
  w.ntfy = 200; await w.tick();
  assert.equal(w.accepted.length, 1, JSON.stringify(w.titles()));
  assert.ok(w.accepted[0].body.includes(a) && w.accepted[0].body.includes(b));
  assert.ok(new TextEncoder().encode(w.accepted[0].body).length <= 4000, 'ntfy turns anything over 4,096 bytes into a file');
});

await test('strangers posting browser errors while ntfy is out cannot fill the table or hide a real server error', async () => {
  const { holdSiteAlert } = await import('../functions/_alert_queue.js');
  const w = world(); await settled(w);
  for (let i = 0; i < 300; i++) await holdSiteAlert(w.db, { place: 'browser /x', text: `browser /x\njunk ${i} ${'é'.repeat(600)}` });
  await holdSiteAlert(w.db, { place: 'GET /api/x', text: 'GET /api/x\nreal server error' });
  assert.ok(rows(w.db, 'waiting:%').length <= 31, `${rows(w.db, 'waiting:%').length} rows`);
  await w.tick();
  assert.match(w.accepted[0].body, /real server error/, 'server errors go first');
  for (const p of w.accepted) assert.ok(new TextEncoder().encode(p.body).length <= 4000);
  for (let i = 0; i < 8; i++) await w.tick();
  assert.equal(rows(w.db, 'waiting:%').length, 0);
});

await test('previews never keep an alert (they share the live database)', async () => {
  const w = world(); w.ntfy = 522;
  await siteGate({ request: new Request('https://abc.golf-platform.pages.dev/api/x'), env: w.siteEnv(), waitUntil: () => {}, next: async () => { throw new Error(uniq('preview')); } });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(rows(w.db, 'waiting:%').length, 0);
});

// ---- Never a storm of repeats ----------------------------------------------
await test('database cannot save after ntfy took a kept alert: this copy never repeats it', async () => {
  const w = world(); await settled(w); w.ntfy = 522; w.home = 503; await w.tick(); await w.tick();
  w.db.broken = (sql) => /^\s*DELETE/i.test(sql); w.ntfy = 200;
  for (let i = 0; i < 6; i++) await w.tick();
  assert.equal(w.accepted.filter((p) => /home page down/.test(p.title)).length, 1, JSON.stringify(w.titles()));
  w.db.broken = null; await w.tick();
  assert.equal(rows(w.db, 'waiting:%').length, 0);
});
await test('database cannot write at all: a kept alert is not pushed again and again', async () => {
  const w = world(); await settled(w); w.ntfy = 522; w.home = 503; await w.tick(); await w.tick();
  _resetMemory(); w.ntfy = 200; w.db.broken = (sql) => !/^\s*SELECT/i.test(sql);
  for (let i = 0; i < 6; i++) { await w.tick(); }
  assert.ok(w.accepted.filter((p) => /failed twice/.test(p.body)).length <= 1, JSON.stringify(w.titles()));
});
await test('database fully down: a new outage alert still goes out, and is tried again if refused', async () => {
  const w = world(); await settled(w); w.db.broken = () => true; w.home = 503; w.ntfy = 522;
  await w.tick(); await w.tick();
  w.ntfy = 200; await w.tick(); await w.tick();
  assert.equal(w.accepted.filter((p) => /home page down/.test(p.title)).length, 1, JSON.stringify(w.titles()));
});

await test('Ops Watch can see alerts waiting, the last refusal, and an alert given up after 3 days', async () => {
  const w = world(); await settled(w);
  w.ntfy = 522; w.home = 503; await w.tick(); await w.tick();
  let q = row(w.db, 'alert_queue');
  assert.equal(q.status, 'waiting'); assert.match(q.last_detail, /1 .*HTTP 522/); assert.ok(q.last_fail_at);
  for (let i = 0; i < 75; i++) await w.tick(60);
  q = row(w.db, 'alert_queue');
  assert.equal(q.status, 'lost', q.last_detail); assert.equal(rows(w.db, 'waiting:%').length, 0);
  assert.equal(row(w.db, 'alerts').status, 'ok', 'the alert name itself is still proven');
});
await test('Ops Watch: goes back to ok once everything was accepted', async () => {
  const w = world(); await settled(w);
  w.ntfy = 522; await w.crash(uniq('x')); await w.tick(); assert.equal(row(w.db, 'alert_queue').status, 'waiting');
  w.ntfy = 200; await w.tick(); assert.equal(row(w.db, 'alert_queue').status, 'ok');
  assert.ok(!JSON.stringify(rows(w.db)).includes(TOPIC), 'the alert name is never stored');
});

// ---- The site's alerts test themselves --------------------------------------
await test('after a release the monitor makes the site send one quiet message, once', async () => {
  const w = world();
  for (let i = 0; i < 4; i++) { await w.tick(); _resetMemory(); }
  const t = w.accepted.filter((p) => /site alerts on/.test(p.title));
  assert.equal(t.length, 1, JSON.stringify(w.titles()));
  assert.equal(t[0].priority, 'low'); assert.equal(t[0].topic, TOPIC);
  assert.equal(row(w.db, 'site_alerts').status, 'ok');
  assert.ok(!w.siteCalls.join().includes(TOPIC), 'the alert name is never sent to the site');
  w.build = 'def5678-k2'; await w.tick(); await w.tick();
  assert.equal(w.accepted.filter((p) => /site alerts on/.test(p.title)).length, 2, 'a new release is tested again');
});

await test('site test refused by ntfy: tried again until accepted, then ok', async () => {
  const w = world(); w.ntfy = 522;
  await w.tick(); await w.tick();
  assert.equal(row(w.db, 'site_alerts').status, 'unproved'); assert.match(row(w.db, 'site_alerts').last_detail, /HTTP 522/);
  assert.equal(rows(w.db, 'waiting:%').length, 0, 'a test is never kept as an alert');
  w.ntfy = 200; await w.tick(); await w.tick();
  assert.equal(row(w.db, 'site_alerts').status, 'ok');
  assert.equal(w.accepted.filter((p) => /site alerts on/.test(p.title)).length, 1);
});

for (const [what, siteTopic, says] of [['a different name', OTHER, /different/], ['no name', '', /missing/]]) {
  await test(`the site has ${what}: row says off, one alert on the phone, nothing sent elsewhere`, async () => {
    const w = world({ siteTopic });
    for (let i = 0; i < 15; i++) { await w.tick(); _resetMemory(); }
    const r = row(w.db, 'site_alerts'); assert.equal(r.status, 'off'); assert.match(r.last_detail, says);
    assert.equal(w.accepted.filter((p) => /site alerts off/.test(p.title)).length, 1, JSON.stringify(w.titles()));
    assert.ok(w.pushes.every((p) => p.topic === TOPIC));
    w.siteTopic = TOPIC; await w.tick(65); assert.equal(row(w.db, 'site_alerts').status, 'ok', 'fixed: proven by itself');
  });
}

await test('site down, no build id, or database down: no test is sent', async () => {
  let w = world(); w.home = 503; await w.tick(); assert.equal(w.siteCalls.length, 0);
  _resetMemory(); w = world({ build: null }); await w.tick(); assert.equal(w.siteCalls.length, 0, 'an older site version is left alone');
  _resetMemory(); w = world(); w.db.broken = () => true; for (let i = 0; i < 4; i++) await w.tick(); assert.equal(w.siteCalls.length, 0);
  _resetMemory(); w = world(); w.db.broken = (s) => /INSERT INTO monitor_state/.test(s); for (let i = 0; i < 4; i++) await w.tick(); assert.equal(w.siteCalls.length, 0);
});

await test('a stranger cannot use the quiet test: wrong or old proof sends nothing and learns nothing more', async () => {
  const w = world(); await settled(w);
  const { makeProof } = await import('../functions/_alert_proof.js');
  const post = (proof) => w.fetch('https://fairwayslive.com/api/public/client-error', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ page: '/alert-test', message: uniq('t'), proof }) }).then((r) => r.json());
  const old = await makeProof(TOPIC, Date.now() - 60 * 60000);
  for (const p of [{}, 'x', null && 0, 5, [], { nonce: 'a', mac: 'b' }, await makeProof(OTHER), old, { ...(await makeProof(TOPIC)), nonce: `${Date.now()}-aaaaaaaaaaaaaaaa` }].filter((x) => x !== undefined && x !== null)) {
    const out = await post(p);
    assert.equal(out.sent, false, JSON.stringify(p)); assert.ok(!out.match);
  }
  assert.equal(w.pushes.length, 0);
  assert.equal((await post(await makeProof(TOPIC))).match, true);
});

await test('the build writes a build id and says not to cache it', async () => {
  const cfg = (await import('../vite.config.js')).default;
  const plugin = cfg.plugins.flat().find((p) => p?.name === 'fairways-version');
  const files = [];
  plugin.generateBundle.call({ emitFile: (f) => files.push(f) });
  assert.equal(files[0].fileName, 'version.json');
  assert.match(JSON.parse(files[0].source).build, /^[a-z0-9-]{3,40}$/);
});

await test('runJobs still runs when the new parts throw', async () => {
  const w = world(); w.db.prepare = () => { throw new Error('gone'); };
  const out = await runJobs('*/5 * * * *', w.env(), { fetcher: w.fetch });
  assert.ok(out.checks.home);
});

console.log(`alert-retry: ${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
