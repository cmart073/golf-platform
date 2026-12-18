// FL-37: edge cache for the public leaderboard and sponsors.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cachedGet, cacheKeyUrl, shouldStore, bypassRequested, CACHE_HEADER } from '../functions/_edge_cache.js';

const t = async (name, fn) => { await fn(); console.log('PASS', name); };

function fakeCache() {
  const store = new Map();
  return {
    store,
    async match(req) { const r = store.get(req.url); return r ? r.clone() : undefined; },
    async put(req, res) { store.set(req.url, res); },
  };
}

function ctx(url, env = {}) {
  const waits = [];
  return { request: new Request(url), env, waitUntil: (p) => waits.push(p), waits };
}

const BOARD = 'https://fairwayslive.com/api/public/org/acme/event/spring/leaderboard';
const json = (status, body = {}, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

await t('the key keeps the path and drops every query param', () => {
  assert.equal(cacheKeyUrl(BOARD + '?t=123&x=bot'), BOARD);
  assert.equal(cacheKeyUrl(BOARD), BOARD);
  assert.equal(cacheKeyUrl(BOARD + '?round=2&junk=1', ['round']), BOARD + '?round=2');
  assert.equal(cacheKeyUrl(BOARD + '?b=2&a=1&z=9', ['b', 'a']), cacheKeyUrl(BOARD + '?a=1&b=2', ['a', 'b']));
});

await t('only 200, 404 and 410 are stored, never with a cookie', () => {
  assert.equal(shouldStore(json(200)), true);
  assert.equal(shouldStore(json(404)), true);
  assert.equal(shouldStore(json(410)), true);
  assert.equal(shouldStore(json(500)), false);
  assert.equal(shouldStore(json(502)), false);
  assert.equal(shouldStore(json(429)), false);
  assert.equal(shouldStore(json(400)), false);
  assert.equal(shouldStore(json(200, {}, { 'Set-Cookie': 'a=b' })), false);
});

await t('a miss builds and stores; a second ask with junk query is a hit', async () => {
  const cache = fakeCache();
  let builds = 0;
  const build = async () => { builds++; return json(200, { n: builds }, { 'Cache-Control': 'public, max-age=5' }); };
  const c1 = ctx(BOARD + '?t=1');
  const r1 = await cachedGet(c1, build, { cache });
  assert.equal(r1.status, 200);
  assert.equal(r1.headers.get(CACHE_HEADER), 'miss');
  await Promise.all(c1.waits);
  assert.equal(cache.store.size, 1);
  assert.ok(cache.store.has(BOARD));
  assert.equal(cache.store.get(BOARD).headers.get(CACHE_HEADER), null, 'stored copy carries no hit/miss marker');
  assert.equal(cache.store.get(BOARD).headers.get('Cache-Control'), 'public, max-age=5');

  const r2 = await cachedGet(ctx(BOARD + '?t=2&x=bot'), build, { cache });
  assert.equal(r2.headers.get(CACHE_HEADER), 'hit');
  assert.deepEqual(await r2.json(), { n: 1 });
  assert.equal(builds, 1);
});

await t('the stored copy uses the route ttl (sponsors 30 s)', async () => {
  const cache = fakeCache();
  const c = ctx('https://fairwayslive.com/api/public/org/a/event/b/sponsors');
  await cachedGet(c, async () => json(200, []), { cache, ttl: 30 });
  await Promise.all(c.waits);
  assert.equal([...cache.store.values()][0].headers.get('Cache-Control'), 'public, max-age=30');
});

await t('404 and 410 are cached for 5 s, replacing no-store', async () => {
  for (const status of [404, 410]) {
    const cache = fakeCache();
    const c = ctx(BOARD);
    const r = await cachedGet(c, async () => json(status, { error: 'x' }, { 'Cache-Control': 'no-store' }), { cache, ttl: 30 });
    assert.equal(r.status, status);
    assert.equal(r.headers.get('Cache-Control'), 'public, max-age=5');
    await Promise.all(c.waits);
    assert.equal(cache.store.size, 1);
    assert.equal(cache.store.get(BOARD).headers.get('Cache-Control'), 'public, max-age=5');
  }
});

await t('500 and 429 are never stored', async () => {
  for (const status of [500, 503, 429]) {
    const cache = fakeCache();
    const c = ctx(BOARD);
    const r = await cachedGet(c, async () => json(status), { cache });
    assert.equal(r.status, status);
    assert.equal(r.headers.get(CACHE_HEADER), 'miss');
    await Promise.all(c.waits);
    assert.equal(cache.store.size, 0);
  }
});

await t('onMiss runs on a miss only (the Free sweep rides on misses)', async () => {
  const cache = fakeCache();
  let misses = 0;
  const opts = { cache, onMiss: () => { misses++; } };
  const c = ctx(BOARD);
  await cachedGet(c, async () => json(200), opts);
  await Promise.all(c.waits);
  await cachedGet(ctx(BOARD), async () => json(200), opts);
  assert.equal(misses, 1);
});

await t('no Cache API: passthrough with header off', async () => {
  const r = await cachedGet(ctx(BOARD), async () => json(200, { ok: 1 }), { cache: null });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get(CACHE_HEADER), 'off');
});

await t('?nocache=1 only bypasses with E2E_BYPASS=1 (local)', async () => {
  assert.equal(bypassRequested(ctx(BOARD + '?nocache=1')), false);
  assert.equal(bypassRequested(ctx(BOARD + '?nocache=1', { E2E_BYPASS: '0' })), false);
  assert.equal(bypassRequested(ctx(BOARD + '?nocache=1', { E2E_BYPASS: '1' })), true);
  assert.equal(bypassRequested(ctx(BOARD, { E2E_BYPASS: '1' })), false);

  const cache = fakeCache();
  const c0 = ctx(BOARD);
  await cachedGet(c0, async () => json(200, { v: 'old' }), { cache });
  await Promise.all(c0.waits);
  const prod = await cachedGet(ctx(BOARD + '?nocache=1'), async () => json(200, { v: 'new' }), { cache });
  assert.equal(prod.headers.get(CACHE_HEADER), 'hit', 'production ignores nocache');
  const local = await cachedGet(ctx(BOARD + '?nocache=1', { E2E_BYPASS: '1' }), async () => json(200, { v: 'new' }), { cache });
  assert.equal(local.headers.get(CACHE_HEADER), 'bypass');
  assert.deepEqual(await local.json(), { v: 'new' });
});

await t('a cache error never breaks the board', async () => {
  const broken = { async match() { throw new Error('boom'); }, async put() { throw new Error('boom'); } };
  const c = ctx(BOARD);
  const r = await cachedGet(c, async () => json(200, { ok: 1 }), { cache: broken });
  assert.equal(r.status, 200);
  await Promise.all(c.waits);
});

await t('wrangler.toml never turns on the e2e bypass; both routes use cachedGet', () => {
  const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  assert.ok(!/E2E_BYPASS/.test(toml), 'E2E_BYPASS must stay out of wrangler.toml');
  for (const f of ['leaderboard.js', 'sponsors.js']) {
    const src = readFileSync(new URL(`../functions/api/public/org/[orgSlug]/event/[eventSlug]/${f}`, import.meta.url), 'utf8');
    assert.ok(src.includes('cachedGet('), `${f} must use cachedGet`);
    assert.ok(!src.includes('caches.default'), `${f} must not use caches.default directly`);
  }
});
