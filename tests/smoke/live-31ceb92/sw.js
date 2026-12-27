// Fairways Live service worker: lets a scorecard or leaderboard reopen with
// no signal. It only handles players' pages and their data. Admin pages,
// admin API calls and Cloudflare Access are never touched, so sign-in keeps
// working exactly as before.
const VERSION = 'v3';
const SHELL = `fl-shell-${VERSION}`;
const ASSETS = `fl-assets-${VERSION}`;
const DATA = `fl-data-${VERSION}`;
const KEEP = [SHELL, ASSETS, DATA];
const NAV_TIMEOUT_MS = 4000;

// Pages a golfer or spectator opens from a QR code or a shared link.
const PLAYER_PAGE = /^\/(score|match|o)\//;
// Read-only data those pages need to draw: the scorecard context and the
// public leaderboard.
const PLAYER_DATA = /^\/api\/(score\/[^/]+\/context|score\/match\/[^/]+\/context|public\/org\/[^/]+\/event\/[^/]+\/leaderboard)$/;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL)
      .then((c) => c.addAll(['/index.html', '/brand/fairways-live-logo-dark.svg', '/favicon.svg']))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('fl-') && !KEEP.includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function usable(res) {
  return res && res.ok && !res.redirected && res.type === 'basic';
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

async function trim(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

// Player page: try the network briefly, fall back to the saved app shell.
async function playerPage(request) {
  const cache = await caches.open(SHELL);
  try {
    const res = await withTimeout(fetch(request), NAV_TIMEOUT_MS);
    if (usable(res)) cache.put('/index.html', res.clone());
    return res;
  } catch {
    const cached = await cache.match('/index.html');
    if (cached) return cached;
    throw new Error('offline and no saved copy');
  }
}

// The site answers any unknown path with index.html (status 200), so a
// built file asked for while a deploy is going out can come back as a web
// page. Never keep that: a page saved under a .css or .js name breaks the
// whole site until the cache is cleared.
function isHtml(res) {
  return /text\/html/i.test(res.headers.get('content-type') || '');
}

// Built files have a hash in their name and never change, so a real saved copy is safe.
async function asset(request) {
  const cache = await caches.open(ASSETS);
  const cached = await cache.match(request);
  if (cached && !isHtml(cached)) return cached;
  if (cached) await cache.delete(request);
  const res = await fetch(request);
  if (usable(res) && !isHtml(res)) {
    cache.put(request, res.clone());
    trim(ASSETS, 80);
  }
  return res;
}

// Player data: always try the network, use the last saved copy only when offline.
async function playerData(request) {
  const cache = await caches.open(DATA);
  try {
    const res = await fetch(request);
    if (usable(res)) {
      cache.put(request, res.clone());
      trim(DATA, 40);
    }
    return res;
  } catch (e) {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw e;
  }
}

// Logos and fonts: show the saved copy, refresh it in the background.
async function staleWhileRevalidate(request) {
  const cache = await caches.open(ASSETS);
  let cached = await cache.match(request);
  if (cached && isHtml(cached)) { await cache.delete(request); cached = undefined; }
  const fresh = fetch(request).then((res) => {
    if (res && (res.ok || res.type === 'opaque') && !isHtml(res)) cache.put(request, res.clone());
    return res;
  }).catch(() => cached);
  return cached || fresh;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  if (url.origin === self.location.origin) {
    const p = url.pathname;
    if (p.startsWith('/admin') || p.startsWith('/api/admin') || p.startsWith('/cdn-cgi')) return;
    // The leaderboard embed (FL-20) runs inside other websites: network only.
    if (p.startsWith('/embed/')) return;
    if (request.mode === 'navigate') {
      if (PLAYER_PAGE.test(p)) event.respondWith(playerPage(request));
      return;
    }
    if (p.startsWith('/assets/')) return event.respondWith(asset(request));
    if (PLAYER_DATA.test(p)) return event.respondWith(playerData(request));
    if (/\.(png|svg|ico|webp|jpg)$/.test(p)) return event.respondWith(staleWhileRevalidate(request));
    return;
  }

  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(staleWhileRevalidate(request));
  }
});
