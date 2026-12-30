// FL-90, Test Guy's second check (Dec 30, 2026): what the new handling of
// failed booking emails could break. Not part of npm test. Made-up data.
// Run: node tests/alert-mail-recheck.test.mjs
import assert from 'node:assert/strict';
import { start, uniq, clock, runner, ops } from './helpers/alert-world.mjs';
import { noLinks, describeError } from '../functions/_alert.js';

const { test, end } = runner('alert-mail recheck');
const NEWS = /booking or upgrade email did not go out/;
const DAY = 288;
const mailRows = (w) => w.rows('waiting:site:mail:%');

for (const how of ['E_DELIVERY_FAILED', 'E_DAILY_LIMIT_EXCEEDED', 'E_RATE_LIMIT_EXCEEDED', 'E_INTERNAL_SERVER_ERROR', 'none', 'crash']) {
  await test(`mail out for a day (${how}) with a booking every hour: one row, few tries, then ONE email with the count, then quiet`, async () => {
    const w = await start(); w.mail = how; w.tried = 0; let booked = 0;
    for (let i = 0; i < DAY; i++) { if (i % 12 === 0) { assert.equal((await w.book()).status, 201); booked++; } await w.tick(5, i % 5 === 0); assert.equal(mailRows(w).length, 1); }
    const alertTries = w.tried - booked; assert.ok(alertTries <= DAY, `${alertTries} alert tries`);
    w.mail = 'ok'; for (let i = 0; i < 60; i++) await w.tick(5, i % 7 === 0);
    assert.equal(w.count(NEWS), 1); assert.match(w.find(NEWS)[0].text, new RegExp(`${booked} such emails failed in all`));
    assert.equal(w.rows().length, 0); const n = w.inbox.length; for (let i = 0; i < DAY; i++) await w.tick(); assert.equal(w.inbox.length, n);
  });
}
for (const how of ['late', 'took it']) {
  await test(`mail sends everything but answers badly (${how}) for a day, a booking every 2 hours: every booking arrives, the news a few times, never a storm`, async () => {
    const w = await start(); w.mail = how; let booked = 0;
    for (let i = 0; i < DAY; i++) { if (i % 24 === 0) { await w.book(); booked++; } await w.tick(5, i % 3 === 0); }
    assert.equal(w.bookings.length, booked); assert.ok(w.count(NEWS) >= 1 && w.count(NEWS) <= 12, `${w.count(NEWS)} copies`);
    assert.match(w.find(NEWS)[0].text, /as far as we can tell/);
  });
}
await test('a booking fails while the monitor is just sending the news of the one before: neither is lost', async () => {
  const w = await start(); w.mail = 'E_DELIVERY_FAILED'; await w.book(); w.mail = 'ok';
  const env = w.env(); const send = env.MAIL_WORKER.fetch; let first = true;
  env.MAIL_WORKER = { fetch: async (u, i) => { if (first && i?.method === 'POST') { first = false; w.mail = 'E_DELIVERY_FAILED'; await w.book(); w.mail = 'ok'; } return send(u, i); } };
  clock.now += 3e5; await ops.runChecks(env, { fetcher: w.fetch, nowIso: w.iso() });
  assert.equal(w.count(NEWS), 1); assert.equal(mailRows(w).length, 1, 'the second failure still waits');
  for (let i = 0; i < 6; i++) await w.tick(); assert.equal(w.count(NEWS), 2); assert.match(w.find(NEWS)[1].text, /2 such emails/); assert.equal(w.rows().length, 0);
});
await test('eight bookings fail one by one, mail fine in between: the news is capped, and a home page outage right after is told within the hour', async () => {
  const w = await start(); await w.until(18); await w.tick(); w.inbox.length = 0;
  for (let i = 0; i < 8; i++) { w.mail = 'E_DELIVERY_FAILED'; await w.book(); w.mail = 'ok'; await w.tick(); await w.tick(); }
  assert.ok(w.count(NEWS) <= 7, `${w.count(NEWS)}`); w.home = 503; const t = clock.now; let n = 0; while (!w.count(/home page down/) && n++ < 40) await w.tick();
  const min = (clock.now - t) / 60000; assert.ok(min <= 70, `${min} minutes`); w.admin = 200; await w.tick(); assert.equal(w.count(/URGENT/), 1, 'an open admin page still comes at once');
});
await test('alerts of every kind have used up their day: ten normal bookings still go out, all of them', async () => {
  const w = await start(); await w.until(18); for (let i = 0; i < 14; i++) { clock.now += 2 * 60000; await w.crash(uniq('n'), `/api/k${i}`); } for (let i = 0; i < 20; i++) { w.home = i % 4 < 2 ? 503 : 200; await w.tick(); }
  const before = w.bookings.length; for (let i = 0; i < 10; i++) { clock.now += 31 * 60000; assert.equal((await w.book()).status, 201); } assert.equal(w.bookings.length - before, 10); assert.equal(mailRows(w).length, 0);
});
await test('Cloudflare\'s daily limit lifts: within the first hour a booking gets its place, alerts tried at most every 5 minutes', async () => {
  const w = await start(); w.mail = 'E_DAILY_LIMIT_EXCEEDED'; await w.crash(uniq('a')); await w.book(); w.home = 503; w.admin = 200; w.tried = 0;
  for (let i = 0; i < 48; i++) await w.tick(); assert.ok(w.tried <= 60, `${w.tried} tries in 4 hours`);
  w.mail = 'ok'; await w.book(); assert.equal(w.bookings.length, 1); for (let i = 0; i < 26; i++) await w.tick();
  for (const re of [/URGENT/, NEWS, /home page down/]) assert.equal(w.count(re), 1, String(re)); assert.equal(w.rows().length, 0);
});
await test('no answer: the row is written after 20 seconds, for real (this one waits)', async () => {
  const w = await start(); const real = w.siteEnv; w.siteEnv = () => ({ ...real(), MAIL_WORKER: { fetch: (u, i) => new Promise((_, no) => i.signal.addEventListener('abort', () => no(i.signal.reason))) } });
  const t = process.hrtime.bigint(); const keep = setInterval(() => {}, 1000); await w.book(); clearInterval(keep); const s = Number(process.hrtime.bigint() - t) / 1e9;
  assert.ok(s > 18 && s < 24, `${s} s`); assert.equal(mailRows(w).length, 1); assert.match(mailRows(w)[0].last_detail, /no answer in time/);
});
await test('the database fails while noting a failed booking email: the visitor still gets a yes, nothing throws', async () => {
  const w = await start(); w.mail = 'E_DELIVERY_FAILED'; w.db.broken = (s) => /monitor_state/.test(s); assert.equal((await w.book()).status, 201);
});
await test('admin flips between an error and open all day: at most 3 URGENT, then one an hour', async () => {
  const w = await start(); await w.until(18); w.inbox.length = 0; for (let i = 0; i < 280; i++) { w.admin = i % 2 ? 200 : 502; await w.tick(5, i % 4 === 0); } assert.ok(w.count(/^URGENT/) <= 27 && w.count(/URGENT/) >= 1, `${w.count(/^URGENT/)}`);
});
await test('odd words for the link filter: fast on huge ones, our own address and file names stay', () => {
  const t = Date.now === undefined ? 0 : process.hrtime.bigint(); for (const s of ['a'.repeat(8000), 'a.'.repeat(4000), '-'.repeat(8000), 'a-'.repeat(4000), 'http:'.repeat(1600)]) noLinks(s.slice(0, 1500));
  assert.ok(Number(process.hrtime.bigint() - t) / 1e6 < 300);
  for (const s of ['go to evil.zip', 'http://1.2.3.4/x', '10.0.0.1', 'EVIL.COM', 'evil。com', 'a@evil.shop', 'fairwayslive.com@evil.com', 'evil.com:8080', '(evil.co.uk)', 'xn--80ak6aa92e.com', 'fairwayslive.com.evil.com', 'пример.рф', 'evil.com.js']) assert.ok(!/evil|1\.2\.3|10\.0|пример|xn--/i.test(noLinks(s).replace('a@', '')), `${s} -> ${noLinks(s)}`);
  assert.equal(noLinks('fairwayslive.com index-a1.js:1:2'), 'fairwayslive.com index-a1.js:1:2');
});
await test('errors we really get still say something useful', () => {
  const e = (m, C = Error) => describeError(new C(m)).what;
  assert.match(e('D1_ERROR: no such column: foo: SQLITE_ERROR'), /no such column: foo/);
  assert.match(e("Cannot read properties of undefined (reading 'id')", TypeError), /reading 'id'/);
  assert.match(e('Network connection lost.'), /Network connection lost/); assert.match(e('answered 503'), /answered 503/);
  assert.match(e('D1_ERROR: Exceeded maximum DB size'), /maximum DB size/);
  for (const bad of [null, undefined, 5, 'text', {}, { message: { a: 1 } }, Object.create(null)]) assert.doesNotThrow(() => describeError(bad));
  assert.ok(describeError(new Error('x')).frames.length >= 1);
});
end();
