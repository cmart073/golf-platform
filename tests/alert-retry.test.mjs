// FL-87, on email since FL-90: an alert our mail does not take is kept and
// sent again until it does, and the outage monitor tests the site's own
// alerts by itself. Made-up world: tests/helpers/alert-world.mjs.
// Run: node tests/alert-retry.test.mjs
import assert from 'node:assert/strict';
import { world, start, uniq, clock, runner, ops } from './helpers/alert-world.mjs';
import { holdSiteAlert } from '../functions/_alert_queue.js';

const { test, end } = runner('alert-retry');
const REFUSED = 'E_DELIVERY_FAILED';

// ---- A refused alert is not lost -------------------------------------------
for (const refusal of [REFUSED, 'E_RATE_LIMIT_EXCEEDED', 'none']) {
  await test(`outage alert not taken (${refusal}): kept, sent again, arrives once`, async () => {
    const w = await start(); w.mail = refusal; w.home = 503; await w.tick(); await w.tick(); assert.equal(w.inbox.length, 0);
    await w.tick(5, true); w.mail = 'ok'; for (let i = 0; i < 14; i++) await w.tick();
    const d = w.find(/home page down/); assert.equal(d.length, 1, w.subjects().join());
    assert.match(d[0].text, /failed twice in a row: HTTP 503/); assert.match(d[0].text, /PM CT/, 'a late alert says when it happened');
    assert.equal(w.rows().length, 0, 'nothing left waiting');
  });
}
await test('site down and back before mail works: one email that tells both, never "down" as the last word', async () => {
  const w = await start(); w.mail = REFUSED; w.home = 503; await w.tick(); await w.tick(); w.home = 200; await w.tick();
  w.mail = 'ok'; await w.tick(); await w.tick();
  assert.deepEqual(w.subjects(), ['Fairways Live: home page back up']); assert.match(w.inbox[0].text, /failed twice[\s\S]*back up after/);
});
await test('daily mail check and weekly backup alerts are kept too', async () => {
  const w = await start(); w.mail = REFUSED; w.health = () => new Response('x', { status: 500 });
  await ops.runMailJob(w.env(), { nowIso: w.iso() }); await ops.runJobs('29 9 * * 1', w.env()); assert.equal(w.inbox.length, 0);
  assert.equal(w.row('mail').status, 'down', 'Ops Watch reads this one: mail can not tell about itself');
  w.mail = 'ok'; await w.tick(); assert.deepEqual(w.subjects().sort(), ['Fairways Live: backup failed', 'Fairways Live: request email Worker down']);
});
await test('site error refused: the monitor sends it for the site, once, link keys masked', async () => {
  const w = await start(); w.mail = REFUSED; const m = uniq('db exploded');
  assert.equal((await w.crash(m, '/api/score/SECRETTOKEN1/holes')).status, 500, 'the visitor still gets the plain answer');
  await w.tick(); w.mail = 'ok'; await w.tick(); await w.tick();
  assert.equal(w.count(new RegExp(m)), 1); assert.ok(!JSON.stringify([w.inbox, w.rows('%')]).includes('SECRETTOKEN1'));
});
await test('an alert taken the first time is not kept or repeated', async () => {
  const w = await start(); await w.crash(uniq('plain')); assert.equal(w.rows().length, 0); await w.tick(); await w.tick(); assert.equal(w.inbox.length, 1);
});
await test('several held site errors come as one email', async () => {
  const w = await start(); w.mail = REFUSED; const a = uniq('a'); const b = uniq('b'); await w.crash(a); await w.crash(b);
  w.mail = 'ok'; await w.tick(); assert.deepEqual(w.subjects(), ['Fairways Live: 2 errors']); assert.ok(w.inbox[0].text.includes(a) && w.inbox[0].text.includes(b));
});
await test('previews never keep an alert (they share the live database)', async () => {
  const w = world(); w.mail = REFUSED; await w.crash(uniq('p'), '/api/x', 'abc.golf-platform.pages.dev'); assert.equal(w.rows().length, 0); assert.equal(w.tried, 0);
});

// ---- Never a storm of repeats ----------------------------------------------
await test('database cannot save after a kept alert went out: this copy never repeats it', async () => {
  const w = await start(); w.mail = REFUSED; w.home = 503; await w.tick(); await w.tick();
  w.db.broken = (sql) => /^\s*DELETE/i.test(sql); w.mail = 'ok'; for (let i = 0; i < 6; i++) await w.tick();
  assert.equal(w.count(/home page down/), 1); w.db.broken = null; await w.tick(); assert.equal(w.rows().length, 0);
});
await test('database cannot write at all: a kept alert is not sent again and again', async () => {
  const w = await start(); w.mail = REFUSED; w.home = 503; await w.tick(); await w.tick(); ops._resetMemory();
  w.mail = 'ok'; w.db.broken = (sql) => !/^\s*SELECT/i.test(sql); for (let i = 0; i < 6; i++) await w.tick();
  assert.ok(w.count(/failed twice/) <= 1, w.subjects().join());
});
await test('database fully down: a new outage alert still goes out, and is tried again if refused', async () => {
  const w = await start(); w.db.broken = () => true; w.home = 503; w.mail = REFUSED; await w.tick(); await w.tick();
  w.mail = 'ok'; await w.tick(); await w.tick(); assert.equal(w.count(/home page down/), 1, w.subjects().join());
});
await test('Ops Watch can see alerts waiting, the reason, and an alert given up after 3 days', async () => {
  const w = await start(); w.mail = REFUSED; w.home = 503; await w.tick(); await w.tick();
  let q = w.row('alert_queue'); assert.equal(q.status, 'waiting'); assert.match(q.last_detail, /1 waiting: E_DELIVERY_FAILED/); assert.ok(q.last_fail_at);
  for (let i = 0; i < 75; i++) await w.tick(60);
  q = w.row('alert_queue'); assert.equal(q.status, 'lost', q.last_detail); assert.equal(w.rows().length, 0);
});
await test('Ops Watch: goes back to ok once everything went out', async () => {
  const w = await start(); w.mail = REFUSED; await w.crash(uniq('x')); await w.tick(); assert.equal(w.row('alert_queue').status, 'waiting');
  w.mail = 'ok'; await w.tick(); assert.equal(w.row('alert_queue').status, 'ok'); assert.match(w.row('alert_queue').last_detail, /nothing stuck; mail last failed \w+ \d/);
});

// ---- The site's alerts test themselves --------------------------------------
await test('after a release the monitor makes the site send one email, once', async () => {
  const w = world(); for (let i = 0; i < 4; i++) await w.tick(5, true);
  assert.deepEqual(w.subjects(), ['Fairways Live: outage alerts on', 'Fairways Live: site alerts on']); assert.equal(w.row('site_alerts').status, 'ok');
  w.build = 'def5678-k2'; await w.tick(); await w.tick(); assert.equal(w.count(/site alerts on/), 2, 'a new release is tested again');
});
await test('site test refused: tried again until taken, then ok, never kept as an alert', async () => {
  const w = world(); w.mail = REFUSED; await w.tick(); await w.tick();
  assert.equal(w.row('site_alerts').status, 'unproved'); assert.match(w.row('site_alerts').last_detail, /E_DELIVERY_FAILED/); assert.equal(w.rows().length, 0);
  w.mail = 'ok'; await w.tick(); await w.tick(); assert.equal(w.row('site_alerts').status, 'ok'); assert.equal(w.count(/site alerts on/), 1);
});
await test('site down, or database down or not saving: no test is asked for', async () => {
  let w = world(); w.home = 503; await w.tick(); assert.equal(w.siteCalls.length, 0);
  w = world(); w.db.broken = () => true; for (let i = 0; i < 4; i++) await w.tick(); assert.equal(w.siteCalls.length, 0); assert.equal(w.inbox.length, 0);
  w = world(); w.db.broken = (s) => /INSERT INTO monitor_state/.test(s); for (let i = 0; i < 4; i++) await w.tick(); assert.equal(w.siteCalls.length, 0); assert.equal(w.inbox.length, 0);
});
await test('the build writes a build id that says alerts go by email', async () => {
  const cfg = (await import('../vite.config.js')).default; const files = [];
  cfg.plugins.flat().find((p) => p?.name === 'fairways-version').generateBundle.call({ emitFile: (f) => files.push(f) });
  assert.equal(files[0].fileName, 'version.json'); const v = JSON.parse(files[0].source);
  assert.match(v.build, /^[a-z0-9-]{3,40}$/); assert.equal(v.alerts, 'email');
});
await test("a stranger using up the shared address limit does not stop the monitor testing the site", async () => {
  const w = world(); const f = w.fetch; const shared = { headers: { 'CF-Connecting-IP': '2a06:98c0:3600::103' } };
  for (let i = 0; i < 12; i++) await w.browser(uniq('junk'), '/x', shared);
  await ops.runChecks(w.env(), { fetcher: (u, i = {}) => f(u, { ...i, headers: { ...i.headers, ...shared.headers } }), nowIso: w.iso() });
  assert.equal(w.row('site_alerts').status, 'ok');
});
await test("made-up keys still count against the stranger's own limit", async () => {
  const w = world(); let last; for (let i = 0; i < 12; i++) last = await w.browser('t', '/alert-test', { headers: { 'CF-Connecting-IP': '10.99.0.1' }, body: { key: crypto.randomUUID() } });
  assert.equal(last.status, 429); assert.equal(w.inbox.length, 0);
});

// ---- What an alert says --------------------------------------------------------
await test("a roster link's key is never in an alert, sent or waiting", async () => {
  const w = await start(); const KEY = 'RosterKey_9aBcDeFg'; await w.crash(uniq('r'), `/api/public/roster/${KEY}`);
  w.mail = REFUSED; await w.crash(uniq('r'), `/api/public/roster/${KEY}`); await w.browser(uniq('r'), `/roster/${KEY}`);
  assert.equal(w.rows('waiting:site:%').length, 2); assert.ok(!JSON.stringify([w.inbox, w.rows('%')]).includes(KEY));
});
await test('a very long address does not push the error text out of a late alert', async () => {
  const w = await start(); w.mail = REFUSED; const m = uniq('real reason'); await w.crash(m, `/api/${'a'.repeat(9000)}`); w.mail = 'ok'; await w.tick(); assert.ok(w.inbox[0].text.includes(m));
});
await test('more errors than can wait: one line says there were more', async () => {
  const w = await start(); const said = [];
  for (let i = 0; i < 25; i++) said.push(await holdSiteAlert(w.db, { place: 'GET /a', text: `GET /a\nserver #${i}#`, why: REFUSED }));
  assert.equal(said.filter(Boolean).length, 20);
  assert.equal(await holdSiteAlert(w.db, { place: 'GET /a', text: 'GET /a\nserver #3#', why: REFUSED }), true, 'one that waits already is still waiting');
  for (let i = 0; i < 6; i++) await w.tick(); const all = w.inbox.map((p) => p.text).join('\n');
  for (let i = 0; i < 20; i++) assert.ok(all.includes(`server #${i}#`)); assert.equal(all.match(/More server errors/g).length, 1);
});
await test('one message mail will not take for its content does not hold back the others', async () => {
  const w = await start(); w.mail = REFUSED; const bad = uniq('bad'); const good = uniq('good'); await w.crash(bad); await w.crash(good);
  w.mail = (p) => (p.text.includes(bad) ? 'E_VALIDATION_ERROR' : 'ok'); await w.tick(); await w.tick();
  assert.equal(w.count(new RegExp(good)), 1); assert.equal(w.rows().length, 1);
});
await test('database and mail both failing: no line is lost and "down" is not the last word', async () => {
  const w = await start(); w.mail = REFUSED; w.home = 503; await w.tick(); await w.tick(); // "down" waits in the table
  w.db.broken = () => true; w.home = 200; await w.tick(); // "back up" only in memory
  w.db.broken = null; w.mail = 'ok'; await w.tick(); await w.tick(); assert.match(w.inbox.at(-1).subject, /back up/); assert.equal(w.count(/failed twice/), 1);
  const v = await start(); v.mail = REFUSED; v.home = 503; await v.tick(); await v.tick(); v.db.broken = () => true; v.home = 200; v.mail = 'ok'; await v.tick(); // "back up" gets out alone
  v.db.broken = null; await v.tick(); await v.tick(); assert.match(v.inbox.at(-1).subject, /back up/); assert.equal(v.count(/failed twice/), 1);
});
await test('runJobs still runs when the new parts throw', async () => {
  const w = world(); w.db.prepare = () => { throw new Error('gone'); }; const out = await ops.runJobs('*/5 * * * *', w.env(), { fetcher: w.fetch }); assert.ok(out.checks.home);
});
end();
