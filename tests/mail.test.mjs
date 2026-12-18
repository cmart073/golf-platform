// FL-31: request emails go to Chris only, switched off by default, with
// name-free subjects and flattened field values.
import assert from 'node:assert/strict';
import { emailChris, subjectOk, mailBody, rawMessage } from '../functions/_mail.js';

console.error = () => {};
globalThis.fetch = async () => new Response(null);
let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '\n  ', e.message); }
}

const sent = [];
const binding = { send: async (m) => { sent.push(m); } };
const makeMessage = (from, to, raw) => ({ from, to, raw });
const ctx = (host, env) => ({ request: new Request(`https://${host}/api/public/lead`), env, waitUntil: () => {} });
const on = { MAIL_TO_CHRIS: binding, MAIL_ENABLED: 'true', MAIL_TO_ADDRESS: 'owner@example.com' };
const msg = { subject: 'New booking request', lines: [['', 'Pat Doe, Lions Club'], ['Email', 'pat@example.com']] };

await test('skips without the binding', async () => {
  const r = await emailChris(ctx('fairwayslive.com', { MAIL_ENABLED: 'true' }), msg, { makeMessage });
  assert.equal(r.skipped, 'no binding');
});

await test('skips while MAIL_ENABLED is not "true"', async () => {
  const r = await emailChris(ctx('fairwayslive.com', { ...on, MAIL_ENABLED: 'false' }), msg, { makeMessage });
  assert.equal(r.skipped, 'mail off');
});

await test('skips off the live site', async () => {
  const r = await emailChris(ctx('abc.golf-platform.pages.dev', on), msg, { makeMessage });
  assert.equal(r.skipped, 'not the live site');
});

await test('sends on the live site to the fixed address', async () => {
  sent.length = 0;
  const r = await emailChris(ctx('fairwayslive.com', on), msg, { makeMessage });
  assert.equal(r.sent, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'owner@example.com');
  assert.equal(sent[0].from, 'alerts@fairwayslive.com');
  assert.ok(sent[0].raw.includes('Subject: New booking request\r\n'));
  assert.ok(!sent[0].raw.split('\r\n\r\n')[0].includes('pat@example.com'), 'email address in headers');
});

await test('subject guard refuses emails, phone numbers and line breaks', () => {
  assert.equal(subjectOk('Upgrade request: Crew'), true);
  assert.equal(subjectOk('a@b.com'), false);
  assert.equal(subjectOk('Call 3095551234'), false);
  assert.equal(subjectOk('Call (309) 555-1234'), false);
  assert.equal(subjectOk('x\r\nBcc: someone'), false);
  assert.equal(subjectOk('x'.repeat(81)), false);
  assert.equal(subjectOk(''), false);
});

await test('a bad subject is never sent', async () => {
  sent.length = 0;
  const r = await emailChris(ctx('fairwayslive.com', on), { subject: 'pat@example.com', lines: [] }, { makeMessage });
  assert.equal(r.skipped, 'bad subject');
  assert.equal(sent.length, 0);
});

await test('field values lose line breaks and the body is capped', () => {
  const b = mailBody([['Note', 'line one\r\nBcc: x@y.z\nline three'], ['Empty', ''], ['Phone', null]]);
  assert.equal(b, 'Note: line one Bcc: x@y.z line three');
  assert.equal(mailBody([['Note', 'x'.repeat(10000)]]).length, 4000);
});

await test('raw message headers are fixed, body is base64', () => {
  const raw = rawMessage({ subject: 'New booking request', text: 'Pat\nNote: hi', to: 'owner@example.com' });
  const [head, body] = raw.split('\r\n\r\n');
  assert.ok(head.includes('Content-Transfer-Encoding: base64'));
  assert.equal(Buffer.from(body.replace(/\r\n/g, ''), 'base64').toString('utf8'), 'Pat\nNote: hi');
});

await test('a send failure is caught and never thrown', async () => {
  const bad = { ...on, MAIL_TO_CHRIS: { send: async () => { throw new Error('destination not verified'); } } };
  const r = await emailChris(ctx('fairwayslive.com', bad), msg, { makeMessage });
  assert.equal(r.mail_error, true);
});

function fakeWorker(status = 200) {
  const calls = [];
  return { calls, fetch: async (url, init) => { calls.push({ url, init }); return new Response(status === 200 ? 'sent' : 'nope', { status }); } };
}

await test('sends the raw message through the mail Worker binding', async () => {
  const w = fakeWorker();
  const r = await emailChris(ctx('fairwayslive.com', { MAIL_WORKER: w, MAIL_ENABLED: 'true', MAIL_TO_ADDRESS: 'owner@example.com' }), msg);
  assert.equal(r.sent, true);
  assert.equal(w.calls.length, 1);
  assert.equal(w.calls[0].init.method, 'POST');
  const raw = w.calls[0].init.body;
  assert.ok(raw.includes('From: "Fairways Live" <alerts@fairwayslive.com>'));
  assert.ok(raw.includes('Subject: New booking request'));
});

await test('mail Worker path still respects MAIL_ENABLED and the live host', async () => {
  const w = fakeWorker();
  assert.equal((await emailChris(ctx('fairwayslive.com', { MAIL_WORKER: w, MAIL_ENABLED: 'false' }), msg)).skipped, 'mail off');
  assert.equal((await emailChris(ctx('x.golf-platform.pages.dev', { MAIL_WORKER: w, MAIL_ENABLED: 'true' }), msg)).skipped, 'not the live site');
  assert.equal(w.calls.length, 0);
});

await test('a mail Worker error is caught and never thrown', async () => {
  const r = await emailChris(ctx('fairwayslive.com', { MAIL_WORKER: fakeWorker(502), MAIL_ENABLED: 'true' }), msg);
  assert.equal(r.mail_error, true);
});

if (failed) process.exitCode = 1;
