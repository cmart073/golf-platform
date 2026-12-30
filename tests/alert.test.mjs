// Error alert tests: masking, live-site only, and the per-window cap.
import assert from 'node:assert/strict';
import * as alert from '../functions/_alert.js';
import { reportError, describeError, maskTokens, noLinks, leadSummary } from '../functions/_alert.js';
import { readMail } from './helpers/read-mail.mjs';

const sent = [];
const MAIL_WORKER = { fetch: async (url, init) => { sent.push(readMail(init.body)); return new Response('sent'); } };
const counts = new Map(); // a made-up rate_limits table
const DB = { prepare: (sql) => ({ bind: (...a) => ({
  all: async () => { const n = counts.get(a[0]) || 0; if (n >= a[2]) return { results: [] }; counts.set(a[0], n + 1); return { results: [{ n: n + 1 }] }; },
  first: async () => ({ n: counts.get(a[0]) || 0 }), run: async () => ({ meta: { changes: 1 } }),
}) }) };
globalThis.fetch = async (url) => { throw new Error(`nothing but our mail may be asked: ${url}`); };
console.error = () => {};
const ctx = (host) => ({ request: new Request(`https://${host}/api/x`), env: { DB, MAIL_WORKER }, waitUntil: () => {} });

let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '\n  ', e.message); }
}

await test('scorecard tokens never appear in an alert', () => {
  assert.equal(maskTokens('/score/AbC123xyz9/holes'), '/score/…/holes');
  assert.equal(maskTokens('GET /api/score/match/QQQQQQQQ/context'), 'GET /api/score/match/…/context');
});

await test('web addresses are taken out, file names and our own address stay', () => {
  assert.equal(noLinks('see https://evil.example/x or www.evil.com/a now'), 'see [link removed] or [link removed] now');
  for (const kept of ['/assets/index-a1.js on fairwayslive.com', 'GET /api/x on www.fairwayslive.com, e.g. at index-a1.js:10:20', 'functionsWorker-0.123.js:4:5', 'took 1.5 s, version 2.10.3', '/o/the-crew/e/round-2']) assert.equal(noLinks(kept), kept);
});

await test('anything a mail app would turn into a link is taken out, whatever the ending', () => {
  const L = '[link removed]';
  for (const bad of ['evil.example/login', 'evil.us/x', 'evil.com/a.js', 'evil.com/fairwayslive.com', 'login-fairwayslive.com', 'fairwayslive.com.evil.example', '1.2.3.4/login', '1.2.3.4:80', 'EVIL.Example', 'evil\u3002example/x', 'b\u00fccher.example', 'xn--80ak6aa92e.com', 'a.b.c.museum', 'evil.example.', 'http://x', 'evil.example-1']) assert.equal(noLinks(`go ${bad} now`), `go ${L} now`, bad);
  assert.equal(noLinks('(see:evil.example)'), `(see:${L}`);
  assert.equal(noLinks('fairwayslive.com/x?next=evil.example/y'), `fairwayslive.com/x?next=${L}`);
  assert.equal(noLinks('chris@evil.example'), `chris@${L}`);
});

await test('long input is quick', () => {
  const t = Date.now(); for (const s of ['a.'.repeat(4000), 'a'.repeat(8000), '1.'.repeat(4000), 'a:/'.repeat(2700), '\u3002'.repeat(8000)]) noLinks(s);
  assert.ok(Date.now() - t < 300, `${Date.now() - t} ms`);
});

await test('an error in an email says what kind, our own words and where in the code, not what was sent', () => {
  const sentIn = 'zz marked text 555 0100';
  const thrown = (fn) => { try { fn(); } catch (e) { return e; } };
  const said = (e) => { const d = describeError(e); return `${d.what}\n${d.frames.join('\n')}`; };
  const quoting = [
    new Error(`D1_TYPE_ERROR: Type 'object' not supported for value '${sentIn}'`),
    new Error(`Some error: "${sentIn}"`), new Error(`for value ${sentIn} for value`),
    new Error(`D1_TYPE_ERROR: Type 'object' not supported for value 'a\n    at ${sentIn} (x.js:1:1)\n    at zz555 (evil.example:1:1)'`),
    thrown(() => JSON.parse(sentIn)), thrown(() => new Map([sentIn])), thrown(() => new URL(sentIn)), thrown(() => BigInt(sentIn)),
    thrown(() => new Date().toLocaleString('en-US', { timeZone: sentIn })), thrown(() => new Intl.NumberFormat(sentIn)), { message: sentIn }, null, undefined,
  ];
  for (const e of quoting) assert.doesNotMatch(said(e), /marked|555|0100|evil/, String(e));
  assert.equal(describeError(quoting[0]).what, "Error: D1_TYPE_ERROR: Type 'object' not supported");
  assert.match(describeError(quoting[0]).frames[0], /^at .*\(alert\.test\.mjs:\d+:\d+\)$/);
  assert.equal(describeError(new Error('D1_ERROR: no such table: organizations: SQLITE_ERROR')).what, 'Error: D1_ERROR: no such table: organizations: SQLITE_ERROR');
  assert.equal(describeError(thrown(() => undefined.slug)).what, "TypeError: Cannot read properties of undefined (reading 'slug')");
  assert.match(describeError(thrown(() => { const s = {}; s.scores.map(); })).what, /reading 'map'/);
  assert.match(describeError(thrown(() => { const s = { a: 1 }; s.a(); })).what, /s\.a is not a function/);
  assert.match(describeError(thrown(() => BigInt(sentIn))).what, /only in Cloudflare/);
});

await test('preview deployments do not send', async () => {
  sent.length = 0;
  await reportError(ctx('abc123.golf-platform.pages.dev'), 'GET /api/x', new Error('preview boom'));
  assert.equal(sent.length, 0);
});

const dbDown = () => new Error('db down');
await test('live site emails the error, token masked', async () => {
  sent.length = 0;
  await reportError(ctx('fairwayslive.com'), 'POST /api/score/SECRETTOKEN1/holes', dbDown());
  assert.equal(sent.length, 1);
  assert.equal(sent[0].subject, 'Fairways Live error');
  assert.match(sent[0].text, /db down/);
  assert.ok(!sent[0].text.includes('SECRETTOKEN1'));
});

await test('the same error is sent once, and bursts are capped', async () => {
  sent.length = 0;
  await reportError(ctx('fairwayslive.com'), 'POST /api/score/SECRETTOKEN1/holes', dbDown());
  await reportError(ctx('fairwayslive.com'), 'POST /api/score/OTHERTOKEN22/holes', dbDown());
  assert.equal(sent.length, 0);
  for (let i = 0; i < 20; i++) await reportError(ctx('fairwayslive.com'), `GET /api/y${i}`, new Error(`e${i}`));
  assert.equal(sent.length, 5); // 6 per window, one already used above
});

await test('FL-31: alerts are for errors only, no request alerts exported', () => {
  const notify = Object.keys(alert).filter(k => /^notify/i.test(k));
  assert.deepEqual(notify, []);
});

await test('lead summary for the email body names the plan', () => {
  assert.equal(leadSummary({ name: 'Sam Lee', organization: 'Tuesday Crew', package: 'Group: Crew' }), 'Sam Lee, Tuesday Crew\nPlan: Group: Crew');
  assert.equal(leadSummary({ name: 'Al' }), 'Al\nPlan: not picked');
});

if (failed) process.exitCode = 1;
