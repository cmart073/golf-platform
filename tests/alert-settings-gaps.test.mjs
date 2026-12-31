// FL-85, Test Guy's release check. What a customer, an organizer or Chris
// would feel when a secret or a binding is missing or pasted wrong. Real
// endpoints and Workers, a real SQLite database built from migrations/,
// made-up values, a fake network. Never sends anything anywhere.
// Run: node tests/alert-settings-gaps.test.mjs
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import './helpers/cf-email-stub.mjs';
import { areaGate } from '../functions/_area_gate.js';
import { onRequestPost as book } from '../functions/api/public/lead.js';
import { runJobs, _resetMemory } from '../workers/fairways-ops/worker.js';

const mailWorker = (await import('../workers/fairways-mail/worker.js')).default;
const root = fileURLToPath(new URL('..', import.meta.url));
const BOSS = 'boss@owner.example';
const TEAM = 'team.example.cloudflareaccess.com';
const AUD = { manage: 'aud-customers', owner: 'aud-owner' };
const HOME = { manage: 'fairwayslive.com', owner: 'owner.fairwayslive.com' };

let passed = 0; let failed = 0;
async function test(name, fn) {
  _resetMemory(); logs.length = 0; outside.length = 0;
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
const outside = [];
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.startsWith(`https://${TEAM}/`)) return Response.json({ keys: [jwk] });
  outside.push(u);
  throw new Error('unexpected request');
};
async function signedIn(email, env, area = 'manage', host = HOME[area]) {
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const p = `${enc({ alg: 'RS256', kid: 'k1' })}.${enc({ email, aud: [AUD[area]], iss: `https://${TEAM}`, exp: Math.floor(Date.now() / 1000) + 600 })}`;
  const sig = Buffer.from(await crypto.subtle.sign(ALG.name, pair.privateKey, new TextEncoder().encode(p))).toString('base64url');
  const data = {};
  const res = await areaGate(area)({
    request: new Request(`https://${host}/${area}/api/me`, { headers: { 'Cf-Access-Jwt-Assertion': `${p}.${sig}` } }),
    env: { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD_MANAGE: AUD.manage, ACCESS_AUD_OWNER: AUD.owner, ...env }, data, next: async () => new Response('in'),
  });
  return { status: res.status, owner: !!data.access?.owner };
}

// ---- Owner list ----------------------------------------------------------
const HOSTS = ['owner.fairwayslive.com', 'fairwayslive.com', 'abc123.golf-platform.pages.dev'];

await test('OWNER_EMAILS missing: nobody becomes owner by being first in, live or preview', async () => {
  // Before FL-85 the list shipped in wrangler.toml with every deploy, so this
  // could not happen. Previews share the live database, and a saved owner
  // stays owner after the secret is fixed.
  for (const host of HOSTS) {
    const db = d1();
    const r = await signedIn('stranger@else.example', { DB: db }, 'owner', host);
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
    for (const area of ['manage', 'owner']) assert.equal((await signedIn('stranger@else.example', { DB: db, OWNER_EMAILS: v }, area)).status, 403, `${area} ${v}`);
    const org = await signedIn('pat@club.example', { DB: db, OWNER_EMAILS: v });
    assert.deepEqual([org.status, org.owner], [200, false], v);
  }
  assert.equal((await signedIn(BOSS, { DB: withOrganizer(), OWNER_EMAILS: ` ${BOSS.toUpperCase()},\n` }, 'owner')).owner, true, 'spaces, capitals and a last comma are fine');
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
  return { db, status: res.status, saved: db.raw.prepare('SELECT name, phone FROM leads').all() };
}

await test('booking is saved and answered whatever state the secrets are in', async () => {
  for (const secret of [BOSS, undefined, `"${BOSS}"`, `${BOSS}, two@x.example`]) {
    const r = await bookOne(mailEnv(secret));
    assert.equal(r.status, 201, String(secret));
    assert.deepEqual(r.saved.map((x) => ({ ...x })), [{ name: 'Pat Customer', phone: '555 0100' }], String(secret));
  }
});

await test('booking email that cannot go out: saved, kept as an alert with no personal details, no other email or service tried', async () => {
  const mail = mailEnv(undefined); let tries = 0;
  const r = await bookOne({ ...mail, EMAIL: { send: async () => { tries++; throw new Error('mail down'); } } });
  assert.equal(r.saved.length, 1); assert.equal(tries, 1); assert.deepEqual(outside, []);
  const kept = r.db.raw.prepare("SELECT last_detail FROM monitor_state WHERE check_id LIKE 'waiting:%'").all();
  assert.equal(kept.length, 1);
  assert.match(kept[0].last_detail, /booking or upgrade email did not go out/);
  assert.ok(!/pat|555|private note|owner\.example/i.test(kept[0].last_detail), kept[0].last_detail);
});

await test('a typo in REQUEST_MAIL_TO never sends a customer\'s details to a stranger', async () => {
  const mail = mailEnv('boss@ownr.example');
  await bookOne(mail);
  assert.ok(!mail.to.includes('boss@ownr.example'), 'name, email, phone and note went to the mistyped address, with no error');
});

await test('daily mail check is not "ok" while booking emails cannot be sent', async () => {
  const mail = mailEnv(undefined);
  const post = await mailWorker.fetch(new Request('https://m/', { method: 'POST', body: 'From: x <alerts@fairwayslive.com>\r\n\r\nhi' }), mail);
  const db = d1();
  await runJobs('17 11 * * *', { DB: db, MAIL_WORKER: { fetch: (u, i) => mailWorker.fetch(new Request(u, i), mail) } });
  const row = db.raw.prepare("SELECT status FROM monitor_state WHERE check_id = 'mail'").get();
  assert.ok(post.status < 400 || row.status !== 'ok', `booking email answers ${post.status}, the daily check says ${row.status}`);
});

// ---- Outage alerts (fairways-ops) -----------------------------------------
const up = async (u) => (String(u).endsWith('/admin')
  ? new Response(null, { status: 302, headers: { Location: `https://${TEAM}/cdn-cgi/access/login` } })
  : new Response('<!doctype html><div id="root"></div><script src="/assets/index-a1.js"></script>', { status: 200 }));

await test('ops: alerts that can not go out show up before the first outage, where Ops Watch looks', async () => {
  const db = d1();
  await runJobs('*/5 * * * *', { DB: db, SITE: 'https://fairwayslive.com', MONITOR_BOARD: '' }, { fetcher: up });
  const row = db.raw.prepare("SELECT status, last_detail FROM monitor_state WHERE check_id = 'alerts'").get();
  assert.equal(row.status, 'off'); assert.match(row.last_detail, /MAIL_WORKER/);
});

console.log(`alert-settings gaps: ${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
