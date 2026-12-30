// FL-87, Test Guy's cases (Dec 29, 2026), on email since FL-90. A made-up
// clock and inbox, the real site, monitor and mail Worker
// (tests/helpers/alert-world.mjs). The ntfy health question and its cases
// are gone with ntfy. Run: node tests/alert-retry-gaps.test.mjs
import assert from 'node:assert/strict';
import { world, start, uniq, clock, runner, ops } from './helpers/alert-world.mjs';
import { holdSiteAlert } from '../functions/_alert_queue.js';

const { test, end } = runner('alert-retry gaps');
const REFUSED = 'E_DELIVERY_FAILED';
const times = (w, re) => w.find(re).map((p) => p.at);

// ---- Mail silent or slow ------------------------------------------------------
await test('mail slow after a release: the "alerts on" emails do not repeat all day', async () => {
  const w = world(); w.mail = 'late'; for (let i = 0; i < 288; i++) await w.tick(5, i % 3 === 0);
  const n = [w.count(/outage alerts on/), w.count(/site alerts on/)]; assert.ok(n[0] + n[1] <= 8 && n[0] >= 1 && n[1] >= 1, n.join());
});
for (const hours of [0.5, 2, 5, 13, 25]) {
  await test(`mail silent for ${hours} hours, then fine: outage and error arrive once, at most 6 hours later`, async () => {
    const w = await start(); w.mail = 'none'; w.home = 503; const m = uniq('quiet'); await w.crash(m);
    for (let i = 0; i < hours * 12; i++) await w.tick(5, i % 3 === 0);
    const back = (clock.now - w.t0) / 60000; w.mail = 'ok'; for (let i = 0; i < 80; i++) await w.tick();
    for (const [re, most] of [[/home page down/, 240], [new RegExp(m), 360]]) { const a = times(w, re); assert.equal(a.length, 1); assert.ok(a[0] - back <= most, `${re} ${a[0] - back} min late`); }
  });
}
for (const hours of [2, 25]) {
  await test(`mail refusing for ${hours} hours, then fine: everything arrives within 5 minutes, once`, async () => {
    const w = await start(); w.mail = REFUSED; w.home = 503; const m = uniq('no'); await w.crash(m);
    for (let i = 0; i < hours * 12; i++) await w.tick(5, i % 3 === 0);
    w.mail = 'ok'; await w.tick(); assert.equal(w.count(/home page down/), 1); assert.equal(w.count(new RegExp(m)), 1); assert.equal(w.rows().length, 0);
  });
}
await test('an old alert in its long pause never holds back a new outage or its "back up"', async () => {
  const w = await start(); w.mail = 'none'; await w.crash(uniq('old')); w.home = 503; for (let i = 0; i < 100; i++) await w.tick();
  w.mail = 'ok'; w.home = 200; const t = (clock.now - w.t0) / 60000; await w.tick();
  const p = w.inbox.at(-1); assert.match(p.subject, /home page back up/); assert.match(p.text, /failed twice/); assert.equal(p.at - t, 5);
});
await test('a monitor run that starts while the last one is still sending: at most one extra copy', async () => {
  const w = await start(); w.mail = REFUSED; const m = uniq('mid'); await w.crash(m); w.mail = 'ok'; let go; const held = new Promise((r) => { go = r; }); let first = true;
  const env = w.env(); const send = env.MAIL_WORKER.fetch; env.MAIL_WORKER = { fetch: async (u, i) => { if (first) { first = false; await held; } return send(u, i); } };
  const run = () => { clock.now += 3e5; return ops.runChecks(env, { fetcher: w.fetch, nowIso: w.iso() }); };
  const a = run(); await new Promise((r) => setTimeout(r, 30)); await run(); go(); await a; await w.tick();
  const c = w.count(new RegExp(m)); assert.ok(c >= 1 && c <= 2, `${c}`); assert.equal(w.rows().length, 0);
});

// ---- The self-test ----------------------------------------------------------
await test('one failed read of the version file, or an outage between two checks, does not repeat "site alerts on"', async () => {
  const w = await start(); w.version = () => new Response('busy', { status: 503 }); await w.tick(5, true); w.version = null; await w.tick(5, true); await w.tick(5, true);
  w.home = 503; await w.tick(5, true); await w.tick(5, true); w.home = 200; await w.tick(5, true); await w.tick(5, true); assert.equal(w.count(/site alerts on/), 0);
});

// ---- The 3-day limit ----------------------------------------------------------
await test('kept just under 3 days: still sent; over 3 days: given up, shown as lost for a week', async () => {
  const w = await start(); w.mail = REFUSED; const m = uniq('cut'); await w.crash(m); for (let i = 0; i < 71; i++) await w.tick(60); await w.tick(55);
  assert.equal(w.rows().length, 1); w.mail = 'ok'; await w.tick(); assert.equal(w.count(new RegExp(m)), 1);
  w.mail = REFUSED; await w.crash(uniq('gone')); for (let i = 0; i < 74; i++) await w.tick(60);
  assert.equal(w.row('alert_queue').status, 'lost'); assert.equal(w.rows().length, 0);
  w.mail = 'ok'; for (let i = 0; i < 6 * 24; i++) await w.tick(60); assert.equal(w.row('alert_queue').status, 'lost');
  for (let i = 0; i < 2 * 24; i++) await w.tick(60); assert.equal(w.row('alert_queue').status, 'ok');
});
await test('an outage that starts in hour 71 of a long mail block is not given up with the old one', async () => {
  const w = await start(); w.mail = REFUSED; w.home = 503; await w.tick(); await w.tick(); w.home = 200; await w.tick(); for (let i = 0; i < 71; i++) await w.tick(60);
  w.home = 503; for (let i = 0; i < 14; i++) await w.tick(); w.mail = 'ok'; for (let i = 0; i < 4; i++) await w.tick(); assert.ok(w.count(/page down/) >= 1);
});

// ---- Order, floods, overlap ------------------------------------------------
await test('many waiting: outage first, server errors 5 to an email, all arrive; browser errors wait for the morning', async () => {
  const w = await start(); w.mail = REFUSED; w.home = 503; await w.tick(); await w.tick();
  for (let i = 0; i < 8; i++) await holdSiteAlert(w.db, { place: 'browser /o', text: `browser /o\nplayer #${i}#` });
  for (let i = 0; i < 12; i++) await holdSiteAlert(w.db, { place: 'GET /a', text: `GET /a\nserver #${i}#`, why: REFUSED });
  w.mail = 'ok'; for (let i = 0; i < 6; i++) await w.tick();
  assert.match(w.inbox[0].subject, /home page down/); assert.equal(w.inbox.length, 4, 'one outage email and 12 errors in 3'); assert.equal(w.count(/player/), 0);
  for (let i = 0; i < 12; i++) assert.equal(w.count(new RegExp(`server #${i}#`)), 1);
  w.home = 200; await w.until(8); await w.tick(); for (let i = 0; i < 8; i++) assert.equal(w.count(new RegExp(`player #${i}#`)), 1);
});
await test('two monitor runs at the same moment: nothing lost, at most one extra copy', async () => {
  const w = await start(); w.mail = REFUSED; w.home = 503; await w.tick(); await w.tick(); const m = uniq('twice'); await w.crash(m);
  w.mail = 'ok'; clock.now += 3e5; await Promise.all([w.run(), w.run()]); await w.tick();
  for (const re of [/page down/, new RegExp(m)]) assert.ok(w.count(re) >= 1 && w.count(re) <= 2, `${re} ${w.count(re)}`); assert.equal(w.rows().length, 0);
});
await test('the same error for hours while mail is out is one email', async () => {
  const w = await start(); w.mail = REFUSED; const m = uniq('same'); for (let i = 0; i < 12; i++) { await w.crash(m); await w.tick(11); }
  w.mail = 'ok'; await w.tick(); await w.tick(); assert.equal(w.count(new RegExp(m)), 1);
});

// ---- 9,000 runs of made-up trouble ---------------------------------------------------
await test('9,000 runs, mail and site failing at random, Worker restarting: nothing lost, nothing repeated, "down" never the last word, never over the daily numbers', async () => {
  let seed = 1; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let s = 1; s <= 150; s++) {
    seed = s * 7919; const w = await start(); let down = 0; let up = 0; const errs = []; let n = 0; let h = 0;
    const tick = async (min, fresh) => { const o = await w.tick(min, fresh); if (/down/.test(o.home.alert?.title)) down++; if (/back up/.test(o.home.alert?.title)) up++; };
    for (let i = 0; i < 60; i++) {
      if (--n <= 0) { w.mail = ['ok', 'ok', REFUSED, 'E_RATE_LIMIT_EXCEEDED', 'none', 'crash'][Math.floor(rnd() * 6)]; n = 1 + Math.floor(rnd() * 12); }
      if (--h <= 0) { w.home = rnd() < 0.6 ? 200 : 503; h = 1 + Math.floor(rnd() * 14); }
      if (rnd() < 0.15) { const m = uniq(`fz${s}`); await w.crash(m); errs.push(m); }
      if (rnd() < 0.05) await w.book();
      await tick(5, rnd() < 0.3);
    }
    assert.ok(w.find(/home page/).length <= 5 + 6 && w.find(/Fairways Live error|\d errors/).length <= 10, `seed ${s}: too many`);
    w.mail = 'ok'; w.home = 200; for (let i = 0; i < 30; i++) await tick(60, false);
    const all = w.inbox.map((p) => p.text).join('\n'); const c = (re) => (all.match(re) || []).length;
    assert.equal(c(/failed twice/g), down, `seed ${s}: outages`); assert.equal(c(/back up after|is back up\./g), up, `seed ${s}: recoveries`);
    for (const m of errs) assert.equal(c(new RegExp(m, 'g')), 1, `seed ${s}: ${m}`);
    assert.equal(w.rows().length, 0, `seed ${s}: still waiting`);
    const last = w.find(/home page/).pop(); if (last) assert.match(last.subject + last.text, /back up/, `seed ${s}`);
    assert.equal(w.count(/alerts on/), 0, `seed ${s}: test email repeated`);
  }
});
end();
