// FL-37: edge cache for the public boards every phone and TV polls.
//
// cachedGet(context, build, { ttl, keyParams, negTtl }) answers from
// Cloudflare's Cache API (caches.default) for `ttl` seconds, keyed by the
// path only (plus any allowed query params). Any other query string (?t=,
// a bot's ?x=) is stripped from the key, so it can't force a fresh D1 read.
//
// - Hit: the cached copy with `X-Board-Cache: hit`.
// - Miss: build(), `X-Board-Cache: miss`, and a copy is stored after the
//   reply (waitUntil) when it is a 200, or a 404/410 (stored for negTtl,
//   so a dead link polled by 60 phones doesn't read D1 60 times).
// - Never stores 5xx, 429, anything else, or a reply that sets a cookie.
// - No Cache API (unit tests): just build().
// - Local e2e only: with env.E2E_BYPASS === '1' (from .dev.vars, never in
//   wrangler.toml), `?nocache=1` skips the cache so checks read fresh data.
//
// Pages Functions only use the Cache API on the custom domain
// (fairwayslive.com), not on *.pages.dev; there every reply is a miss.

export const CACHE_HEADER = 'X-Board-Cache';
const STORE_STATUSES = new Set([200, 404, 410]);

// The cache key: origin + path, plus only the allowed query params (sorted,
// so ?a=1&b=2 and ?b=2&a=1 share one entry).
export function cacheKeyUrl(requestUrl, keyParams = []) {
  const u = new URL(requestUrl);
  const out = new URL(u.origin + u.pathname);
  for (const name of [...keyParams].sort()) {
    const v = u.searchParams.get(name);
    if (v != null) out.searchParams.set(name, v);
  }
  return out.toString();
}

export function bypassRequested(context) {
  const env = context?.env || {};
  if (String(env.E2E_BYPASS || '') !== '1') return false;
  try { return new URL(context.request.url).searchParams.get('nocache') === '1'; }
  catch { return false; }
}

export function shouldStore(res) {
  if (!res || !STORE_STATUSES.has(res.status)) return false;
  if (res.headers.has('Set-Cookie')) return false;
  return true;
}

function withHeader(res, name, value, extra = {}) {
  const out = new Response(res.body, res);
  out.headers.set(name, value);
  for (const [k, v] of Object.entries(extra)) out.headers.set(k, v);
  return out;
}

function defaultCache() {
  try { return typeof caches !== 'undefined' && caches?.default ? caches.default : null; }
  catch { return null; }
}

export async function cachedGet(context, build, { ttl = 5, keyParams = [], negTtl = 5, cache = defaultCache(), onMiss = null } = {}) {
  if (!cache || bypassRequested(context)) {
    const res = await build();
    if (onMiss) onMiss();
    return withHeader(res, CACHE_HEADER, cache ? 'bypass' : 'off');
  }
  const key = new Request(cacheKeyUrl(context.request.url, keyParams), { method: 'GET' });
  let hit = null;
  try { hit = await cache.match(key); } catch { hit = null; }
  if (hit) return withHeader(hit, CACHE_HEADER, 'hit');

  const built = await build();
  if (onMiss) onMiss();
  const negative = built.status === 404 || built.status === 410;
  const res = withHeader(built, CACHE_HEADER, 'miss',
    negative ? { 'Cache-Control': `public, max-age=${negTtl}` } : {});
  if (shouldStore(res)) {
    const copy = res.clone();
    copy.headers.delete(CACHE_HEADER);
    // The stored copy's max-age decides how long Cloudflare keeps it.
    if (!negative) copy.headers.set('Cache-Control', `public, max-age=${ttl}`);
    const put = Promise.resolve().then(() => cache.put(key, copy)).catch(() => {});
    if (context?.waitUntil) context.waitUntil(put);
  }
  return res;
}
