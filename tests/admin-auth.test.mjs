import { onRequest } from '../functions/api/admin/_middleware.js';
const team = 'example.cloudflareaccess.com', aud = 'test-aud';
const { publicKey, privateKey } = await crypto.subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1,0,1]), hash: 'SHA-256' }, true, ['sign','verify']);
const jwk = { ...(await crypto.subtle.exportKey('jwk', publicKey)), kid: 'k1' };
globalThis.fetch = async (u) => ({ ok: true, json: async () => ({ keys: [jwk] }) });
const b64u = (b) => Buffer.from(b).toString('base64url');
async function token(claims, kid='k1') {
  const h = b64u(JSON.stringify({ alg: 'RS256', kid })), p = b64u(JSON.stringify(claims));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${b64u(new Uint8Array(sig))}`;
}
const now = Math.floor(Date.now()/1000);
// Fake D1: owners holds emails saved as owner in admin_users.
function fakeDb(owners = ['chris@example.com']) {
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => {
      if (/COUNT\(\*\)/.test(sql)) return { n: owners.length };
      if (/FROM admin_users WHERE email/.test(sql)) return owners.includes(args[0]) ? { role: 'owner' } : null;
      return null;
    },
    all: async () => ({ results: [] }),
    run: async () => { if (/INSERT OR IGNORE INTO admin_users/.test(sql) && !owners.length) owners.push(args[0]); return {}; },
  });
  return { prepare: (sql) => stmt(sql) };
}
const good = { iss: `https://${team}`, aud: [aud], exp: now+300, email: 'chris@example.com' };
async function run(name, { headers = {}, env = { ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud, DB: fakeDb() }, method='GET', url='https://fairwayslive.com/api/admin/orgs' }, expect) {
  const ctx = { request: new Request(url, { method, headers }), env, data: {}, next: async () => new Response('{"ok":1}', { status: 200 }) };
  const res = await onRequest(ctx);
  if (res.status !== expect) process.exitCode = 1;
  console.log((res.status === expect ? 'PASS' : 'FAIL'), name, res.status, res.headers.get('cache-control'));
}
await run('no token', {}, 401);
await run('valid header token', { headers: { 'Cf-Access-Jwt-Assertion': await token(good) } }, 200);
await run('valid cookie token', { headers: { Cookie: 'x=1; CF_Authorization=' + await token(good) } }, 200);
await run('expired', { headers: { 'Cf-Access-Jwt-Assertion': await token({ ...good, exp: now-5 }) } }, 401);
await run('wrong audience', { headers: { 'Cf-Access-Jwt-Assertion': await token({ ...good, aud: ['other'] }) } }, 401);
await run('wrong issuer', { headers: { 'Cf-Access-Jwt-Assertion': await token({ ...good, iss: 'https://evil.cloudflareaccess.com' }) } }, 401);
const t = await token(good); const parts = t.split('.'); parts[1] = b64u(JSON.stringify({ ...good, email: 'x@evil.com' }));
await run('tampered payload', { headers: { 'Cf-Access-Jwt-Assertion': parts.join('.') } }, 401);
await run('unknown kid', { headers: { 'Cf-Access-Jwt-Assertion': await token(good, 'nope') } }, 401);
await run('env missing fails closed', { env: {}, headers: { 'Cf-Access-Jwt-Assertion': await token(good) } }, 500);
await run('cross-origin POST', { method: 'POST', headers: { Origin: 'https://evil.com', 'Cf-Access-Jwt-Assertion': await token(good) } }, 403);
await run('same-origin POST', { method: 'POST', headers: { Origin: 'https://fairwayslive.com', 'Cf-Access-Jwt-Assertion': await token(good) } }, 200);
await run('allow-list blocks', { env: { ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud, ADMIN_EMAILS: 'other@x.com', DB: fakeDb([]) }, headers: { 'Cf-Access-Jwt-Assertion': await token(good) } }, 403);
await run('allow-list allows', { env: { ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud, OWNER_EMAILS: 'Chris@Example.com', DB: fakeDb([]) }, headers: { 'Cf-Access-Jwt-Assertion': await token(good) } }, 200);
await run('dev bypass only on localhost', { env: { ADMIN_AUTH_DISABLED: '1' } }, 500);
await run('dev bypass on localhost', { env: { ADMIN_AUTH_DISABLED: '1' }, url: 'http://localhost:8788/api/admin/orgs' }, 200);
await run('second audience in list accepted', { env: { ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: 'prod-aud, ' + aud, DB: fakeDb() }, headers: { 'Cf-Access-Jwt-Assertion': await token(good) } }, 200);
await run('audience not in list refused', { env: { ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: 'prod-aud,preview-aud' }, headers: { 'Cf-Access-Jwt-Assertion': await token(good) } }, 401);
await run('blank audience list fails closed', { env: { ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: ' , ' }, headers: { 'Cf-Access-Jwt-Assertion': await token(good) } }, 500);
// FL-85: the first-in owner claim works on this computer only.
await run('first email in becomes owner on localhost', { env: { ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud, DB: fakeDb([]) }, url: 'http://localhost:8788/api/admin/orgs', headers: { 'Cf-Access-Jwt-Assertion': await token(good) } }, 200);
await run('first email in is refused on the live site', { env: { ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud, DB: fakeDb([]) }, headers: { 'Cf-Access-Jwt-Assertion': await token(good) } }, 403);
await run('first email in is refused on a preview', { env: { ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud, DB: fakeDb([]) }, url: 'https://abc123.golf-platform.pages.dev/api/admin/orgs', headers: { 'Cf-Access-Jwt-Assertion': await token(good) } }, 403);
await run('organizer with no orgs refused', { env: { ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud, DB: fakeDb(['owner@x.com']) }, headers: { 'Cf-Access-Jwt-Assertion': await token(good) } }, 403);
