// FL-55b: Access External Evaluation lets org members through the
// Organizers policy with no hand step. Run: node tests/access-eval.test.mjs
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluate, isOrganizerEmail, getOwnKeys, resetCachesForTest, b64urlFromBytes } from '../functions/_access_eval.js';
import { onRequestGet as keysGet } from '../functions/api/access/keys.js';

const root = fileURLToPath(new URL('..', import.meta.url));
let passed = 0;
const t = async (name, fn) => { await fn(); passed++; console.log('PASS', name); };

function d1() {
  const db = new DatabaseSync(':memory:');
  const dir = join(root, 'migrations');
  for (const f of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) db.exec(readFileSync(join(dir, f), 'utf8'));
  const stmt = (sql, args = []) => ({
    bind(...a) { return stmt(sql, a); },
    async first() { return db.prepare(sql).get(...args) ?? null; },
    async all() { return { results: db.prepare(sql).all(...args) }; },
    async run() { db.prepare(sql).run(...args); return { meta: {} }; },
  });
  return { raw: db, prepare: (sql) => stmt(sql) };
}

const ALG = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
const enc = (o) => b64urlFromBytes(new TextEncoder().encode(JSON.stringify(o)));
const dec = (s) => JSON.parse(Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());
const TEAM = 'team.example.cloudflareaccess.com';
const AUD = 'aud-main';
const team = await crypto.subtle.generateKey({ ...ALG, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify']);
const teamPub = { ...(await crypto.subtle.exportKey('jwk', team.publicKey)), kid: 'team1' };
const fetchCerts = async () => ({ ok: true, json: async () => ({ keys: [teamPub] }) });
async function teamToken(payload, key = team.privateKey, kid = 'team1') {
  const h = enc({ alg: 'RS256', kid }); const p = enc(payload);
  const s = await crypto.subtle.sign(ALG.name, key, new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${b64urlFromBytes(s)}`;
}
const now = () => Math.floor(Date.now() / 1000);
const env = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: `${AUD},aud-preview` };

async function checkAnswer(db, out) {
  const [h, p, s] = out.body.token.split('.');
  const res = await keysGet({ env: { DB: db } });
  const { keys } = await res.json();
  assert.equal(keys.length, 1);
  assert.equal(keys[0].d, undefined, 'keys endpoint must not leak the private key');
  const jwk = keys.find(k => k.kid === dec(h).kid);
  assert.ok(jwk, 'answer is signed by the served key');
  const key = await crypto.subtle.importKey('jwk', jwk, ALG, false, ['verify']);
  assert.ok(await crypto.subtle.verify(ALG.name, key, Buffer.from(s, 'base64url'), new TextEncoder().encode(`${h}.${p}`)));
  return dec(p);
}

const db = d1();
db.raw.exec("INSERT INTO organizations (id, name, slug) VALUES ('zz_org_eval', 'zz eval', 'zz-eval')");
db.raw.exec("INSERT INTO org_members (id, org_id, email) VALUES ('m1', 'zz_org_eval', 'organizer@example.com')");
db.raw.exec("INSERT INTO admin_users (email, role) VALUES ('owner@example.com', 'owner')");

await t('org member passes, nonce echoed', async () => {
  const tok = await teamToken({ iss: `https://${TEAM}`, aud: AUD, exp: now() + 60, nonce: 'n-123', identity: { email: 'Organizer@Example.com' } });
  const out = await evaluate(db, env, { token: tok }, fetchCerts);
  assert.equal(out.status, 200);
  const claims = await checkAnswer(db, out);
  assert.equal(claims.success, true);
  assert.equal(claims.nonce, 'n-123');
  assert.ok(claims.exp > now());
});

await t('stranger gets success false', async () => {
  const tok = await teamToken({ iss: `https://${TEAM}`, exp: now() + 60, nonce: 'n-2', identity: { email: 'stranger@example.com' } });
  const out = await evaluate(db, env, { token: tok }, fetchCerts);
  assert.equal((await checkAnswer(db, out)).success, false);
});

await t('owner row passes', async () => {
  assert.equal(await isOrganizerEmail(db, 'owner@example.com'), true);
});

await t('removed member loses access', async () => {
  db.raw.exec("INSERT INTO org_members (id, org_id, email) VALUES ('m2', 'zz_org_eval', 'gone@example.com')");
  assert.equal(await isOrganizerEmail(db, 'gone@example.com'), true);
  db.raw.exec("DELETE FROM org_members WHERE id = 'm2'");
  assert.equal(await isOrganizerEmail(db, 'gone@example.com'), false);
});

await t('forged, expired, wrong issuer/audience and no-nonce tokens refused', async () => {
  const forger = await crypto.subtle.generateKey({ ...ALG, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign']);
  const base = { iss: `https://${TEAM}`, exp: now() + 60, nonce: 'n', identity: { email: 'organizer@example.com' } };
  const bad = [
    await teamToken(base, forger.privateKey),
    await teamToken({ ...base, exp: now() - 10 }),
    await teamToken({ ...base, iss: 'https://other.cloudflareaccess.com' }),
    await teamToken({ ...base, aud: 'some-other-app' }),
    await teamToken({ ...base, nonce: undefined }),
    'not.a.token', undefined,
  ];
  for (const token of bad) assert.equal((await evaluate(db, env, { token }, fetchCerts)).status, 403);
});

await t('review: token with no exp is refused', async () => {
  const tok = await teamToken({ iss: `https://${TEAM}`, nonce: 'n-noexp', identity: { email: 'organizer@example.com' } });
  assert.equal((await evaluate(db, env, { token: tok }, fetchCerts)).status, 403);
});

await t('review: owner named in ADMIN_EMAILS passes', async () => {
  assert.equal(await isOrganizerEmail(db, 'listed@example.com'), false);
  assert.equal(await isOrganizerEmail(db, 'Listed@Example.com', { ADMIN_EMAILS: 'a@example.com, listed@example.com' }), true);
  const tok = await teamToken({ iss: `https://${TEAM}`, exp: now() + 60, nonce: 'n-own', identity: { email: 'listed@example.com' } });
  const out = await evaluate(db, { ...env, ADMIN_EMAILS: 'listed@example.com' }, { token: tok }, fetchCerts);
  assert.equal((await checkAnswer(db, out)).success, true);
});

await t('review: unknown key ids refetch team keys at most once a minute', async () => {
  resetCachesForTest();
  let fetches = 0;
  const counting = async () => { fetches++; return { ok: true, json: async () => ({ keys: [teamPub] }) }; };
  const base = { iss: `https://${TEAM}`, exp: now() + 60, nonce: 'n', identity: { email: 'organizer@example.com' } };
  for (let i = 0; i < 5; i++) {
    const tok = await teamToken(base, team.privateKey, `junk${i}`);
    assert.equal((await evaluate(db, env, { token: tok }, counting)).status, 403);
  }
  assert.ok(fetches <= 2, `expected at most 2 cert fetches, got ${fetches}`);
  const good = await teamToken(base);
  assert.equal((await evaluate(db, env, { token: good }, counting)).status, 200);
});

await t('key pair is made once and kept', async () => {
  const a = (await getOwnKeys(db)).kid;
  resetCachesForTest();
  assert.equal((await getOwnKeys(db)).kid, a);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM access_eval_keys').get().n, 1);
});

console.log(`\n${passed} access-eval tests passed`);
