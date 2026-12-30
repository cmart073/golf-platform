// FL-85: the repo is public, so the alert topic, the owner list and the
// request-mail address are Cloudflare secrets, never tracked values.
// These tests run the real code paths with made-up values and a fake
// network: what gets sent, where, and what happens with no secret.
// Never sends anything anywhere.
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import './helpers/cf-email-stub.mjs';
import { reportError } from '../functions/_alert.js';
import { alertTopic, ownerEmails, _resetWarned } from '../functions/_secrets.js';
import { onRequestPost as clientError } from '../functions/api/public/client-error.js';
import { pushAlert } from '../workers/fairways-ops/worker.js';
import { runBackup } from '../workers/fairways-ops/backup.js';
import { resolveAccess } from '../functions/_org_access.js';
import { isOrganizerEmail } from '../functions/_access_eval.js';

const mailWorker = (await import('../workers/fairways-mail/worker.js')).default;

// Made-up topics, long and random-looking like the real one must be.
const NEW_TOPIC = 'madeup-alerts-Qx7Lm2Vt9Rk4Hp8Zs3Nd';
const OLD_STYLE = 'madeup-oldname-Wb5Jy1Uc6Ef0Gt2Ka9Lq';

let failed = 0;
let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '\n  ', e.message); }
}

const realFetch = globalThis.fetch;
const sent = [];
globalThis.fetch = async (url, init) => { sent.push({ url: String(url), init }); return new Response('{}', { status: 200 }); };
const logs = [];
console.error = (...a) => logs.push(a.join(' '));
console.warn = (...a) => logs.push(a.join(' '));
const ntfySends = () => sent.filter((c) => c.url.startsWith('https://ntfy.sh/'));

// A fake D1 good enough for the rate limiter in client-error.
const rlDb = { prepare: () => ({ bind() { return this; }, first: async () => ({ count: 1, n: 1 }), run: async () => ({}), all: async () => ({ results: [] }) }) };

function crashReport(env, page = '/alert-test', host = 'fairwayslive.com') {
  const request = new Request(`https://${host}/api/public/client-error`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: `https://${host}`, 'CF-Connecting-IP': `10.0.0.${Math.floor(Math.random() * 250)}` },
    body: JSON.stringify({ page, message: `boom ${Math.random()}`, stack: 'at x' }),
  });
  return clientError({ request, env: { DB: rlDb, ...env }, waitUntil: () => {} });
}

// 1. The alert goes to the topic in the secret, through the real crash-report
//    endpoint on the live host.
await test('live crash report pushes to the topic from ALERT_TOPIC_SECRET', async () => {
  sent.length = 0;
  const res = await crashReport({ ALERT_TOPIC_SECRET: NEW_TOPIC });
  const out = await res.json();
  assert.equal(out.sent, true, JSON.stringify(out));
  assert.equal(ntfySends().length, 1);
  assert.equal(ntfySends()[0].url, `https://ntfy.sh/${NEW_TOPIC}`);
  assert.ok(!JSON.stringify(out).includes(NEW_TOPIC), 'the answer never shows the topic');
});

// 2. The old setting name is ignored: nothing ever goes to it.
await test('old ALERT_NTFY_TOPIC alone sends nothing', async () => {
  sent.length = 0;
  _resetWarned();
  const res = await crashReport({ ALERT_NTFY_TOPIC: OLD_STYLE });
  const out = await res.json();
  assert.equal(out.sent, false);
  assert.equal(ntfySends().length, 0, 'sent to the old topic');
});

await test('with both set, only the secret topic gets the push', async () => {
  sent.length = 0;
  await (await crashReport({ ALERT_TOPIC_SECRET: NEW_TOPIC, ALERT_NTFY_TOPIC: OLD_STYLE })).json();
  assert.deepEqual(ntfySends().map((c) => c.url), [`https://ntfy.sh/${NEW_TOPIC}`]);
});

// 3. No secret: the endpoint answers, nothing crashes, nothing is sent, and
//    the log says alerts are off (once).
await test('secret missing: no crash, no push, one log line', async () => {
  sent.length = 0;
  logs.length = 0;
  _resetWarned();
  const res = await crashReport({});
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.equal(out.sent, false);
  assert.equal(out.skipped, 'no destination');
  await crashReport({});
  const plain = await crashReport({}, '/some-page');
  assert.equal(plain.status, 204);
  assert.equal(ntfySends().length, 0);
  assert.equal(logs.filter((l) => /ALERT_TOPIC_SECRET is not set/.test(l)).length, 1);
  assert.doesNotThrow(() => reportError(undefined, 'x', new Error('no context')));
});

// 4. A short, guessable or odd value is treated as not set.
await test('weak or odd topics are refused', async () => {
  for (const bad of ['alerts', 'fairways', 'a'.repeat(23), `${'a'.repeat(30)}/x`, `${'a'.repeat(30)}?x=1`, 'a'.repeat(65), 'with space in the name abcdefghij', 42, null]) {
    sent.length = 0;
    assert.equal(alertTopic({ ALERT_TOPIC_SECRET: bad }), null, String(bad));
    await (await crashReport({ ALERT_TOPIC_SECRET: bad })).json();
    assert.equal(ntfySends().length, 0, `sent with ${bad}`);
  }
});

await test('a pasted secret with spaces or a newline still works', async () => {
  sent.length = 0;
  await (await crashReport({ ALERT_TOPIC_SECRET: `  ${NEW_TOPIC}\n` })).json();
  assert.deepEqual(ntfySends().map((c) => c.url), [`https://ntfy.sh/${NEW_TOPIC}`]);
});

await test('preview hosts still never push, secret or not', async () => {
  sent.length = 0;
  await (await crashReport({ ALERT_TOPIC_SECRET: NEW_TOPIC }, '/alert-test', 'abc123.golf-platform.pages.dev')).json();
  assert.equal(ntfySends().length, 0);
});

// 5. The fairways-ops Worker: outage pushes and backup pushes.
await test('ops monitor push: secret topic only, quiet without it', async () => {
  const calls = [];
  const f = async (u) => { calls.push(String(u)); return new Response('', { status: 200 }); };
  const alert = { title: 'Fairways Live: home page down', body: 'home failed twice: HTTP 502' };
  assert.deepEqual(await pushAlert({ ALERT_TOPIC_SECRET: NEW_TOPIC }, alert, f), { ntfy: 200 });
  assert.deepEqual(await pushAlert({ ALERT_NTFY_TOPIC: OLD_STYLE }, alert, f), { skipped: 'no topic' });
  assert.deepEqual(await pushAlert({}, alert, f), { skipped: 'no topic' });
  assert.deepEqual(calls, [`https://ntfy.sh/${NEW_TOPIC}`]);
});

await test('backup failure push: secret topic only, job still finishes without it', async () => {
  const brokenDb = { prepare() { throw new Error('db down'); } };
  for (const [env, want] of [[{ ALERT_TOPIC_SECRET: NEW_TOPIC }, [`https://ntfy.sh/${NEW_TOPIC}`]], [{ ALERT_NTFY_TOPIC: OLD_STYLE }, []], [{}, []]]) {
    const calls = [];
    const r = await runBackup({ DB: brokenDb, ...env }, { fetchFn: async (u) => { calls.push(String(u)); return new Response(''); } });
    assert.equal(r.ok, false);
    assert.deepEqual(calls, want, JSON.stringify(env));
  }
});

// 6. Owners come from the OWNER_EMAILS secret (made-up addresses).
function ownerDb({ owners = [], members = [] } = {}) {
  const admin = new Set(owners);
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => {
      if (/COUNT\(\*\) AS n FROM admin_users/.test(sql)) return { n: admin.size };
      if (/COUNT\(\*\) AS n FROM org_members/.test(sql)) return { n: members.length };
      if (/FROM admin_users WHERE lower\(email\)/.test(sql)) return admin.has(args[0]) ? { ok: 1 } : null;
      if (/FROM admin_users WHERE email/.test(sql)) return admin.has(args[0]) ? { role: 'owner' } : null;
      if (/FROM org_members WHERE lower\(email\)/.test(sql)) return members.some((m) => m.email === args[0]) ? { ok: 1 } : null;
      return null;
    },
    all: async () => ({ results: members.filter((m) => m.email === args[0]) }),
    run: async () => { if (/INSERT OR IGNORE INTO admin_users/.test(sql)) admin.add(args[0]); return {}; },
  });
  return { prepare: (sql) => stmt(sql), admin };
}

await test('OWNER_EMAILS makes the owner, and blocks the first-in claim', async () => {
  const db = ownerDb({ members: [{ email: 'pat@club.example', org_id: 'org_a' }] });
  const env = { OWNER_EMAILS: 'Boss@Owner.example' };
  assert.equal((await resolveAccess(db, 'boss@owner.example', env)).owner, true);
  const stranger = await resolveAccess(db, 'stranger@else.example', env);
  assert.equal(stranger.owner, false);
  assert.equal(db.admin.size, 0, 'nobody was saved as owner');
  const fresh = ownerDb();
  assert.equal((await resolveAccess(fresh, 'stranger@else.example', env)).owner, false, 'brand new database still refuses a stranger');
  assert.equal(fresh.admin.size, 0);
});

await test('OWNER_EMAILS lets the owner past the Access organizer check', async () => {
  const db = ownerDb();
  assert.equal(await isOrganizerEmail(db, 'boss@owner.example', { OWNER_EMAILS: 'boss@owner.example' }), true);
  assert.equal(await isOrganizerEmail(db, 'stranger@else.example', { OWNER_EMAILS: 'boss@owner.example' }), false);
});

await test('OWNER_EMAILS wins over the old name; the old name is only a fallback', async () => {
  assert.deepEqual(ownerEmails({ OWNER_EMAILS: 'a@x.example', ADMIN_EMAILS: 'b@x.example' }), ['a@x.example']);
  assert.deepEqual(ownerEmails({ ADMIN_EMAILS: 'b@x.example' }), ['b@x.example']);
  assert.deepEqual(ownerEmails({ OWNER_EMAILS: '  ', ADMIN_EMAILS: 'b@x.example' }), ['b@x.example']);
  assert.deepEqual(ownerEmails({}), []);
});

// 7. Request mail: locked to the brand address by the binding (Review Guy
//    and Test Guy, Dec 27: with no lock, Workers Paid could send anywhere).
const mailTomlText = readFileSync(new URL('../workers/fairways-mail/wrangler.toml', import.meta.url), 'utf8').replace(/^\s*#.*$/gm, '');
const emailBlock = mailTomlText.split('[[send_email]]').find((b) => /name\s*=\s*"EMAIL"/.test(b)) || '';
const lockedTo = /destination_address\s*=\s*"([^"]*)"/.exec(emailBlock)?.[1];
// Acts like Cloudflare: a send to anyone but the locked address is refused.
const lockedBinding = (sends) => ({ send: async (m) => { if (!lockedTo || m.to !== lockedTo) { const e = new Error(`recipient ${m.to} refused`); e.code = 'E_RECIPIENT_NOT_ALLOWED'; throw e; } sends.push(m); } });
function rawFrom(from = 'alerts@fairwayslive.com', to = 'chris@fairwayslive.com') {
  return `From: Fairways Live <${from}>\r\nTo: ${to}\r\nSubject: New booking request\r\n\r\nbody`;
}

await test('mail Worker EMAIL binding is locked to the brand address, same as its TO', async () => {
  const { TO } = await import('../workers/fairways-mail/address.js');
  assert.equal(lockedTo, 'chris@fairwayslive.com');
  assert.equal(TO, lockedTo);
  const { MAIL_TO } = await import('../functions/_mail.js');
  assert.equal(MAIL_TO, lockedTo, 'the To line matches the real recipient');
});

await test('mail Worker sends request mail to the locked address, whatever the message says', async () => {
  const sends = [];
  const r = await mailWorker.fetch(new Request('https://mail/', { method: 'POST', body: rawFrom('alerts@fairwayslive.com', 'someone@else.example') }), { EMAIL: lockedBinding(sends) });
  assert.equal(r.status, 200, await r.clone().text());
  assert.deepEqual(sends.map((m) => [m.from, m.to]), [['alerts@fairwayslive.com', 'chris@fairwayslive.com']]);
});

await test('mail Worker error answer carries only the code, never an address or text', async () => {
  const env = { EMAIL: { send: async () => { const e = new Error('could not deliver to person@private.example'); e.code = 'E_RECIPIENT_NOT_ALLOWED'; throw e; } } };
  const r = await mailWorker.fetch(new Request('https://mail/', { method: 'POST', body: rawFrom() }), env);
  assert.equal(r.status, 502);
  const t = await r.text();
  assert.equal(t, 'E_RECIPIENT_NOT_ALLOWED');
});

await test('mail Worker health is ok only with its EMAIL binding', async () => {
  assert.equal((await mailWorker.fetch(new Request('https://mail/health'), {})).status, 503);
  const ok = await mailWorker.fetch(new Request('https://mail/health'), { EMAIL: lockedBinding([]) });
  assert.equal(await ok.text(), 'ok');
});

// 7b. Owner claim: only on this computer (Review Guy and Test Guy, Dec 27).
await test('empty owner list: nobody is saved as owner on a deployed host', async () => {
  for (const list of [undefined, '', '  ', ',', ' , ']) {
    const db = ownerDb();
    const a = await resolveAccess(db, 'first@else.example', { OWNER_EMAILS: list }, { allowBootstrap: false });
    assert.equal(a.owner, false, String(list));
    assert.equal(a.ownerMissing, true, String(list));
    assert.equal(db.admin.size, 0, `saved as owner with ${list}`);
  }
});

await test('empty owner list: organizers keep their own organizations', async () => {
  const db = ownerDb({ members: [{ email: 'pat@club.example', org_id: 'org_a' }] });
  const pat = await resolveAccess(db, 'pat@club.example', {}, { allowBootstrap: false });
  assert.deepEqual([pat.owner, pat.orgIds, pat.ownerMissing], [false, ['org_a'], undefined]);
});

await test('localhost on a brand new database still lets the first person in (local dev)', async () => {
  const db = ownerDb();
  assert.equal((await resolveAccess(db, 'dev@local.example', {}, { allowBootstrap: true })).claimed, true);
  assert.equal((await resolveAccess(db, 'next@local.example', {}, { allowBootstrap: true })).owner, false);
});

// 7c. The ops Worker shows whether phone alerts are on, where Ops Watch reads.
function stateDb() {
  const rows = new Map();
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => (/FROM monitor_state WHERE check_id/.test(sql) ? rows.get(args[0]) || null : null),
    run: async () => { if (/INSERT INTO monitor_state/.test(sql)) { const [check_id, status, fails, last_ok_at, last_fail_at, last_detail, updated_at] = args; rows.set(check_id, { check_id, status, fails, last_ok_at, last_fail_at, last_detail, updated_at }); } return {}; },
    all: async () => ({ results: [...rows.values()] }),
  });
  return { prepare: (sql) => stmt(sql), rows };
}
await test('ops: alerts row is off without a working topic, on with one; one proof push only', async () => {
  const { recordAlertsSetting, _resetMemory } = await import('../workers/fairways-ops/worker.js');
  _resetMemory();
  const db = stateDb();
  const calls = [];
  const f = async (u, i) => { calls.push([String(u), i.headers.Title]); return new Response('{}'); };
  for (const bad of [undefined, 'short', `"${NEW_TOPIC}"`, `https://ntfy.sh/${NEW_TOPIC}`]) {
    const s = await recordAlertsSetting({ DB: db, ALERT_TOPIC_SECRET: bad }, '2026-12-28T00:00:00Z', f);
    assert.equal(s.status, 'off', String(bad));
  }
  assert.equal(db.rows.get('alerts').status, 'off');
  assert.equal(calls.length, 0);
  await recordAlertsSetting({ DB: db, ALERT_TOPIC_SECRET: NEW_TOPIC }, '2026-12-28T00:05:00Z', f);
  await recordAlertsSetting({ DB: db, ALERT_TOPIC_SECRET: NEW_TOPIC }, '2026-12-28T00:10:00Z', f);
  assert.equal(db.rows.get('alerts').status, 'ok');
  assert.deepEqual(calls, [[`https://ntfy.sh/${NEW_TOPIC}`, 'Fairways Live: outage alerts on']]);
  assert.ok(!JSON.stringify([...db.rows.values()]).includes(NEW_TOPIC), 'the topic is never stored');
});

await test('ops: database down or not saving never sends "nothing is wrong"', async () => {
  const { recordAlertsSetting, _resetMemory } = await import('../workers/fairways-ops/worker.js');
  const calls = [];
  const f = async (u) => { calls.push(String(u)); return new Response('{}'); };
  _resetMemory();
  const down = { prepare() { throw new Error('D1 down'); } };
  for (let i = 0; i < 4; i++) assert.equal((await recordAlertsSetting({ DB: down, ALERT_TOPIC_SECRET: NEW_TOPIC }, `2026-12-28T01:0${i}:00Z`, f)).status, 'unproved');
  _resetMemory();
  const noSave = stateDb();
  const realPrepare = noSave.prepare;
  noSave.prepare = (sql) => (/INSERT/.test(sql) ? { bind: () => ({ run: async () => { throw new Error('read only'); } }) } : realPrepare(sql));
  for (let i = 0; i < 4; i++) await recordAlertsSetting({ DB: noSave, ALERT_TOPIC_SECRET: NEW_TOPIC }, `2026-12-28T02:0${i}:00Z`, f);
  assert.deepEqual(calls, [], 'pushed while the state was unknown or could not be saved');
});

await test('ops: a refused proof push is tried again; ok only after ntfy accepts', async () => {
  const { recordAlertsSetting, _resetMemory } = await import('../workers/fairways-ops/worker.js');
  _resetMemory();
  const db = stateDb();
  let accept = false;
  const calls = [];
  const f = async (u) => { calls.push(String(u)); return new Response('{}', { status: accept ? 200 : 429 }); };
  const env = { DB: db, ALERT_TOPIC_SECRET: NEW_TOPIC };
  assert.equal((await recordAlertsSetting(env, '2026-12-28T03:00:00Z', f)).status, 'unproved');
  assert.match(db.rows.get('alerts').last_detail, /refused \(HTTP 429\)/);
  _resetMemory();
  accept = true;
  assert.equal((await recordAlertsSetting(env, '2026-12-28T03:05:00Z', f)).status, 'ok');
  _resetMemory();
  await recordAlertsSetting(env, '2026-12-28T03:10:00Z', f);
  assert.equal(calls.length, 2, 'one refused, one accepted, then none');
});

await test('ops: a new alert name gets its own proof push', async () => {
  const { recordAlertsSetting, _resetMemory } = await import('../workers/fairways-ops/worker.js');
  _resetMemory();
  const db = stateDb();
  const calls = [];
  const f = async (u) => { calls.push(String(u)); return new Response('{}'); };
  await recordAlertsSetting({ DB: db, ALERT_TOPIC_SECRET: NEW_TOPIC }, '2026-12-28T04:00:00Z', f);
  _resetMemory();
  await recordAlertsSetting({ DB: db, ALERT_TOPIC_SECRET: OLD_STYLE }, '2026-12-28T04:05:00Z', f);
  _resetMemory();
  await recordAlertsSetting({ DB: db, ALERT_TOPIC_SECRET: OLD_STYLE }, '2026-12-28T04:10:00Z', f);
  assert.deepEqual(calls, [`https://ntfy.sh/${NEW_TOPIC}`, `https://ntfy.sh/${OLD_STYLE}`]);
  assert.ok(!JSON.stringify([...db.rows.values()]).includes(OLD_STYLE), 'the topic is never stored');
});

// 7d. /alert-test shows only a status, never the push service's own text.
await test('/alert-test answer holds only sent, a status code and a skip reason', async () => {
  const saved = globalThis.fetch;
  globalThis.fetch = async () => new Response('topic secret-looking-text refused', { status: 429 });
  const out = await (await crashReport({ ALERT_TOPIC_SECRET: NEW_TOPIC })).json();
  globalThis.fetch = saved;
  assert.deepEqual(out, { sent: false, ntfy: 429 });
});

// 8. Guard for tracked files (the card asks for this search; behaviour is
//    proved above). Generic patterns only: no real value is written here.
const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter((f) => f && existsSync(f));
const text = (f) => { try { const b = readFileSync(f); return b.includes(0) ? '' : b.toString('utf8'); } catch { return ''; } };
const PERSONAL = /@(gmail|googlemail|yahoo|hotmail|outlook|icloud|aol)\.[a-z]+/i;

await test('no tracked file holds a personal mailbox address', () => {
  const hits = tracked.filter((f) => PERSONAL.test(text(f)));
  assert.deepEqual(hits, []);
});

await test('no wrangler.toml sets a topic, owner list or mail address', () => {
  for (const f of tracked.filter((x) => x.endsWith('wrangler.toml'))) {
    const t = text(f);
    for (const key of ['ALERT_NTFY_TOPIC', 'ALERT_TOPIC_SECRET', 'ADMIN_EMAILS', 'OWNER_EMAILS', 'MAIL_TO_ADDRESS', 'REQUEST_MAIL_TO']) {
      assert.ok(!new RegExp(`^\\s*${key}\\s*=`, 'm').test(t), `${f} sets ${key}`);
    }
    for (const m of t.matchAll(/destination_address\s*=\s*"([^"]*)"/g)) assert.equal(m[1], 'chris@fairwayslive.com', `${f} locks mail to another address`);
    assert.ok(!/repo is private/i.test(t), `${f} says the repo is private`);
    assert.ok(!/@[a-z0-9-]+\.[a-z]+"/i.test(t.replace(/"[^"]*@fairwayslive\.com"/g, '')), `${f} holds an email address other than fairwayslive.com`);
  }
});

await test('code never writes a literal ntfy topic', () => {
  // ntfy's health address is the one exception: it is no alert name (FL-87).
  const hits = tracked.filter((f) => /^(functions|workers|src|scripts)\//.test(f) && /ntfy\.sh\/[A-Za-z0-9_-]/.test(text(f).replaceAll("https://ntfy.sh/v1/health'", '')));
  assert.deepEqual(hits, []);
});

// Where git history is there (local runs; CI checks out one commit), take
// the values that were public before FL-85 from the last commit before it
// and make sure none of them is back in a tracked file.
await test('values public before FL-85 are not in any tracked file (needs history)', () => {
  let old;
  try { old = execFileSync('git', ['show', '4e0f745:wrangler.toml'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { console.log('   (skipped: no history in this checkout)'); return; }
  const values = [...old.matchAll(/^(ALERT_NTFY_TOPIC|MAIL_TO_ADDRESS|ADMIN_EMAILS)\s*=\s*"([^"]+)"/gm)].map((m) => m[2]);
  assert.ok(values.length >= 2, 'could not read the old values');
  for (const v of new Set(values)) {
    const hits = tracked.filter((f) => text(f).includes(v));
    assert.deepEqual(hits, [], 'an old public value is back');
  }
});

globalThis.fetch = realFetch;
console.log(`alert-settings tests: ${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
