// FL-85: the repo is public, so the owner list is a Cloudflare secret and
// mail goes to the public brand address, never a tracked private value.
// These tests run the real code paths with made-up values and a fake
// network. Never sends anything anywhere. Alerts themselves: alert-mail,
// alert-retry (FL-90).
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import './helpers/cf-email-stub.mjs';
import { reportError } from '../functions/_alert.js';
import { ownerEmails } from '../functions/_secrets.js';
import { resolveOwner, resolveMember } from '../functions/_org_access.js';
import { isOrganizerEmail } from '../functions/_access_eval.js';

const mailWorker = (await import('../workers/fairways-mail/worker.js')).default;

let failed = 0;
let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '\n  ', e.message); }
}

const realFetch = globalThis.fetch;
const asked = [];
globalThis.fetch = async (url) => { asked.push(String(url)); return new Response('{}'); };
console.error = () => {};
console.warn = () => {};

// The old alert settings are gone (FL-90): a value left behind in
// Cloudflare until it is deleted there does nothing.
await test('a leftover alert name is not read: nothing is sent to an outside service', async () => {
  const env = { ALERT_TOPIC_SECRET: 'madeup-alerts-Qx7Lm2Vt9Rk4Hp8Zs3Nd', ALERT_NTFY_TOPIC: 'madeup-oldname-Wb5Jy1Uc6Ef0Gt2Ka9Lq' };
  const r = await reportError({ request: new Request('https://fairwayslive.com/api/x'), env }, 'GET /api/x', new Error('boom'));
  assert.equal(r.skipped, 'no destination');
  assert.deepEqual(asked, []);
  assert.doesNotThrow(() => reportError(undefined, 'x', new Error('no context')));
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
  assert.equal((await resolveOwner(db, 'boss@owner.example', env)).owner, true);
  const stranger = await resolveOwner(db, 'stranger@else.example', env);
  assert.equal(stranger.owner, false);
  assert.equal(db.admin.size, 0, 'nobody was saved as owner');
  const fresh = ownerDb();
  assert.equal((await resolveOwner(fresh, 'stranger@else.example', env)).owner, false, 'brand new database still refuses a stranger');
  assert.equal(fresh.admin.size, 0);
});

await test('OWNER_EMAILS gives nobody a way past the organizers Access rule (FL-91)', async () => {
  const db = ownerDb();
  assert.equal(await isOrganizerEmail(db, 'boss@owner.example', { OWNER_EMAILS: 'boss@owner.example' }), false);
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
    const a = await resolveOwner(db, 'first@else.example', { OWNER_EMAILS: list }, { allowBootstrap: false });
    assert.equal(a.owner, false, String(list));
    assert.equal(a.ownerMissing, true, String(list));
    assert.equal(db.admin.size, 0, `saved as owner with ${list}`);
  }
});

await test('empty owner list: organizers keep their own organizations', async () => {
  const db = ownerDb({ members: [{ email: 'pat@club.example', org_id: 'org_a' }] });
  const pat = await resolveMember(db, 'pat@club.example');
  assert.deepEqual([pat.owner, pat.orgIds], [false, ['org_a']]);
  assert.equal((await resolveOwner(db, 'pat@club.example', {}, { allowBootstrap: false })).owner, false);
});

await test('localhost on a brand new database still lets the first person in (local dev)', async () => {
  const db = ownerDb();
  assert.equal((await resolveOwner(db, 'dev@local.example', {}, { allowBootstrap: true })).claimed, true);
  assert.equal((await resolveOwner(db, 'next@local.example', {}, { allowBootstrap: true })).owner, false);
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

await test('nothing in the code, settings or docs uses ntfy any more', () => {
  const hits = tracked.filter((f) => (/^(functions|workers|src|scripts|docs|public|migrations)\//.test(f) || /^[^/]+\.(toml|js|html|json)$/.test(f)) && /ntfy|ALERT_NTFY/i.test(text(f)));
  assert.deepEqual(hits, []);
  const code = tracked.filter((f) => /^(functions|workers|src|scripts)\//.test(f) && /ALERT_TOPIC_SECRET/.test(text(f)));
  assert.deepEqual(code, [], 'the old alert secret is still read or required');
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
