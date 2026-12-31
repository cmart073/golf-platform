// FL-90: every site alert goes to Chris by email, and nothing goes to ntfy.
// The ways this can go wrong: a failed email setting off more emails, alerts
// using up the sending limit that booking emails share, strangers filling
// the inbox, an urgent alert held back by a cap, and the monitor calling the
// old site's alerts off between the two releases. Real site, monitor and
// mail Worker, a fake inbox (tests/helpers/alert-world.mjs).
// Run: node tests/alert-mail.test.mjs
import assert from 'node:assert/strict';
import { world, start, uniq, clock, runner, ops } from './helpers/alert-world.mjs';

const { test, end } = runner('alert-mail');
const DAY = 288; // 5-minute runs

// ---- What arrives, and when ---------------------------------------------------
await test('an error on the live site is emailed right away, to the brand address, link keys masked, nothing to ntfy', async () => {
  const w = await start(); const m = uniq('db exploded');
  assert.equal((await w.crash(m, '/api/score/SECRETTOKEN1/holes')).status, 500);
  assert.equal(w.count(new RegExp(m)), 1); const p = w.inbox[0];
  assert.equal(p.subject, 'Fairways Live error'); assert.equal(p.to, 'chris@fairwayslive.com');
  assert.ok(!JSON.stringify([p, w.rows('%')]).includes('SECRETTOKEN1')); assert.equal(w.ntfy, 0);
});
await test('home page down after two failed checks, then back up: one email each', async () => {
  const w = await start(); w.home = 503; for (let i = 0; i < 6; i++) await w.tick();
  assert.deepEqual(w.subjects(), ['Fairways Live: home page down']); assert.match(w.inbox[0].text, /failed twice in a row: HTTP 503/);
  w.home = 200; await w.tick(); await w.tick();
  assert.deepEqual(w.subjects().slice(1), ['Fairways Live: home page back up']); assert.equal(w.ntfy, 0);
});
for (const [area, label] of [['admin', 'customer sign-in (Access)'], ['owner', 'owner sign-in (Access)']]) await test(`${label} gone: emailed on the first check, marked URGENT`, async () => {
  const w = await start(); w[area] = 200; await w.tick();
  assert.deepEqual(w.subjects(), [`URGENT: Fairways Live: ${label} down`]);
});
await test('weekly backup failed: emailed right away', async () => {
  const w = await start(); await ops.runJobs('29 9 * * 1', w.env()); assert.deepEqual(w.subjects(), ['Fairways Live: backup failed']);
});
await test('browser crashes and clean-up trouble: one summary the next morning after 8, nothing before', async () => {
  const w = await start(); const a = uniq('blank page'); const b = uniq('odd button');
  await w.browser(a); await w.browser(b);
  const sweep = async () => { throw new Error('sweep stuck'); };
  for (let i = 0; i < 3; i++) { clock.now += 3600e3; await ops.runSweepJob(w.env(), { sweep, nowIso: w.iso() }); }
  await w.until(7); assert.deepEqual(w.subjects(), [], 'nothing before 8 AM');
  assert.equal(w.row('alert_queue')?.status ?? 'ok', 'ok', 'waiting for the summary is not a problem');
  await w.until(8); await w.tick();
  assert.deepEqual(w.subjects(), ['Fairways Live: daily summary']);
  for (const x of [a, b, 'sweep stuck']) assert.ok(w.inbox[0].text.includes(x), x);
  await w.browser(uniq('later')); await w.until(7); assert.equal(w.inbox.length, 1, 'the next one waits for the next morning');
  await w.until(8); await w.tick(); assert.equal(w.inbox.length, 2); assert.equal(w.rows().length, 0);
});
await test('alerts work with request emails switched off, and a preview never sends or keeps one', async () => {
  const w = await start({ MAIL_ENABLED: 'false' }); await w.crash(uniq('x')); assert.equal(w.inbox.length, 1);
  await w.crash(uniq('p'), '/api/x', 'abc.golf-platform.pages.dev'); assert.equal(w.inbox.length, 1); assert.equal(w.rows().length, 0);
});
await test('any text gets through: cut emoji, very long, line breaks in the title', async () => {
  const w = await start(); await w.crash(`${uniq('e')} ${'x'.repeat(560)}${'😀'.repeat(60)}`); assert.equal(w.inbox.length, 1);
  await w.crash(uniq('é'.repeat(3000)), `/api/${'a'.repeat(9000)}`); assert.equal(w.inbox.length, 2);
  const { sendAlertMail } = await import('../functions/_alert_mail.js');
  await sendAlertMail(w.siteEnv(), { title: 'Fairways Live\r\nBcc: x@y.example', body: '\ud83d'.repeat(20000) });
  assert.equal(w.inbox.length, 3); assert.ok(!/^Bcc/m.test(w.inbox[2].head));
});
await test('a planted web address in a page path or a crash report is taken out', async () => {
  const w = await start(); await w.crash(uniq('x'), '/api/https://evil.example.com/login'); await w.browser(`${uniq('go to')} https://evil.example.com/a www.evil.com`);
  await w.until(8); await w.tick(); assert.equal(w.inbox.length, 2); assert.ok(!/evil/.test(w.inbox.map((p) => p.text).join()));
});

// ---- A failed email never sets off more -----------------------------------------
await test('a booking email fails: no second email is tried, the booking is saved, and one alert comes once mail works', async () => {
  const w = await start(); w.mail = 'E_DELIVERY_FAILED';
  assert.equal((await w.book()).status, 201);
  assert.equal(w.tried, 1, 'only the booking email itself was tried');
  assert.equal(w.rows().length, 1);
  w.mail = 'ok'; await w.tick(); await w.tick();
  assert.equal(w.count(/booking or upgrade email did not go out/), 1); assert.equal(w.inbox.length, 1);
  assert.ok(!/Pat|club\.example|555|Private/.test(w.inbox[0].text));
});
await test('every booking email failing is told even right after a burst of other errors', async () => {
  const w = await start(); for (let i = 0; i < 12; i++) await w.crash(uniq('burst')); w.inbox.length = 0;
  w.mail = 'E_DELIVERY_FAILED'; await w.book(); w.mail = 'ok'; await w.tick(); assert.equal(w.count(/booking or upgrade email/), 1);
});
for (const code of ['E_DELIVERY_FAILED', 'E_DAILY_LIMIT_EXCEEDED', 'none', 'crash']) {
  await test(`mail down for a day (${code}) with an outage, errors and bookings: few tries, then each alert once`, async () => {
    const w = await start(); w.mail = code; w.home = 503; const a = uniq('e1'); const b = uniq('e2'); await w.crash(a); await w.crash(b); await w.book();
    const before = w.tried;
    for (let i = 0; i < DAY; i++) await w.tick(5, i % 5 === 0);
    const tries = w.tried - before; const most = { E_DELIVERY_FAILED: DAY + 5, E_DAILY_LIMIT_EXCEEDED: 60, none: 40, crash: 40 }[code];
    assert.ok(tries <= most, `${tries} tries in a day`); assert.equal(w.inbox.length, 0);
    assert.equal(w.row('alert_queue').status, 'waiting'); assert.match(w.row('alert_queue').last_detail, code === 'none' ? /no answer/ : code === 'crash' ? /HTTP 502/ : new RegExp(code));
    w.mail = 'ok'; for (let i = 0; i < 75; i++) await w.tick();
    for (const re of [new RegExp(a), new RegExp(b), /home page down/, /booking or upgrade/]) assert.equal(w.count(re), 1, String(re));
    assert.equal(w.rows().length, 0); assert.equal(w.row('alert_queue').status, 'ok');
  });
}
await test('three booking emails fail while the error emails are used up: one email about it, with the number', async () => {
  const w = await start(); await w.until(18); await w.tick(); w.inbox.length = 0;
  for (let i = 0; i < 12; i++) { clock.now += 3 * 60000; await w.crash(uniq('noise')); }
  w.mail = 'E_DELIVERY_FAILED'; for (let i = 0; i < 3; i++) await w.book(); w.mail = 'ok'; w.inbox.length = 0;
  await w.tick(); await w.tick();
  const news = w.find(/booking or upgrade email/); assert.equal(news.length, 1);
  assert.equal(news[0].subject, 'Fairways Live: a booking email did not go out'); assert.match(news[0].text, /3 such emails failed in all/);
  assert.doesNotMatch(news[0].text, /Pat|club\.example|555/);
});
await test('more new errors in ten minutes than go out at once: the others are kept and come within the day\'s number', async () => {
  const w = await start(); const all = []; for (let i = 0; i < 9; i++) { all.push(uniq('burst')); await w.crash(all[i], `/api/y${i}`); }
  assert.equal(w.count(/burst/), 6);
  await w.tick(); for (const e of all) assert.equal(w.count(new RegExp(e)), 1, e);
  assert.doesNotMatch(w.inbox.at(-1).text, /Sent late/);
});
await test('one error on many groups\' and events\' pages is one email', async () => {
  const w = await start(); const boom = uniq('season trouble'); for (let i = 0; i < 12; i++) await w.crash(boom, `/api/public/org/group-${i}/event/round-${i}/leaderboard`);
  assert.equal(w.inbox.length, 1); for (let i = 0; i < 12; i++) await w.tick(); assert.equal(w.inbox.length, 1);
});
await test('the database refuses a value and quotes it: the email has the kind of error and the place in the code only', async () => {
  const w = await start();
  for (let i = 0; i < 14; i++) await w.site(new Request('https://fairwayslive.com/api/score/match/SecretLink001/x', { method: 'POST' }), () => w.db.prepare('SELECT ? AS x').bind([`${i} zz marked\n\ntext evil.example/page 555 0100`]).first());
  assert.equal(w.inbox.length, 1); assert.match(w.inbox[0].text, /D1_TYPE_ERROR: Type 'object' not supported/); assert.match(w.inbox[0].text, /\nat .*:\d+:\d+\)/);
  const real = uniq('real trouble'); await w.crash(real); assert.equal(w.count(new RegExp(real)), 1);
  assert.doesNotMatch(JSON.stringify([w.inbox, w.rows()]), /marked|evil|555 0100|SecretLink/);
});
await test('refused tries do not use up the day: after hours of refusals an error still goes right away', async () => {
  const w = await start(); w.mail = 'E_DELIVERY_FAILED'; await w.crash(uniq('a')); for (let i = 0; i < 40; i++) await w.tick();
  w.mail = 'ok'; await w.tick(); const m = uniq('fresh'); await w.crash(m); assert.equal(w.count(new RegExp(m)), 1);
});
for (const how of ['late', 'took it']) {
  await test(`mail sends an alert but answers badly (${how}): a few copies a day, never one every 5 minutes`, async () => {
    const w = await start(); w.mail = how; w.home = 503; const m = uniq('slow'); await w.crash(m);
    for (let i = 0; i < DAY; i++) await w.tick(5, i % 3 === 0);
    for (const re of [/home page down/, new RegExp(m)]) assert.ok(w.count(re) >= 1 && w.count(re) <= 11, `${re}: ${w.count(re)}`);
  });
}

// ---- The limit that booking emails share ----------------------------------------------
await test('a bad day: 200 different errors make at most 10 emails, the last says so, bookings go out, the rest comes the next day', async () => {
  const w = await start(); await w.until(18); await w.tick(); // a new day of counting
  for (let i = 0; i < 200; i++) { clock.now += 3 * 60000; await w.crash(uniq('bad day')); if (i % 2) await w.tick(1); }
  assert.ok(w.inbox.length <= 10 && w.inbox.length >= 9, `${w.inbox.length} emails`);
  assert.match(w.inbox.at(-1).text, /last error email for today/); assert.equal(w.count(/last error email for today/), 1);
  await w.book(); assert.equal(w.bookings.length, 1);
  assert.match(w.row('alert_queue').last_detail, /daily limit/);
  await w.until(18); await w.tick(); await w.tick(); await w.tick(); await w.tick(); await w.tick(); await w.tick();
  assert.equal(w.rows('waiting:site:server:%').length, 0); assert.ok(w.inbox.length <= 17); assert.equal(w.count(/More server errors happened/), 1);
});
await test('with the error emails used up, an outage and an open owner page still arrive at once', async () => {
  const w = await start(); for (let i = 0; i < 40; i++) { clock.now += 3 * 60000; await w.crash(uniq('noise')); } w.inbox.length = 0;
  w.home = 503; await w.tick(); await w.tick(); w.owner = 200; await w.tick();
  assert.deepEqual(w.subjects(), ['Fairways Live: home page down', 'URGENT: Fairways Live: owner sign-in (Access) down']);
});
await test('strangers posting 300 browser errors: no email now, one summary, server errors unaffected', async () => {
  const w = await start(); for (let i = 0; i < 300; i++) { if (i % 6 === 0) clock.now += 11 * 60000; await w.browser(uniq('junk') + 'é'.repeat(400)); }
  assert.equal(w.inbox.length, 0); assert.ok(w.rows().length <= 11); const m = uniq('real'); await w.crash(m); assert.equal(w.count(new RegExp(m)), 1);
  await w.until(8); await w.tick(); await w.tick(); assert.equal(w.count(/daily summary/), 1); assert.equal(w.rows().length, 0);
  assert.match(w.find(/daily summary/)[0].text, /More browser errors happened/);
});
await test('a site that goes down and up all day: 5 emails, then at most one an hour, and never "down" as the last word for long', async () => {
  const w = await start(); await w.until(18); w.inbox.length = 0;
  for (let i = 0; i < 280; i++) { w.home = i % 4 < 2 ? 503 : 200; await w.tick(5, i % 7 === 0); }
  assert.ok(w.inbox.length <= 29, `${w.inbox.length}`); assert.ok(w.inbox.length >= 20);
  w.home = 200; for (let i = 0; i < 14; i++) await w.tick();
  assert.match(w.inbox.at(-1).subject, /back up/); assert.equal(w.rows().length, 0);
});
await test('past the daily number, several checks down share the one email of the hour', async () => {
  const w = await start(); for (let i = 0; i < 16; i++) { w.home = i % 4 < 2 ? 503 : 200; await w.tick(); } w.home = 503; await w.tick(); await w.tick();
  await ops.runJobs('29 9 * * 1', w.env()); w.inbox.length = 0;
  for (let i = 0; i < 13; i++) await w.tick();
  assert.equal(w.inbox.length, 1, w.subjects().join(' | ')); assert.match(w.inbox[0].text, /home page/); assert.match(w.inbox[0].text, /backup failed/);
});
await test('the same error on several copies of the site is one email in 3 hours', async () => {
  const w = await start(); const m = uniq('same'); await w.crash(m);
  const two = await import('../functions/_alert.js?copy=2');
  await two.reportError({ request: new Request('https://fairwayslive.com/api/x'), env: w.siteEnv() }, 'GET /api/x', Object.assign(new Error(m), { stack: `Error: ${m}` }));
  assert.equal(w.count(new RegExp(m)), 1);
  clock.now += 3 * 3600e3; await w.crash(m); assert.equal(w.count(new RegExp(m)), 2, 'still happening: told again');
});
await test('everything at once for a day stays inside the promise: 20, plus at most one an hour for outages', async () => {
  const w = world(); await w.until(18); w.inbox.length = 0;
  for (let i = 0; i < 286; i++) { w.home = i % 4 < 2 ? 503 : 200; w.build = `b${i}-k1`; await w.crash(uniq('all')); await w.browser(uniq('all')); await w.tick(5, i % 9 === 0); }
  const outage = w.inbox.filter((p) => /home page|\d alerts|not proven/.test(p.subject)).length;
  assert.ok(w.inbox.length - outage <= 15, `${w.inbox.length - outage} other emails`); assert.ok(outage <= 29, `${outage} outage emails`);
});

// ---- Database trouble ---------------------------------------------------------------------
await test('database down: a copy of the site sends one email an hour, the monitor still tells about an outage, no "alerts on"', async () => {
  const w = await start(); w.db.broken = () => true;
  for (let i = 0; i < 12; i++) { clock.now += 4 * 60000; await w.crash(uniq('no db')); }
  assert.ok(w.inbox.length >= 1 && w.inbox.length <= 2, `${w.inbox.length}`); w.inbox.length = 0;
  w.home = 503; for (let i = 0; i < 6; i++) await w.tick();
  assert.equal(w.count(/home page down/), 1); assert.equal(w.count(/alerts on/), 0);
});

// ---- Between the releases, and after each one ----------------------------------------------
await test('new monitor with the site from before: not called off, not tested, nothing sent about it; then the new site is proven once', async () => {
  const w = world({ alerts: null });
  w.db.raw.exec("INSERT INTO monitor_state VALUES ('alerts','ok',0,'2027-01-01','2027-01-01','phone alerts on [abcd1234]','2027-01-01'), ('site_alerts','unproved',9,NULL,'2027-01-01','[abcd1234 old1234-k1] ntfy: HTTP 429; trying again; phone told','2027-01-01')");
  w.db.raw.prepare("INSERT INTO monitor_state VALUES ('waiting:site:server:aa','waiting',3,NULL,'2027-01-01',?,?)").run(JSON.stringify({ title: 'Fairways Live error', priority: 'high', tags: 'warning,golf', lines: ['kept by the old site'], why: 'HTTP 429', maybe: 0 }), w.iso());
  for (let i = 0; i < 30; i++) { await w.tick(5, i % 3 === 0); assert.equal(w.row('site_alerts').status, 'unproved'); }
  assert.equal(w.siteCalls.length, 0); assert.equal(w.row('alerts').status, 'ok');
  assert.deepEqual(w.subjects().sort(), ['Fairways Live error', 'Fairways Live: outage alerts on'], 'an alert ntfy had refused arrives too');
  w.alerts = 'email'; w.build = 'new1234-k2'; await w.tick(); await w.tick(5, true); await w.tick(5, true);
  assert.equal(w.count(/site alerts on/), 1); assert.equal(w.row('site_alerts').status, 'ok');
});
await test('the site has no mail connection: row says off, one email says so', async () => {
  const w = world({ siteMail: false }); for (let i = 0; i < 15; i++) await w.tick(5, true);
  assert.equal(w.row('site_alerts').status, 'off'); assert.equal(w.count(/site alerts off/), 1);
  w.siteMail = true; await w.tick(65); assert.equal(w.row('site_alerts').status, 'ok');
});
await test('the monitor has no mail connection: row says off, checks go on', async () => {
  const w = world({ opsMail: false }); w.home = 503; for (let i = 0; i < 3; i++) await w.tick();
  assert.equal(w.row('alerts').status, 'off'); assert.equal(w.row('home').status, 'down');
});
await test('only the monitor can start the test email: no key, a made-up key, an old key and a used key do nothing', async () => {
  const w = await start(); const { makeKey } = await import('../functions/_alert_key.js');
  const ask = async (key) => (await w.browser(uniq('t'), '/alert-test', { body: { key } })).json();
  const old = await makeKey(w.db, clock.now - 11 * 60000);
  for (const key of [undefined, null, 5, {}, '', 'x', crypto.randomUUID(), old]) { const a = await ask(key); assert.equal(a.sent, false, String(key)); }
  assert.equal(w.inbox.length, 0);
  const good = await makeKey(w.db, clock.now); assert.ok(!JSON.stringify(w.db.raw.prepare('SELECT * FROM rate_limits').all()).includes(good), 'only its fingerprint is stored');
  assert.deepEqual(await ask(good), { sent: true }); assert.equal((await ask(good)).sent, false); assert.equal(w.inbox.length, 1);
});
await test('a version file that can not be read for hours stops saying ok; readable again is ok without another email', async () => {
  const w = await start(); w.version = () => new Response('x', { status: 403 }); await w.tick(); assert.equal(w.row('site_alerts').status, 'ok');
  for (let i = 0; i < 30; i++) await w.tick(); assert.equal(w.row('site_alerts').status, 'unproved');
  w.version = null; await w.tick(5, true); assert.equal(w.row('site_alerts').status, 'ok'); assert.equal(w.inbox.length, 0);
});

end();
