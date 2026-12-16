// Error alert tests: masking, live-site only, and the per-window cap.
import assert from 'node:assert/strict';
import { reportError, maskTokens, notifyBooking, leadSummary } from '../functions/_alert.js';

const sent = [];
globalThis.fetch = async (url, init) => { sent.push({ url, init }); return new Response(null); };
console.error = () => {};
const ctx = (host) => ({ request: new Request(`https://${host}/api/x`), env: { ALERT_NTFY_TOPIC: 'topic-1' }, waitUntil: () => {} });

let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '\n  ', e.message); }
}

await test('scorecard tokens never appear in an alert', () => {
  assert.equal(maskTokens('/score/AbC123xyz9/holes'), '/score/…/holes');
  assert.equal(maskTokens('GET /api/score/match/QQQQQQQQ/context'), 'GET /api/score/match/…/context');
});

await test('preview deployments do not push', () => {
  sent.length = 0;
  reportError(ctx('abc123.golf-platform.pages.dev'), 'GET /api/x', new Error('preview boom'));
  assert.equal(sent.length, 0);
});

await test('live site pushes to the ntfy topic, token masked', () => {
  sent.length = 0;
  reportError(ctx('fairwayslive.com'), 'POST /api/score/SECRETTOKEN1/holes', new Error('db down'));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'https://ntfy.sh/topic-1');
  assert.equal(sent[0].init.headers.Title, 'Fairways Live error');
  assert.ok(!sent[0].init.body.includes('SECRETTOKEN1'));
});

await test('the same error is sent once, and bursts are capped', () => {
  sent.length = 0;
  reportError(ctx('fairwayslive.com'), 'POST /api/score/SECRETTOKEN1/holes', new Error('db down'));
  assert.equal(sent.length, 0);
  for (let i = 0; i < 20; i++) reportError(ctx('fairwayslive.com'), `GET /api/y${i}`, new Error(`e${i}`));
  assert.equal(sent.length, 5); // 6 per window, one already used above
});

await test('a new booking pushes on the live site without contact details', async () => {
  sent.length = 0;
  const lead = { name: 'Pat Doe', email: 'pat@example.com', phone: '555-0100', organization: 'Lions Club', event_name: 'Spring Scramble', event_date: '2027-05-01', course: 'Weaver Ridge', teams: 18, package: 'outing', notes: 'secret note' };
  await notifyBooking(ctx('abc.golf-platform.pages.dev'), lead);
  assert.equal(sent.length, 0);
  await notifyBooking(ctx('fairwayslive.com'), lead);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].init.headers.Title, 'New Fairways Live booking request');
  assert.ok(sent[0].init.body.includes('Pat Doe, Lions Club'));
  assert.ok(sent[0].init.body.includes('18 teams'));
  for (const hidden of ['pat@example.com', '555-0100', 'secret note']) assert.ok(!sent[0].init.body.includes(hidden));
});

await test('a short-form booking push names the plan', async () => {
  sent.length = 0;
  const lead = { name: 'Sam Lee', email: 'sam@example.com', organization: 'Tuesday Crew', package: 'Group: Crew', notes: 'we play Tuesdays' };
  await notifyBooking(ctx('fairwayslive.com'), lead);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].init.body, 'Sam Lee, Tuesday Crew\nPlan: Group: Crew');
  assert.equal(leadSummary({ name: 'Al' }), 'Al\nPlan: not picked');
});

await test('an email-only free sign-up push names the plan and never the email', async () => {
  sent.length = 0;
  const lead = { name: '', email: 'free@example.com', package: 'Group: Free' };
  await notifyBooking(ctx('fairwayslive.com'), lead);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].init.body, 'Plan: Group: Free');
  assert.ok(!sent[0].init.body.includes('free@example.com'));
});

if (failed) process.exitCode = 1;
