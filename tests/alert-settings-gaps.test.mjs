// FL-85, Test Guy's release check. What a customer, an organizer or Chris
// would feel when one of the three secrets is missing or pasted wrong. Real
// endpoints and Workers, a real SQLite database built from migrations/,
// made-up values, a fake network. Never sends anything anywhere.
// Run: node tests/alert-settings-gaps.test.mjs
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import './helpers/cf-email-stub.mjs';
import { _resetWarned } from '../functions/_secrets.js';
import { onRequest as adminGate } from '../functions/api/admin/_middleware.js';
import { onRequestPost as book } from '../functions/api/public/lead.js';
import { runJobs, _resetMemory } from '../workers/fairways-ops/worker.js';

const mailWorker = (await import('../workers/fairways-mail/worker.js')).default;
const root = fileURLToPath(new URL('..', import.meta.url));
const TOPIC = 'madeup-gap-topic-Zr6Tn1Xc8Mw3Jh5Q';
const BOSS = 'boss@owner.example';
const TEAM = 'team.example.cloudflareaccess.com';
const AUD = 'aud-made-up';

let passed = 0; let failed = 0;
async function test(name, fn) {
  _resetWarned(); _resetMemory(); logs.length = 0; pushes.length = 0;
  try { await fn(); passed++; console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '\n  ', e.message); }
}
const logs = [];
console.error = (...a) => logs.push(a.join(' '));
console.warn = (...a) => logs.push(a.join(' '));

function d1() {
  const db = new DatabaseSync(':memory:');
  const dir = join(root, 'migrations');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) db.exec(readFileSync(join(dir, f), 'utf8'));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async (col) => { const r = db.prepare(sql).get(...args) ?? null; return col && r ? r[col] : r; },
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) }, results: [] }; },
  });
  return { raw: db, prepare: (sql) => stmt(sql), batch: async (list) => Promise.all(list.map((s) => s.run())) };
}
const withOrganizer = () => {
  const db = d1();
  db.raw.exec("INSERT INTO organizations (id, name, slug) VALUES ('org_a', 'A', 'a')");
  db.raw.exec("INSERT INTO org_members (id, org_id, email) VALUES ('m1', 'org_a', 'pat@club.example')");
  return db;
};

// Signed-in people: real Access-style tokens, checked by the real gate.
const ALG = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
const pair = await crypto.subtle.generateKey({ ...ALG, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify']);
const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k1' };
const pushes = [];
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.startsWith(`https://${TEAM}/`)) return Response.json({ keys: [jwk] });
  if (u.startsWith('https://ntfy.sh/')) { pushes.push({ url: u, body: String(init?.body || '') }); return new Response('{}'); }
  throw new Error('unexpected request');
};
async function signedIn(email, env, host = 'fairwayslive.com') {
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const p = `${enc({ alg: 'RS256', kid: 'k1' })}.${enc({ email, aud: [AUD], iss: `https://${TEAM}`, exp: Math.floor(Date.now() / 1000) + 600 })}`;
  const sig = Buffer.from(await crypto.subtle.sign(ALG.name, pair.privateKey, new TextEncoder().encode(p))).toString('base64url');
  const data = {};
  const res = await adminGate({
    request: new Request(`https://${host}/api/admin/me`, { headers: { 'Cf-Access-Jwt-Assertion': `${p}.${sig}` } }),
    env: { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, ...env }, data, next: async () => new Response('in'),
  });
  return { status: res.status, owner: !!data.access?.owner };
}

// ---- Owner list ----------------------------------------------------------
const HOSTS = ['fairwayslive.com', 'abc123.golf-platform.pages.dev'];

await test('OWNER_EMAILS missing: nobody becomes owner by being first in, live or preview', async () => {
  // Before FL-85 the list shipped in wrangler.toml with every deploy, so this
  // could not happen. Previews share the live database, and a saved owner
  // stays owner after the secret is fixed.
  for (const host of HOSTS) {
    const db = d1();
    const r = await signedIn('stranger@else.example', { DB: db }, host);
    const saved = db.raw.prepare("SELECT email FROM admin_users WHERE role = 'owner'").all();
    assert.equal(r.owner, false, `${host}: a stranger got in as owner`);
    assert.equal(saved.length, 0, `${host}: a stranger was saved as owner for good`);
  }
});

await test('OWNER_EMAILS missing: organizers still reach their own outing', async () => {
  const r = await signedIn('pat@club.example', { DB: withOrganizer() });
  assert.equal(r.status, 200, `organizer answered ${r.status}`);
  assert.equal(r.owner, false);
});

await test('OWNER_EMAILS pasted wrong: no stranger gets in, organizers unaffected', async () => {
  for (const v of [`"${BOSS}"`, `OWNER_EMAILS=${BOSS}`, `${BOSS}; two@x.example`, `Boss <${BOSS}>`]) {
    const db = withOrganizer();
    assert.equal((await signedIn('stranger@else.example', { DB: db, OWNER_EMAILS: v })).status, 403, v);
    const org = await signedIn('pat@club.example', { DB: db, OWNER_EMAILS: v });
    assert.deepEqual([org.status, org.owner], [200, false], v);
  }
  assert.equal((await signedIn(BOSS, { DB: withOrganizer(), OWNER_EMAILS: ` ${BOSS.toUpperCase()},\n` })).owner, true, 'spaces, capitals and a last comma are fine');
});

// ---- Booking requests and their email -------------------------------------
// The EMAIL binding acts as Cloudflare does for this account (Workers Paid,
// fairwayslive.com set up for Email Sending): any address, unless the
// binding in wrangler.toml names where it may send.
const mailToml = readFileSync(join(root, 'workers/fairways-mail/wrangler.toml'), 'utf8').replace(/^\s*#.*$/gm, '');
const block = mailToml.split('[[send_email]]').find((b) => /name\s*=\s*"EMAIL"/.test(b)) || '';
const lock = /destination_address(?:es)?\s*=\s*(\[[^\]]*\]|"[^"]*")/.exec(block)?.[1];
const allowed = lock ? [].concat(JSON.parse(lock)) : null;
function mailEnv(secret) {
  const to = [];
  return { to, REQUEST_MAIL_TO: secret, EMAIL: { send: async (m) => { if (allowed && !allowed.includes(m.to)) throw new Error('E_RECIPIENT_NOT_ALLOWED'); to.push(m.to); } } };
}
let n = 0;
async function bookOne(mail, env = {}) {
  const db = d1(); const waits = [];
  const res = await book({
    request: new Request('https://fairwayslive.com/api/public/lead', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://fairwayslive.com', 'CF-Connecting-IP': `10.9.0.${++n}` },
      body: JSON.stringify({ name: 'Pat Customer', email: 'pat@club.example', phone: '555 0100', package: 'Outing', notes: 'Private note' }),
    }),
    env: { DB: db, MAIL_ENABLED: 'true', MAIL_WORKER: { fetch: (u, i) => mailWorker.fetch(new Request(u, i), mail) }, ...env },
    waitUntil: (p) => waits.push(p),
  });
  await Promise.all(waits);
  return { status: res.status, saved: db.raw.prepare('SELECT name, phone FROM leads').all() };
}

await test('booking is saved and answered whatever state the secrets are in', async () => {
  for (const secret of [BOSS, undefined, `"${BOSS}"`, `${BOSS}, two@x.example`]) {
    const r = await bookOne(mailEnv(secret));
    assert.equal(r.status, 201, String(secret));
    assert.deepEqual(r.saved.map((x) => ({ ...x })), [{ name: 'Pat Customer', phone: '555 0100' }], String(secret));
  }
});

await test('booking email that cannot go out pushes an alert with no personal details', async () => {
  const mail = mailEnv(`"${BOSS}"`);
  const r = await bookOne({ ...mail, EMAIL: { send: async () => { throw new Error('mail down'); } } }, { ALERT_TOPIC_SECRET: TOPIC });
  assert.equal(r.saved.length, 1);
  assert.deepEqual(pushes.map((p) => p.url), [`https://ntfy.sh/${TOPIC}`]);
  assert.ok(!/pat|555|private note|owner\.example/i.test(pushes[0].body), pushes[0].body);
});

await test('a typo in REQUEST_MAIL_TO never sends a customer\'s details to a stranger', async () => {
  const mail = mailEnv('boss@ownr.example');
  await bookOne(mail, { ALERT_TOPIC_SECRET: TOPIC });
  assert.ok(!mail.to.includes('boss@ownr.example'), 'name, email, phone and note went to the mistyped address, with no error');
});

await test('daily mail check is not "ok" while booking emails cannot be sent', async () => {
  const mail = mailEnv(undefined);
  const post = await mailWorker.fetch(new Request('https://m/', { method: 'POST', body: 'From: x <alerts@fairwayslive.com>\r\n\r\nhi' }), mail);
  const db = d1();
  await runJobs('17 11 * * *', { DB: db, ALERT_TOPIC_SECRET: TOPIC, MAIL_WORKER: { fetch: (u, i) => mailWorker.fetch(new Request(u, i), mail) } }, { fetcher: fetch });
  const row = db.raw.prepare("SELECT status FROM monitor_state WHERE check_id = 'mail'").get();
  assert.ok(post.status < 400 || row.status !== 'ok', `booking email answers ${post.status}, the daily check says ${row.status}`);
});

// ---- Outage alerts (fairways-ops) -----------------------------------------
const up = async (u) => (String(u).endsWith('/admin')
  ? new Response(null, { status: 302, headers: { Location: `https://${TEAM}/cdn-cgi/access/login` } })
  : new Response('<!doctype html><div id="root"></div><script src="/assets/index-a1.js"></script>', { status: 200 }));

await test('ops: no working topic shows up before the first outage, where Ops Watch looks', async () => {
  // The site has /alert-test. The ops Worker has no address, so without a
  // sign in monitor_state a missing secret is found out by missing an outage.
  for (const secret of [undefined, 'short', `"${TOPIC}"`]) {
    const db = d1(); _resetMemory();
    await runJobs('*/5 * * * *', { DB: db, SITE: 'https://fairwayslive.com', MONITOR_BOARD: '', ALERT_TOPIC_SECRET: secret }, { fetcher: up });
    const rows = db.raw.prepare('SELECT check_id, status, last_detail FROM monitor_state').all();
    assert.ok(rows.some((r) => /alert/i.test(`${r.check_id} ${r.last_detail}`) && r.status !== 'ok'), `secret ${secret ? 'pasted wrong' : 'missing'}: ${rows.map((r) => `${r.check_id}=${r.status}`).join(' ')}, nothing says alerts are off`);
  }
});

await test('ops: real outage still pushes once, and once when back, to the secret topic only', async () => {
  const db = d1(); const sent = []; let down = true;
  const f = async (u, i) => { if (String(u).startsWith('https://ntfy.sh/')) { sent.push([String(u), i.headers.Title]); return new Response('{}'); } return down && !String(u).endsWith('/admin') ? new Response('', { status: 502 }) : up(u); };
  const env = { DB: db, SITE: 'https://fairwayslive.com', MONITOR_BOARD: '', ALERT_TOPIC_SECRET: TOPIC, ALERT_NTFY_TOPIC: 'madeup-leftover-old-topic-1234' };
  for (let i = 0; i < 3; i++) await runJobs('*/5 * * * *', env, { fetcher: f });
  down = false;
  for (let i = 0; i < 2; i++) await runJobs('*/5 * * * *', env, { fetcher: f });
  assert.ok(sent.every(([u]) => u === `https://ntfy.sh/${TOPIC}`), 'something went to another topic');
  const home = sent.filter(([, t]) => /home page/.test(t));
  assert.equal(home.length, 2, JSON.stringify(sent.map(([, t]) => t)));
});

console.log(`alert-settings gaps: ${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
