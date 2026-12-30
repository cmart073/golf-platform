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

// The site sends at most 6 alerts per 10 minutes, so each test starts 11
// minutes after the one before.
let ahead = 0; const RealDate = Date;
globalThis.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + ahead); } static now() { return RealDate.now() + ahead; } };

let passed = 0; let failed = 0;
async function test(name, fn) {
  _resetMemory(); ahead += 11 * 60000;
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
  const w = { db: d1(), ntfy: 200, home: 200, build, siteTopic, opsTopic, pushes: [], accepted: [], siteCalls: [], nip: 0, asked: 0, t: Date.now() };
  w.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    if (u.hostname === 'ntfy.sh' && u.pathname === '/v1/health') { // a question, never a message
      w.asked++;
      assert.ok(!init.body && !init.method, 'the health question sends nothing');
      if (['no answer', 'late'].includes(w.ntfy)) throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
      return new Response('{}', { status: typeof w.ntfy === 'number' ? w.ntfy : 200 });
    }
    if (u.hostname === 'ntfy.sh') {
      const p = { topic: decodeURIComponent(u.pathname.slice(1)), title: init.headers.Title, priority: init.headers.Priority, body: String(init.body) };
      w.pushes.push(p);
      const answer = typeof w.ntfy === 'function' ? w.ntfy(p) : w.ntfy;
      if (answer === 'late') w.accepted.push(p); // ntfy took it, we never heard
      if (answer === 'late' || answer === 'no answer') throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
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

// ---- After Test Guy's and Review Guy's checks (Dec 29) ------------------------
await test('ntfy takes an alert but never answers in time: one copy while it is slow, one more when it recovers', async () => {
  const w = world(); await settled(w); w.ntfy = 'late'; w.home = 503;
  const msg = uniq('slow one'); await w.crash(msg);
  for (let i = 0; i < 60; i++) { await w.tick(); if (i % 4 === 0) _resetMemory(); }
  assert.equal(w.accepted.filter((p) => p.body.includes(msg)).length, 1, 'site error while slow');
  assert.equal(w.accepted.filter((p) => /page down/.test(p.title)).length, 1, 'outage while slow');
  w.ntfy = 200; for (let i = 0; i < 5; i++) await w.tick();
  assert.ok(w.accepted.filter((p) => p.body.includes(msg)).length <= 2); assert.equal(rows(w.db, 'waiting:%').length, 0);
});
await test('ntfy says healthy but every push stays unanswered: at most 12 copies a day', async () => {
  const w = world(); await settled(w); w.ntfy = (p) => 'late'; w.home = 503; const msg = uniq('odd one'); await w.crash(msg);
  for (let i = 0; i < 288; i++) { await w.tick(); if (i % 3 === 0) _resetMemory(); }
  for (const re of [new RegExp(msg), /page down/]) { const c = w.accepted.filter((p) => re.test(p.title + p.body)).length; assert.ok(c >= 1 && c <= 12, `${re}: ${c}`); }
});
await test('healthy but unanswered after a release: the two test messages stay under 12 a day as well', async () => {
  const w = world(); w.ntfy = () => 'late';
  for (let i = 0; i < 288; i++) { await w.tick(); if (i % 3 === 0) _resetMemory(); }
  for (const re of [/outage alerts on/, /site alerts on/, /not proven/]) { const c = w.accepted.filter((p) => re.test(p.title)).length; assert.ok(c <= 12, `${re}: ${c}`); }
});
await test('no health question while nothing unanswered is waiting', async () => {
  const w = world(); await settled(w); w.ntfy = 522; await w.crash(uniq('q')); await w.tick(); await w.tick();
  assert.equal(w.asked, 0);
});
await test('a stranger using up the shared address limit does not stop the monitor testing the site', async () => {
  const w = world(); const f = w.fetch;
  const shared = (url, init = {}) => (String(url).includes('client-error') ? w.site(new Request(String(url), { method: init.method, body: init.body, headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '2a06:98c0:3600::103' } })) : f(url, init));
  for (let i = 0; i < 12; i++) await shared('https://fairwayslive.com/api/public/client-error', { method: 'POST', body: JSON.stringify({ page: '/x', message: uniq('junk') }) });
  await runChecks(w.env(), { fetcher: shared, nowIso: new Date(w.t).toISOString() });
  assert.equal(row(w.db, 'site_alerts').status, 'ok');
});
await test('forged proofs still count against the stranger\'s own limit', async () => {
  const w = world(); let last;
  for (let i = 0; i < 12; i++) last = await w.site(new Request('https://fairwayslive.com/api/public/client-error', { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '10.99.0.1' }, body: JSON.stringify({ page: '/alert-test', proof: { nonce: 'x', mac: 'y' } }) }));
  assert.equal(last.status, 429); assert.equal(w.pushes.length, 0);
});
await test('a roster link\'s key is never in an alert, sent or waiting', async () => {
  const w = world(); await settled(w); const KEY = 'RosterKey_9aBcDeFg';
  await w.crash(uniq('r'), `/api/public/roster/${KEY}`); w.ntfy = 522; await w.crash(uniq('r'), `/api/public/roster/${KEY}`);
  await w.fetch('https://fairwayslive.com/api/public/client-error', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ page: `/roster/${KEY}`, message: uniq('r') }) });
  assert.equal(rows(w.db, 'waiting:site:%').length, 2);
  assert.ok(!JSON.stringify([w.pushes, rows(w.db)]).includes(KEY));
});
await test('a very long address does not push the error text out of a late alert', async () => {
  const w = world(); await settled(w); w.ntfy = 522; const msg = uniq('real reason'); await w.crash(msg, `/api/${'a'.repeat(9000)}`);
  w.ntfy = 200; await w.tick(); assert.ok(w.accepted[0].body.includes(msg));
});
await test('more errors than can wait: the phone is told there were more', async () => {
  const { holdSiteAlert } = await import('../functions/_alert_queue.js');
  const w = world(); await settled(w); const said = [];
  for (let i = 0; i < 25; i++) said.push(await holdSiteAlert(w.db, { place: 'GET /a', text: `GET /a\nserver #${i}#`, why: 'HTTP 522' }));
  assert.equal(said.filter(Boolean).length, 20);
  assert.equal(await holdSiteAlert(w.db, { place: 'GET /a', text: 'GET /a\nserver #3#', why: 'HTTP 522' }), true, 'one that waits already is still waiting');
  for (let i = 0; i < 6; i++) await w.tick();
  const all = w.accepted.map((p) => p.body).join('\n');
  for (let i = 0; i < 20; i++) assert.ok(all.includes(`server #${i}#`));
  assert.equal(all.match(/More server errors/g).length, 1);
});
await test('one message ntfy will not take does not hold back the others', async () => {
  const w = world(); await settled(w); w.ntfy = 522; const bad = uniq('bad'); const good = uniq('good'); await w.crash(bad); await w.crash(good);
  w.ntfy = (p) => (p.body.includes(bad) ? 400 : 200); await w.tick(); await w.tick();
  assert.equal(w.accepted.filter((p) => p.body.includes(good)).length, 1); assert.equal(rows(w.db, 'waiting:%').length, 1);
});
await test('database and ntfy both failing: no line is lost and "down" is not the last word', async () => {
  const w = world(); await settled(w); w.ntfy = 522; w.home = 503; await w.tick(); await w.tick(); // "down" waits in the table
  w.db.broken = () => true; w.home = 200; await w.tick(); // "back up" only in memory
  w.db.broken = null; w.ntfy = 200; await w.tick(); await w.tick();
  let home = w.accepted.filter((p) => /home page/.test(p.title));
  assert.match(home.at(-1).title, /back up/); assert.match(home.map((p) => p.body).join(), /failed twice/);
  _resetMemory(); const v = world(); await settled(v); v.ntfy = 522; v.home = 503; await v.tick(); await v.tick();
  v.db.broken = () => true; v.home = 200; v.ntfy = 200; await v.tick(); // "back up" gets out alone
  v.db.broken = null; await v.tick(); await v.tick();
  home = v.accepted.filter((p) => /home page/.test(p.title));
  assert.match(home.at(-1).title, /back up/); assert.match(home.map((p) => p.body).join(), /failed twice/);
});

await test('runJobs still runs when the new parts throw', async () => {
  const w = world(); w.db.prepare = () => { throw new Error('gone'); };
  const out = await runJobs('*/5 * * * *', w.env(), { fetcher: w.fetch });
  assert.ok(out.checks.home);
});

console.log(`alert-retry: ${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
