// FL-91: what runs on every request, before any sign-in or limit, takes no
// longer than the address or cookie is long. Cloudflare passes on addresses
// of about 16,000 characters; these are four times that, so a step that
// starts over at every character takes seconds and stands out from a slow
// computer. Run: node tests/address-speed.test.mjs
import assert from 'node:assert/strict';
import { looseArea, areaKind, areaOf, isApiPath, areaHostOk } from '../functions/_areas.js';
import { routeScope } from '../functions/_org_access.js';
import { readToken } from '../functions/_access_jwt.js';
import { cacheKeyUrl } from '../functions/_edge_cache.js';
import { onRequest as front } from '../functions/_middleware.js';
import { areaGate } from '../functions/_area_gate.js';

const LONG = 64000;
const LIMIT_MS = 250;
let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('PASS', name); } catch (e) { failed += 1; console.log('FAIL', name, '\n  ', e.message); }
}
const fill = (s, n = LONG) => s.repeat(Math.ceil(n / s.length)).slice(0, n - (n % s.length));

// One long run of each, and a last letter that makes a pattern go back.
const RUNS = ['.', ' ', '%2e', '%20', '%00', '%252e', '%25', '%', '/', '%2f', '\\', ';', ';.', './', '/.', '..;/', '/a', 'a', 'A', 'a.', '.a', '-', '%61', 'api/', 'é'];
const STARTS = ['/', '/api/public/', '/o/', '/manage/', '/manage/api/', '/owner/api/', '/manage', '/api/score/'];
const addresses = STARTS.flatMap((s) => RUNS.flatMap((r) => [s + fill(r) + 'x', s + fill(r) + 'x/', s + fill(r), s + fill(r) + '!']));

const timed = async (what, list, run) => {
  const slow = [];
  for (const v of list) {
    const t = performance.now();
    await run(v);
    const ms = performance.now() - t;
    if (ms > LIMIT_MS) { slow.push(`${JSON.stringify(v.slice(0, 24))}… ${Math.round(ms)} ms`); if (slow.length > 3) break; }
  }
  assert.deepEqual(slow, [], `${what} is slow on`);
};

await test('reading an address', () => timed('_areas.js', addresses, (p) => {
  looseArea(p); areaOf(p); isApiPath(p); areaKind('manage', p); areaKind('owner', p);
}));
await test('the rule for a customer call', () => timed('routeScope', addresses, (p) => routeScope(p, 'POST')));
await test('the cache key of a board', () => timed('cacheKeyUrl', addresses, (p) => cacheKeyUrl(`https://fairwayslive.com${encodeURI(p.replace(/^\/+/, '/')).slice(0, LONG)}`, ['season'])));
await test('a cookie or token header', () => timed('readToken', [
  ...RUNS.map((r) => fill(r).replace(/[^\x20-\x7e]/g, 'e')), fill('; '), fill('; CF_'), fill(';\t'), fill('CF_Authorization'), `CF_Authorization=${fill('%2')}`, `CF_Authorization=${fill('a.')}`, `;${fill(' ')}x`,
], (c) => { readToken(new Request('https://x/', { headers: { Cookie: `${c}x` } })); }));

// The whole way in, as a request goes: the front, then the lock of an area.
const env = { ACCESS_TEAM_DOMAIN: 't.cloudflareaccess.com', ACCESS_AUD_MANAGE: 'm', ACCESS_AUD_OWNER: 'o', ASSETS: { fetch: async () => new Response('<div id="root"></div>') } };
const urls = [...new Set(STARTS.flatMap((s) => ['.', '%2e', '%20', '%2f', '/', '%25', 'a', ';', '/.a'].map((r) => new URL(`https://fairwayslive.com${s}${fill(r)}x`).toString())))];
for (const host of ['fairwayslive.com', 'owner.fairwayslive.com']) {
  await test(`the front of the site, on ${host}`, () => timed('_middleware.js', urls, (u) => front({ request: new Request(u.replace('fairwayslive.com', host)), env, data: {}, waitUntil() {}, next: async () => new Response('ok') })));
}
for (const area of ['manage', 'owner']) {
  await test(`the lock of the ${area} area`, () => timed('_area_gate.js', urls, (u) => areaGate(area)({ request: new Request(u), env, data: {}, next: async () => new Response('ok') })));
}

// Quick, and still strict: a long tail doesn't hide an area's name.
await test('a long tail does not get another spelling through', () => {
  for (const [p, want] of [[`/manage${fill('.')}/api/orgs`, 'manage'], [`/manage${fill('%2e')}/api`, 'manage'], [`${fill('/')}OWNER/api`, 'owner'], [`/${fill('./')}manage/api`, 'manage'], [`/manage;${fill('x')}/api`, 'manage'], [`/${fill('%20')}/owner`, 'owner'],
    [`/manage${fill('.')}x/api`, null], [`/o/${fill('.')}manage`, null]]) {
    assert.equal(looseArea(p), want, `${p.slice(0, 20)}…`);
    assert.equal(areaKind('manage', p), null, `${p.slice(0, 20)}…`);
  }
  assert.ok(areaHostOk('manage', 'fairwayslive.com'));
});

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nAll address speed tests passed');
