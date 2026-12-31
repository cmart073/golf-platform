// The lock on both signed-in areas (functions/_area_gate.js), with real
// signed tokens. Run with: node tests/admin-auth.test.mjs
import { areaGate } from '../functions/_area_gate.js';
const team = 'example.cloudflareaccess.com', aud = 'owner-aud', customers = 'customers-aud';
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
// Fake D1: owners holds emails saved as owner in admin_users, members the
// emails that organize org_a.
function fakeDb(owners = ['chris@example.com'], members = ['pat@club.com']) {
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => {
      if (/COUNT\(\*\)/.test(sql)) return { n: owners.length };
      if (/FROM admin_users WHERE email/.test(sql)) return owners.includes(args[0]) ? { role: 'owner' } : null;
      return null;
    },
    all: async () => ({ results: /FROM org_members/.test(sql) && members.includes(args[0]) ? [{ org_id: 'org_a' }] : [] }),
    run: async () => { if (/INSERT OR IGNORE INTO admin_users/.test(sql) && !owners.length) owners.push(args[0]); return {}; },
  });
  return { prepare: (sql) => stmt(sql) };
}
const good = { iss: `https://${team}`, aud: [aud], exp: now+300, email: 'chris@example.com' };
const pat = { ...good, aud: [customers], email: 'pat@club.com' };
const OWNER = 'https://owner.fairwayslive.com/owner/api/orgs', MANAGE = 'https://fairwayslive.com/manage/api/orgs';
const on = (more = {}) => ({ ACCESS_TEAM_DOMAIN: team, ACCESS_AUD_OWNER: aud, ACCESS_AUD_MANAGE: customers, DB: fakeDb(), ASSETS: { fetch: async () => new Response('<html><div id="root"></div></html>') }, ...more });
const jwt = (t) => ({ 'Cf-Access-Jwt-Assertion': t });
async function run(name, { headers = {}, env = on(), method = 'GET', url = OWNER, owner, next }, expect) {
  const area = new URL(url).pathname.split('/')[1];
  const ctx = { request: new Request(url, { method, headers }), env, data: {}, next: async () => { if (next === 'never') throw new Error('reached the code behind the lock'); return new Response('{"ok":1}', { status: 200 }); } };
  const res = await areaGate(area)(ctx);
  const ok = res.status === expect && (owner === undefined || ctx.data.access?.owner === owner);
  if (!ok) process.exitCode = 1;
  console.log(ok ? 'PASS' : 'FAIL', name, res.status, res.headers.get('cache-control'));
}
const T = await token(good), P = await token(pat);
await run('no token', {}, 401);
await run('valid header token', { headers: jwt(T), owner: true }, 200);
await run('valid cookie token', { headers: { Cookie: 'x=1; CF_Authorization=' + T } }, 200);
await run('expired', { headers: jwt(await token({ ...good, exp: now - 5 })) }, 401);
await run('wrong audience', { headers: jwt(await token({ ...good, aud: ['other'] })) }, 401);
await run('wrong issuer', { headers: jwt(await token({ ...good, iss: 'https://evil.cloudflareaccess.com' })) }, 401);
const parts = T.split('.'); parts[1] = b64u(JSON.stringify({ ...good, email: 'x@evil.com' }));
await run('tampered payload', { headers: jwt(parts.join('.')) }, 401);
await run('unknown kid', { headers: jwt(await token(good, 'nope')) }, 401);
await run('settings missing fails closed', { env: {}, headers: jwt(T) }, 500);
await run('cross-origin POST', { method: 'POST', headers: { Origin: 'https://evil.com', ...jwt(T) } }, 403);
await run('same-origin POST', { method: 'POST', headers: { Origin: 'https://owner.fairwayslive.com', ...jwt(T) } }, 200);
await run('owner list blocks', { env: on({ ADMIN_EMAILS: 'other@x.com', DB: fakeDb([]) }), headers: jwt(T) }, 403);
await run('owner list allows', { env: on({ OWNER_EMAILS: 'Chris@Example.com', DB: fakeDb([]) }), headers: jwt(T) }, 200);
await run('second audience in list accepted', { env: on({ ACCESS_AUD_OWNER: 'next-aud, ' + aud }), headers: jwt(T) }, 200);
await run('audience not in list refused', { env: on({ ACCESS_AUD_OWNER: 'prod-aud,next-aud' }), headers: jwt(T) }, 401);
await run('blank audience list fails closed', { env: on({ ACCESS_AUD_OWNER: ' , ' }), headers: jwt(T) }, 500);

// FL-91: from one area into the other.
await run('customer signed in at /manage', { url: MANAGE, headers: jwt(P), owner: false }, 200);
await run("customer's sign-in in the owner area", { headers: jwt(P) }, 401);
await run("customer's sign-in in the owner area, as a cookie", { headers: { Cookie: 'CF_Authorization=' + P } }, 401);
await run("customer's page request in the owner area looks like any missing page", { url: 'https://owner.fairwayslive.com/owner', headers: jwt(P) }, 404);
await run('customer let through by the owner application by mistake', { headers: jwt(await token({ ...pat, aud: [aud] })) }, 403);
await run("owner's sign-in at /manage", { url: MANAGE, headers: jwt(T) }, 401);
await run('owner signed in at /manage gets no owner rights', { url: MANAGE, headers: jwt(await token({ ...good, aud: [customers] })), env: on({ OWNER_EMAILS: 'chris@example.com' }) }, 403);
await run('owner who also organizes a group sees it at /manage, as an organizer', { url: MANAGE, headers: jwt(await token({ ...good, aud: [customers] })), env: on({ DB: fakeDb(['chris@example.com'], ['chris@example.com']) }), owner: false }, 200);
await run('a tag shared by both areas shuts the owner area', { env: on({ ACCESS_AUD_OWNER: `${aud},${customers}` }), headers: jwt(T) }, 500);
await run('a tag shared by both areas shuts the customer area', { url: MANAGE, env: on({ ACCESS_AUD_MANAGE: `${aud},${customers}` }), headers: jwt(P) }, 500);
await run('owner tag missing: the customer area still works', { url: MANAGE, env: on({ ACCESS_AUD_OWNER: '' }), headers: jwt(P) }, 200);
await run('the old ACCESS_AUD setting opens nothing', { env: on({ ACCESS_AUD_OWNER: '', ACCESS_AUD: aud }), headers: jwt(T) }, 500);

// Each area on its own address only, with a sign-in that is otherwise good.
for (const host of ['fairwayslive.com', 'www.fairwayslive.com', 'golf-platform.pages.dev', 'abc123.golf-platform.pages.dev', 'live.cmart073.com', 'owner.fairwayslive.com.evil.com']) {
  await run(`owner API on ${host}`, { url: `https://${host}/owner/api/orgs`, headers: jwt(T) }, 404);
  await run(`owner page on ${host}`, { url: `https://${host}/owner`, headers: jwt(T) }, 404);
}
for (const host of ['owner.fairwayslive.com', 'golf-platform.pages.dev', 'live.cmart073.com']) {
  await run(`customer API on ${host}`, { url: `https://${host}/manage/api/orgs`, headers: jwt(P) }, 404);
  await run(`customer page on ${host}`, { url: `https://${host}/manage`, headers: jwt(P) }, 404);
}

// One address, one spelling. Cloudflare finds a Function whatever the
// capitals, so any other spelling of an area's address must be "not found",
// whoever asks. next() stands for the code behind the lock.
const SPELLINGS = ['/AREA/API/orgs', '/AREA/Api/orgs', '/AREA/aPi/events/evt_a', '/AREA/API', '/AREA//api/orgs', '//AREA/api/orgs', '/AREA/api//orgs', '/AREA/%61pi/orgs', '/AREA/%2561pi/orgs', '/AREA/api%2forgs', '/AREA/api/%6frgs', '/AREA/api./orgs', '/AREA/api;x/orgs', '/AREA/api/orgs.', '/AREA/api/orgs/org_a%2f', '/Area/api/orgs', '/UPPER/api/orgs', '/UPPER/API/orgs', '/Area', '/AREA//org/x', '/AREA/%'];
for (const [area, host, tok] of [['manage', 'fairwayslive.com', P], ['owner', 'owner.fairwayslive.com', T]]) {
  for (const shape of SPELLINGS) {
    const path = shape.replace('AREA', area).replace('Area', area[0].toUpperCase() + area.slice(1)).replace('UPPER', area.toUpperCase());
    for (const headers of [jwt(tok), {}]) {
      let reached = false;
      const ctx = { request: new Request(`https://${host}${path}`, { headers }), env: on(), data: {}, next: async () => { reached = true; return new Response('data'); } };
      const res = await areaGate(area)(ctx);
      const ok = res.status === 404 && !reached;
      if (!ok) process.exitCode = 1;
      console.log(ok ? 'PASS' : 'FAIL', `${area}: ${path} ${Object.keys(headers).length ? 'signed in' : 'no sign-in'}`, res.status, reached ? 'REACHED THE CODE' : '');
    }
  }
}
await run('a customer page needs no organization, and never runs the code behind the lock', { url: 'https://fairwayslive.com/manage/org/x', headers: jwt(await token({ ...pat, email: 'nobody@x.com' })) , next: 'never' }, 200);
await run('writing to a page address', { url: 'https://fairwayslive.com/manage/org/x', method: 'POST', headers: jwt(P), next: 'never' }, 404);
await run('a broken sign-in cookie is a refusal, not an error', { url: MANAGE, headers: { Cookie: 'CF_Authorization=%E0%A4%A' } }, 401);

// The second check, in front of every API file: no answer from the gate on who
// is asking, or an answer for the other area, and nothing runs.
for (const [area, access, want] of [['manage', undefined, 404], ['manage', { owner: true, orgIds: [] }, 404], ['manage', { owner: false, orgIds: ['org_a'] }, 200],
  ['owner', undefined, 404], ['owner', { owner: false, orgIds: ['org_a'] }, 404], ['owner', { owner: true, orgIds: [] }, 200]]) {
  const { onRequest } = await import(`../functions/${area}/api/_middleware.js`);
  const res = await onRequest({ data: access ? { access } : {}, next: async () => new Response('data') });
  if (res.status !== want) process.exitCode = 1;
  console.log(res.status === want ? 'PASS' : 'FAIL', `${area} API after the lock said ${JSON.stringify(access)}`, res.status);
}

// Local development.
await run('sign-in off works on localhost only', { env: on({ ADMIN_AUTH_DISABLED: '1' }) }, 401);
await run('sign-in off on localhost: owner area', { env: on({ ADMIN_AUTH_DISABLED: '1' }), url: 'http://localhost:8788/owner/api/orgs', owner: true }, 200);
await run('sign-in off on localhost: an organizer in the owner area', { env: on({ ADMIN_AUTH_DISABLED: '1' }), url: 'http://localhost:8788/owner/api/orgs', headers: { 'x-dev-email': 'pat@club.com' } }, 403);
await run('sign-in off on localhost: customer area needs a name', { env: on({ ADMIN_AUTH_DISABLED: '1' }), url: 'http://localhost:8788/manage/api/orgs' }, 401);
await run('sign-in off on localhost: customer area as an organizer', { env: on({ ADMIN_AUTH_DISABLED: '1' }), url: 'http://localhost:8788/manage/api/orgs', headers: { 'x-dev-email': 'pat@club.com' }, owner: false }, 200);
await run('x-dev-email means nothing on the live site', { url: MANAGE, headers: { 'x-dev-email': 'pat@club.com' } }, 401);

// FL-85: the first-in owner claim works on this computer only.
const fresh = (more) => on({ DB: fakeDb([], []), ...more });
await run('first email in becomes owner on localhost', { env: fresh(), url: 'http://localhost:8788/owner/api/orgs', headers: jwt(T), owner: true }, 200);
await run('first email in is refused on the live site', { env: fresh(), headers: jwt(T) }, 403);
await run('organizer with no orgs refused', { url: MANAGE, headers: jwt(await token({ ...pat, email: 'nobody@x.com' })) }, 403);
