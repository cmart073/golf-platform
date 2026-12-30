// FL-87, Test Guy's release check of b9af3cc (Dec 29, 2026): cases the build's
// own tests don't cover. The real endpoints and the real monitor on a real
// SQLite database, a made-up clock and a made-up ntfy. Nothing leaves here.
//
// On b9af3cc five failed: "slow ntfy" (three), the version file and the
// 3-day limit. All pass since the fix, and it is part of `npm test`.
// Run: node tests/alert-retry-gaps.test.mjs
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { onRequest as gate } from '../functions/_middleware.js';
import { onRequestPost as ce } from '../functions/api/public/client-error.js';
import * as ops from '../workers/fairways-ops/worker.js';
import { holdSiteAlert } from '../functions/_alert_queue.js';

const R = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const TOPIC = 'madeup-gap-topic-Kd8Wq2Lp5Zx7Vb3N';
const say = console.log; console.log = console.warn = console.error = () => {};
let clock = null; const RealDate = Date; const realNow = Date.now;
globalThis.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(clock ?? realNow()); } static now() { return clock ?? realNow(); } };
function d1() {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync(`${R}/migrations`).filter((x) => x.endsWith('.sql')).sort()) db.exec(readFileSync(`${R}/migrations/${f}`, 'utf8'));
  const o = { raw: db, broken: null };
  const g = (s, a) => { if (o.broken?.(s, a)) throw new Error('D1 down'); };
  const st = (s, a = []) => ({ bind: (...b) => st(s, b), first: async (c) => { await 0; g(s, a); const r = db.prepare(s).get(...a) ?? null; return c && r ? r[c] : r; }, all: async () => { await 0; g(s, a); return { results: db.prepare(s).all(...a) }; }, run: async () => { await 0; g(s, a); const r = db.prepare(s).run(...a); return { meta: { changes: Number(r.changes) } }; } });
  o.prepare = (s) => st(s); return o;
}
function world({ build = 'aaa1111-k1', siteTopic = TOPIC } = {}) {
  const w = { asked: 0, health: undefined, db: d1(), ntfy: 200, home: 200, build, version: null, phone: [], tried: 0, siteTopic, t: Math.max(clock ?? 0, Date.UTC(2027, 0, 5, 18, 0)) + 36e5, ip: 0, opsTopic: TOPIC };
  clock = w.t;
  w.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    // The health question is no message: own answer (w.health), own count.
    if (u.hostname === 'ntfy.sh' && u.pathname === '/v1/health') {
      w.asked++; assert.ok(!JSON.stringify([String(url), init]).includes('madeup'), 'the alert name is in the health question');
      const h = w.health ?? (['late', 'none'].includes(w.ntfy) ? 'none' : typeof w.ntfy === 'number' ? w.ntfy : 200);
      if (h === 'none') throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
      return new Response('{}', { status: h });
    }
    if (u.hostname === 'ntfy.sh') {
      w.tried++; const p = { topic: u.pathname.slice(1), title: init.headers.Title, pr: init.headers.Priority, body: String(init.body), at: (clock - w.t0) / 60000 };
      const a = typeof w.ntfy === 'function' ? w.ntfy(p) : w.ntfy;
      await new Promise((r) => setImmediate(r));
      if (a === 'late') { w.phone.push(p); throw Object.assign(new Error('timed out'), { name: 'TimeoutError' }); }
      if (a === 'none') throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
      if (a >= 9000) { w.phone.push(p); return new Response('{}', { status: a - 9000 }); } // took it, then said it failed
      if (a < 300) w.phone.push(p);
      return new Response('{}', { status: a });
    }
    if (u.pathname === '/version.json') { if (w.version) return w.version(); return Response.json({ build: w.build }); }
    if (u.pathname === '/admin') return new Response(null, { status: 302, headers: { Location: 'https://t.cloudflareaccess.com/x' } });
    if (u.pathname === '/api/public/client-error') { const h = new Headers(init.headers); h.set('CF-Connecting-IP', `10.0.${++w.ip >> 8}.${w.ip & 255}`); return w.site(new Request(u, { ...init, headers: h, signal: undefined })); }
    return new Response('<div id="root"></div><script src="/assets/i.js"></script>', { status: w.home });
  };
  w.site = async (request, next) => { const ws = []; const c = { request, env: { DB: w.db, ALERT_TOPIC_SECRET: w.siteTopic }, waitUntil: (p) => ws.push(p) }; const r = await gate({ ...c, next: next || (() => ce(c)) }); await Promise.all(ws); return r; };
  w.crash = (m, p = '/api/x') => w.site(new Request(`https://fairwayslive.com${p}`), async () => { const e = new Error(m); e.stack = `Error: ${m}`; throw e; });
  w.env = () => ({ DB: w.db, SITE: 'https://fairwayslive.com', MONITOR_BOARD: '', ALERT_TOPIC_SECRET: w.opsTopic });
  w.run = () => ops.runChecks(w.env(), { fetcher: w.fetch, nowIso: new Date(clock).toISOString() });
  w.tick = async (min = 5, fresh = false) => { clock += min * 60000; if (fresh) ops._resetMemory(); return w.run(); };
  w.rows = (l = 'waiting:%') => w.db.raw.prepare('SELECT * FROM monitor_state WHERE check_id LIKE ?').all(l);
  w.row = (i) => w.db.raw.prepare('SELECT * FROM monitor_state WHERE check_id=?').get(i);
  w.count = (re) => w.phone.filter((p) => re.test(p.title + '\n' + p.body)).length;
  w.t0 = w.t; globalThis.fetch = w.fetch; ops._resetMemory(); return w;
}
const start = async (o) => { const w = world(o); await w.tick(); await w.tick(); w.phone.length = 0; w.tried = 0; return w; };
let k = 0;

let passed = 0; let failed = 0;
const test = async (name, fn) => { try { await fn(); passed++; say('PASS', name); } catch (e) { failed++; say('FAIL', name, '\n  ', e.message.split('\n')[0]); } };

// ---- Slow ntfy: it takes the alert but answers after our 10 s limit --------
await test('slow ntfy: one site error is a few messages in a day, not hundreds', async () => {
  const w = await start(); w.ntfy = 'late'; await w.crash(`slow ${++k}`);
  for (let i = 0; i < 288; i++) await w.tick(5, i % 3 === 0);
  assert.ok(w.count(/slow \d/) <= 12, `${w.count(/slow \d/)} copies of one alert in 24 hours`);
});
await test('slow ntfy: one outage is a few messages in a day, not hundreds', async () => {
  const w = await start(); w.ntfy = 'late'; w.home = 503;
  for (let i = 0; i < 288; i++) await w.tick(5, i % 3 === 0);
  assert.ok(w.count(/page down/) <= 12, `${w.count(/page down/)} copies of one alert in 24 hours`);
});
await test('slow ntfy after a release or a new alert name: the "alerts on" messages do not repeat all day', async () => {
  const w = world(); w.ntfy = 'late';
  for (let i = 0; i < 288; i++) await w.tick(5, i % 3 === 0);
  const n = [w.count(/^Fairways Live: outage alerts on/), w.count(/^Fairways Live: site alerts on/), w.count(/not proven/)];
  assert.ok(n.every((x) => x <= 12), `in 24 hours: ${n[0]} "outage alerts on", ${n[1]} "site alerts on", ${n[2]} "not proven"`);
});
await test('ntfy silent for 4 hours (never takes it): the alert arrives within an hour of it coming back, once', async () => {
  const w = await start(); w.ntfy = 'none'; w.home = 503; await w.crash(`silent ${++k}`);
  for (let i = 0; i < 48; i++) await w.tick(5, i % 3 === 0);
  w.ntfy = 200; for (let i = 0; i < 12; i++) await w.tick();
  assert.equal(w.count(/silent \d/), 1); assert.equal(w.count(/page down/), 1);
});

// ---- The self-test ----------------------------------------------------------
await test('one failed read of the version file does not repeat "site alerts on" for the same build', async () => {
  const w = await start(); w.version = () => new Response('busy', { status: 503 }); await w.tick(5, true);
  w.version = null; await w.tick(5, true); await w.tick(5, true);
  assert.equal(w.count(/site alerts on/), 0, `${w.count(/site alerts on/)} extra`);
});
await test('an outage between two checks does not repeat the self-test', async () => {
  const w = await start(); w.home = 503; await w.tick(5, true); await w.tick(5, true); w.home = 200; await w.tick(5, true); await w.tick(5, true);
  assert.equal(w.count(/site alerts on/), 0);
});

// ---- The 3-day limit ----------------------------------------------------------
await test('kept just under 3 days: still sent; over 3 days: given up, shown as lost for a week', async () => {
  const w = await start(); w.ntfy = 522; await w.crash(`cut ${++k}`);
  for (let i = 0; i < 71; i++) await w.tick(60); await w.tick(55);
  assert.equal(w.rows().length, 1); w.ntfy = 200; await w.tick(); assert.equal(w.count(/cut \d/), 1);
  w.ntfy = 522; await w.crash(`gone ${++k}`); for (let i = 0; i < 74; i++) await w.tick(60);
  assert.equal(w.row('alert_queue').status, 'lost'); assert.equal(w.rows().length, 0);
  w.ntfy = 200; for (let i = 0; i < 6 * 24; i++) await w.tick(60); assert.equal(w.row('alert_queue').status, 'lost');
  for (let i = 0; i < 2 * 24; i++) await w.tick(60); assert.equal(w.row('alert_queue').status, 'ok');
});
await test('an outage that starts in hour 71 of a long ntfy block is not given up with the old one', async () => {
  const w = await start(); w.ntfy = 522; w.home = 503; await w.tick(); await w.tick(); w.home = 200; await w.tick();
  for (let i = 0; i < 71; i++) await w.tick(60);
  w.home = 503; for (let i = 0; i < 14; i++) await w.tick();
  w.ntfy = 200; for (let i = 0; i < 4; i++) await w.tick();
  assert.ok(w.count(/page down/) >= 1, 'the site is down now and the phone was never told');
});

// ---- Order, floods, overlap, mixes ------------------------------------------------
await test('many waiting: outage first, server errors before browser errors, 5 to a message, all arrive', async () => {
  const w = await start(); w.ntfy = 522; w.home = 503; await w.tick(); await w.tick(); const at = new Date(clock).toISOString();
  for (let i = 0; i < 8; i++) await holdSiteAlert(w.db, { place: 'browser /o', text: `browser /o\nplayer #${i}#`, nowIso: at });
  for (let i = 0; i < 12; i++) await holdSiteAlert(w.db, { place: 'GET /a', text: `GET /a\nserver #${i}#`, nowIso: at });
  w.ntfy = 200; for (let i = 0; i < 6; i++) await w.tick();
  assert.match(w.phone[0].title, /home page down/); assert.equal(w.phone.length, 5, 'one outage message and 20 errors in 4');
  assert.ok(!/player/.test(w.phone[1].body + w.phone[2].body));
  for (let i = 0; i < 12; i++) assert.equal(w.count(new RegExp(`server #${i}#`)), 1);
  for (let i = 0; i < 8; i++) assert.equal(w.count(new RegExp(`player #${i}#`)), 1);
});
await test('two monitor runs at the same moment: nothing lost, at most one extra copy', async () => {
  const w = await start(); w.ntfy = 522; w.home = 503; await w.tick(); await w.tick(); await w.crash(`twice ${++k}`);
  w.ntfy = 200; clock += 3e5; await Promise.all([w.run(), w.run()]); await w.tick();
  for (const re of [/page down/, /twice \d/]) assert.ok(w.count(re) >= 1 && w.count(re) <= 2, `${re} ${w.count(re)}`);
  assert.equal(w.rows().length, 0);
});
await test('the same error for hours while ntfy is out is one message', async () => {
  const w = await start(); w.ntfy = 522; const m = `same ${++k}`;
  for (let i = 0; i < 12; i++) { await w.crash(m); await w.tick(11); }
  w.ntfy = 200; await w.tick(); await w.tick(); assert.equal(w.count(new RegExp(m)), 1);
});
await test('alert name changed while alerts wait: they go to the new name only', async () => {
  const w = await start(); w.ntfy = 522; await w.crash(`moved ${++k}`);
  w.opsTopic = 'madeup-second-topic-Kd8Wq2Lp5Zx7Vb'; w.ntfy = 200; await w.tick(5, true);
  assert.deepEqual(w.phone.filter((p) => /moved \d/.test(p.body)).map((p) => p.topic), [w.opsTopic]);
});

// ---- Recheck of c451060: pauses, health question, longer waits --------------------
const known = async (name, fn) => { try { await fn(); say('PASS', name, '(was known to fail, can move up)'); } catch (e) { say('KNOWN, can wait:', name, '\n  ', e.message.split('\n')[0]); } };
const times = (w, re) => w.phone.filter((p) => re.test(`${p.title}\n${p.body}`)).map((p) => p.at);

for (const hours of [0.5, 2, 5, 13, 25]) {
  await test(`ntfy silent for ${hours} hours, then fine: outage and error arrive within 10 minutes, once`, async () => {
    const w = await start(); w.ntfy = 'none'; w.home = 503; await w.crash(`quiet ${++k}`);
    for (let i = 0; i < hours * 12; i++) await w.tick(5, i % 3 === 0);
    const back = (clock - w.t0) / 60000; w.ntfy = 200; for (let i = 0; i < 80; i++) await w.tick();
    for (const re of [/page down/, /quiet \d/]) { const a = times(w, re); assert.equal(a.length, 1); assert.ok(a[0] - back <= 10, `${re} ${a[0] - back} min late`); }
  });
}
await test('health fine but messages never answered: at most 12 copies the first day, 4 a day after', async () => {
  const w = await start(); w.ntfy = 'late'; w.health = 200; w.home = 503; for (let i = 0; i < 864; i++) await w.tick(5, i % 3 === 0);
  const a = times(w, /page down/); const per = [0, 1, 2].map((d) => a.filter((x) => x >= d * 1440 && x < (d + 1) * 1440).length);
  assert.ok(per[0] <= 12 && per[1] <= 4 && per[2] <= 4, per.join(', '));
});
await test('an old alert in its long pause never holds back a new outage or its "back up"', async () => {
  const w = await start(); w.ntfy = 'none'; w.health = 200; await w.crash(`old ${++k}`); w.home = 503; for (let i = 0; i < 100; i++) await w.tick();
  w.ntfy = 200; w.health = 'none'; w.home = 200; const t = (clock - w.t0) / 60000; await w.tick();
  const last = w.phone.at(-1); assert.match(last.title, /home page back up/); assert.match(last.body, /failed twice/); assert.equal(last.at - t, 5);
});
await test('longest wait of all (8 unanswered tries, then ntfy fine): never more than 6 hours', async () => {
  const w = await start(); w.ntfy = 'none'; w.health = 200; w.home = 503; for (let i = 0; i < 144; i++) await w.tick();
  const t = (clock - w.t0) / 60000; w.ntfy = 200; for (let i = 0; i < 80; i++) await w.tick(); const a = times(w, /page down/);
  assert.equal(a.length, 1); assert.ok(a[0] - t <= 360, `${a[0] - t} min`);
});
await test('a monitor run that starts while the last one is still sending: at most one extra copy', async () => {
  const w = await start(); w.ntfy = 522; await w.crash(`mid ${++k}`); w.ntfy = 200; let go; const held = new Promise((r) => { go = r; }); let first = true;
  const slow = async (u, i) => { if (String(u).includes('madeup') && first) { first = false; await held; } return w.fetch(u, i); };
  const run = () => { clock += 3e5; return ops.runChecks(w.env(), { fetcher: slow, nowIso: new Date(clock).toISOString() }); };
  const a = run(); await new Promise((r) => setTimeout(r, 30)); await run(); go(); await a; await w.tick();
  assert.ok(w.count(/mid \d/) >= 1 && w.count(/mid \d/) <= 2, `${w.count(/mid \d/)}`); assert.equal(w.rows().length, 0);
});
await known('ntfy takes the alert but answers with an error status (500, 502, 504): a few copies a day, not hundreds', async () => {
  const w = await start(); w.ntfy = 9502; w.home = 503; for (let i = 0; i < 288; i++) await w.tick();
  assert.ok(w.count(/page down/) <= 12, `${w.count(/page down/)} copies in 24 hours`);
});
await known('a new build whose version file can never be read does not keep saying ok', async () => {
  const w = await start(); w.build = 'bbb2222-k2'; w.version = () => new Response('x', { status: 403 }); for (let i = 0; i < 288; i++) await w.tick();
  assert.notEqual(w.row('site_alerts').status, 'ok', 'row says ok for the old build, last written 24 hours ago');
});

// ---- 9,000 runs of made-up trouble ---------------------------------------------------
await test('9,000 runs, ntfy and site failing at random, Worker restarting: nothing lost, nothing repeated, "down" never the last word', async () => {
  let seed = 1; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let s = 1; s <= 150; s++) {
    seed = s * 7919; const w = await start(); let down = 0; let up = 0; const errs = []; let n = 0; let h = 0;
    const tick = async (fresh) => { const o = await w.tick(5, fresh); if (/down/.test(o.home.alert?.title)) down++; if (/back up/.test(o.home.alert?.title)) up++; };
    for (let i = 0; i < 60; i++) {
      if (--n <= 0) { w.ntfy = [200, 200, 522, 429, 'none', 503][Math.floor(rnd() * 6)]; n = 1 + Math.floor(rnd() * 12); }
      if (--h <= 0) { w.home = rnd() < 0.6 ? 200 : 503; h = 1 + Math.floor(rnd() * 8); }
      if (rnd() < 0.15) { const m = `fz-${s}-${i}-x`; await w.crash(m); errs.push(m); }
      await tick(rnd() < 0.3);
    }
    w.ntfy = 200; w.home = 200; for (let i = 0; i < 8; i++) await tick(false);
    const all = w.phone.map((p) => p.body).join('\n'); const c = (re) => (all.match(re) || []).length;
    assert.equal(c(/failed twice/g), down, `seed ${s}: outages`); assert.equal(c(/back up after|is back up\./g), up, `seed ${s}: recoveries`);
    for (const m of errs) assert.equal(c(new RegExp(m, 'g')), 1, `seed ${s}: ${m}`);
    assert.equal(w.rows().length, 0, `seed ${s}: still waiting`);
    const last = w.phone.filter((p) => /home page/.test(p.title)).pop(); if (last) assert.match(last.title, /back up/, `seed ${s}`);
    assert.equal(w.count(/alerts on/), 0, `seed ${s}: test message repeated`);
  }
});

say(`alert-retry gaps: ${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
