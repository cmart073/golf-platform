// FL-90, Test Guy's cases (Dec 30, 2026). Not part of npm test.
// "GAP" = fails on 86d0ce6 and says how; the rest pass. Made-up data, a
// made-up clock, the real site, monitor and mail Worker
// (tests/helpers/alert-world.mjs). Run: node tests/alert-mail-gaps.test.mjs
import assert from 'node:assert/strict';
import { world, start, uniq, clock, runner, ops } from './helpers/alert-world.mjs';

const { test, end } = runner('alert-mail gaps');
const NEWS = /booking or upgrade email did not go out/;
const DAY = 288;
const hoursUntil = async (w, re, most = 60) => { const t = clock.now; for (let i = 0; i < most * 12 && !w.count(re); i++) await w.tick(5, i % 4 === 0); return w.count(re) ? (clock.now - t) / 3600e3 : Infinity; };

// ---- MUST FIX: "a booking email failed" has to reach Chris -----------------------
for (const errors of [10, 25]) {
  await test(`GAP 1a: ${errors} error emails' worth of errors that evening, then one booking email is refused: told within an hour`, async () => {
    const w = await start(); await w.until(18); await w.tick();
    for (let i = 0; i < errors; i++) { clock.now += 3 * 60000; await w.crash(uniq('noise')); if (i % 3 === 2) await w.tick(1); }
    w.mail = 'E_RATE_LIMIT_EXCEEDED'; await w.book(); w.mail = 'ok';
    const h = await hoursUntil(w, NEWS); assert.ok(h <= 1.1, `told ${h.toFixed(1)} hours later`);
  });
}
await test('GAP 1b: 20 errors already waiting, then a booking email fails: the news is kept, not dropped', async () => {
  const w = await start(); w.mail = 'E_DELIVERY_FAILED';
  for (let i = 0; i < 30; i++) { clock.now += 3 * 60000; await w.crash(uniq('noise')); }
  assert.equal((await w.book()).status, 201); w.mail = 'ok';
  const h = await hoursUntil(w, NEWS); assert.ok(h <= 1.1, h === Infinity ? 'never told (60 hours)' : `told ${h.toFixed(1)} hours later`);
});
await test('GAP 1c: the mail Worker gives no answer at all: the news is kept before Cloudflare ends the request (30 s)', async () => {
  const w = await start(); const real = w.siteEnv; let asked = 0; let signal = false;
  w.siteEnv = () => ({ ...real(), MAIL_WORKER: { fetch: (u, i) => { asked++; signal = !!i.signal; return new Promise((_, no) => i.signal?.addEventListener('abort', () => no(i.signal.reason))); } } });
  await Promise.race([w.book(), new Promise((r) => setTimeout(r, 200))]);
  assert.equal(asked, 1); assert.ok(signal, 'the booking email is sent with no time limit, so nothing is ever written down');
});

// ---- Can wait --------------------------------------------------------------------
await test('GAP 2: admin open, and the first try meets a short burst limit (E_RATE_LIMIT_EXCEEDED): told within 15 minutes', async () => {
  const w = await start(); w.mail = 'E_RATE_LIMIT_EXCEEDED'; w.admin = 200; await w.tick(); w.mail = 'ok';
  const h = await hoursUntil(w, /URGENT/); assert.ok(h <= 0.26, `told ${Math.round(h * 60)} minutes later`);
});
await test('GAP 3: web addresses are taken out of what strangers post, whatever the ending', async () => {
  const w = await start(); for (const m of ['see evil.shop/login', 'fairwayslive.com.evil.xyz/login', 'evil.com/fairwayslive.com', 'evil.com/x.js']) await w.browser(uniq(m));
  await w.until(8); await w.tick(); const left = w.inbox.map((p) => p.text).join('\n').match(/\S*evil\S*/g); assert.equal(left, null, `still there: ${left}`);
});
await test('GAP 4: one morning with no clear answer does not move the daily summary to 6 PM for good', async () => {
  const w = await start(); await w.browser(uniq('a')); await w.until(7); w.mail = 'none'; await w.until(8); await w.tick(); w.mail = 'ok';
  let hour; for (let d = 0; d < 4; d++) { await w.browser(uniq('d')); for (let i = 0; i < DAY; i++) { const n = w.inbox.length; await w.tick(); if (w.inbox.length > n) hour = (new Date(clock.now).getUTCHours() + 18) % 24; } }
  assert.equal(hour, 8, `four days later it still comes at ${hour}:00`);
});
await test('GAP 5: at Cloudflare\'s own daily limit the "alerts on" email is tried about once an hour', async () => {
  const w = world(); w.mail = 'E_DAILY_LIMIT_EXCEEDED'; for (let i = 0; i < DAY; i++) await w.tick(5, i % 4 === 0); assert.ok(w.tried <= 70, `${w.tried} tries in a day`);
});
await test('GAP 6: database can\'t save, admin open, every run a fresh copy: still not an email every 5 minutes', async () => {
  const w = await start(); w.db.broken = (s) => /^\s*(INSERT|UPDATE|DELETE)/.test(s); w.admin = 200; for (let i = 0; i < DAY; i++) await w.tick(5, true); assert.ok(w.count(/URGENT/) <= 30, `${w.count(/URGENT/)} in a day`);
});
await test('GAP 7 (already so before FL-90): admin fails with an error, then answers without the sign-in: URGENT', async () => {
  const w = await start(); w.admin = 502; await w.tick(); await w.tick(); w.admin = 200; await w.tick(); await w.tick(); assert.equal(w.count(/URGENT/), 1, w.subjects().join(' | '));
});

// ---- Held up -----------------------------------------------------------------------
await test('mail out with Cloudflare\'s "temporarily unavailable" (E_INTERNAL_SERVER_ERROR) for 3 hours, 3 errors and a booking: each told once, within 2 hours', async () => {
  const w = await start(); w.mail = 'E_INTERNAL_SERVER_ERROR'; await w.book(); const errs = []; for (let i = 0; i < 36; i++) { await w.tick(5, i % 3 === 0); if (i % 12 === 0) { errs.push(uniq('er')); await w.crash(errs.at(-1)); } }
  w.mail = 'ok'; for (let i = 0; i < 24; i++) await w.tick(); for (const re of [NEWS, ...errs.map((e) => new RegExp(e))]) assert.equal(w.count(re), 1, String(re));
});
await test('40 different errors in the same second: at most 10 emails, all others kept or counted, the page still answers', async () => {
  const w = await start(); const copies = await Promise.all([1, 2, 3, 4, 5, 6, 7, 8].map((i) => import(`../functions/_alert.js?tg=${i}`)));
  await Promise.all(copies.flatMap((c, k) => Array.from({ length: 5 }, (_, i) => c.reportError({ request: new Request('https://fairwayslive.com/api/x'), env: w.siteEnv() }, 'GET /api/x', new Error(`storm ${k}-${i} x`)))));
  assert.ok(w.count(/storm/) <= 10, `${w.count(/storm/)}`); assert.equal(w.count(/storm/), 10); assert.equal(w.rows('waiting:site:server:%').length, 21);
  await w.book(); assert.equal(w.bookings.length, 1);
});
await test('errors on both sides of 6 PM: 10 before, 10 after, never more', async () => {
  const w = await start(); await w.until(16); w.inbox.length = 0; const t = []; for (let i = 0; i < 48; i++) { clock.now += 5 * 60000; await w.crash(uniq('edge')); t.push(w.inbox.length); }
  const before = w.find(/edge/).filter((p) => new Date(w.t0 + p.at * 60000).getUTCDate() === new Date(clock.now - 4 * 3600e3 + 60000).getUTCDate()).length;
  assert.ok(before <= 10 && w.inbox.length - before <= 10, `${before} and ${w.inbox.length - before}`);
});
await test('drill: a made-up board path is told once as down, and once as back up when set back', async () => {
  const w = await start(); const env = w.env; const f = w.fetch; const fetcher = (u, i) => (String(u).includes('/made-up/') ? new Response('{}', { status: 404 }) : f(u, i));
  const run = async (board) => { clock.now += 3e5; ops._resetMemory(); await ops.runChecks({ ...env(), MONITOR_BOARD: board }, { fetcher, nowIso: w.iso() }); };
  for (let i = 0; i < 4; i++) await run('/api/public/made-up/board'); for (let i = 0; i < 3; i++) await run('');
  assert.deepEqual(w.subjects(), ['Fairways Live: live leaderboard API down', 'Fairways Live: live leaderboard API back up']);
});
await test('an odd answer (200 with other text, 204, 302, 429, 400, garbage code) never repeats every 5 minutes without a cap and never throws', async () => {
  for (const res of [[200, 'hello'], [302, ''], [429, 'slow down'], [400, 'bad size'], [502, 'E_ lower'], [502, 'E_NEW_CODE_WE_DONT_KNOW'], [503, '<html>']]) {
    const w = await start(); const real = w.env; let n = 0; w.env = (m) => ({ ...real(m), MAIL_WORKER: { fetch: async () => { n++; return new Response(res[1], { status: res[0] }); } } });
    w.home = 503; for (let i = 0; i < 40; i++) await w.tick(); assert.ok(n >= 1 && n <= 45, `${res}: ${n}`);
  }
});

end();
