// Error alert tests: masking, live-site only, and the per-window cap.
import assert from 'node:assert/strict';
import * as alert from '../functions/_alert.js';
import { reportError, maskTokens, noLinks, leadSummary } from '../functions/_alert.js';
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
  assert.equal(noLinks('/assets/index-a1.js on fairwayslive.com'), '/assets/index-a1.js on fairwayslive.com');
});

await test('preview deployments do not send', async () => {
  sent.length = 0;
  await reportError(ctx('abc123.golf-platform.pages.dev'), 'GET /api/x', new Error('preview boom'));
  assert.equal(sent.length, 0);
});

await test('live site emails the error, token masked', async () => {
  sent.length = 0;
  await reportError(ctx('fairwayslive.com'), 'POST /api/score/SECRETTOKEN1/holes', new Error('db down'));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].subject, 'Fairways Live error');
  assert.match(sent[0].text, /db down/);
  assert.ok(!sent[0].text.includes('SECRETTOKEN1'));
});

await test('the same error is sent once, and bursts are capped', async () => {
  sent.length = 0;
  await reportError(ctx('fairwayslive.com'), 'POST /api/score/SECRETTOKEN1/holes', new Error('db down'));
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
