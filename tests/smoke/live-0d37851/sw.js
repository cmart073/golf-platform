// Fairways Live service worker: lets a scorecard or leaderboard reopen with
// no signal. It only handles players' pages and their data. Pages behind a
// sign-in, their API and Cloudflare Access are never touched, so signing in
// works as if this file weren't here.
//
// The saved page and its files are kept as a set (FL-84): the page is only
// replaced once every file the new one needs is saved too. So a phone that
// opened a link once can open it again with no signal, and a new version
// going live mid-round never leaves it with half a site.
const SHELL = 'fl-shell-v4';
// Same names as before on purpose: a new version of this file must not
// throw away what a phone on the course already has.
const ASSETS = 'fl-assets-v3';
const DATA = 'fl-data-v3';
const KEEP = [SHELL, ASSETS, DATA];
const PAGE = '/index.html';
const NAV_TIMEOUT_MS = 4000;
const FILES_TIMEOUT_MS = 6000;

// Pages a golfer or spectator opens from a QR code or a shared link.
const PLAYER_PAGE = /^\/(score|match|group|o)\//;
// Read-only data those pages need to draw: the scorecard context, the group's
// own page (FL-101) and the public leaderboard.
const PLAYER_DATA = /^\/api\/(score\/[^/]+\/context|score\/match\/[^/]+\/(context|group)|public\/org\/[^/]+\/event\/[^/]+\/leaderboard)$/;

self.addEventListener('install', (event) => {
  event.waitUntil(
    fetch(PAGE, { cache: 'no-cache' })
      .then((res) => { if (!res.ok) throw new Error(`page answered ${res.status}`); return savePage(res); })
      .then(() => caches.open(SHELL))
      .then((c) => c.addAll(['/brand/fairways-live-logo-dark.svg', '/favicon.svg']))
      .then(() => { saveFonts().catch(() => {}); return self.skipWaiting(); })
  );
});

// Save a page once all its built files are saved. The copy is made fresh,
// because the site answers /index.html with a redirect and browsers refuse
// a redirected copy when a page is opened.
async function savePage(res) {
  const html = await res.text();
  const files = [...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]))];
  if (!files.length) throw new Error('not the app page');
  await Promise.all(files.map(async (f) => {
    const got = await asset(new Request(f));
    if (!got.ok || isHtml(got)) throw new Error(`missing ${f}`);
  }));
  // Everything arrived. From here on the only trouble is keeping it.
  try {
    const kept = await caches.open(ASSETS);
    for (const f of files) if (!(await kept.match(f))) throw new Error(`could not keep ${f}`);
    await keepPage(res, html);
  } catch (e) { e.arrived = true; throw e; }
}

// FL-92: our letters, for opening a card with no signal after one visit. An
// extra: nothing waits for them and nothing fails without them, so they are
// not part of the set above. The page asks for them itself after that.
async function saveFonts() {
  const page = await (await caches.open(SHELL)).match(PAGE);
  for (const [, file] of (await page.text()).matchAll(/href="(\/assets\/[^"]+\.css)"/g)) {
    const css = await (await asset(new Request(file))).text();
    const fonts = new Set(css.match(/\/assets\/dm-(sans|serif-display)-[\w-]{8}\.woff2/g));
    await Promise.all([...fonts].map((f) => asset(new Request(f)).catch(() => {})));
  }
}

async function keepPage(res, html) {
  const headers = new Headers(res.headers);
  headers.delete('content-encoding');
  headers.delete('content-length');
  const page = new Response(html, { status: 200, headers });
  await (await caches.open(SHELL)).put(PAGE, page);
}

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

// Player page: the site's own page when it and all its files arrive in time,
// else the last complete copy on this phone. A slow update keeps loading in
// the background for next time.
async function playerPage(event) {
  const cache = await caches.open(SHELL);
  const saved = await cache.match(PAGE);
  try {
    const res = await withTimeout(fetch(event.request), NAV_TIMEOUT_MS);
    if (!usable(res)) return res;
    const saving = savePage(res.clone());
    event.waitUntil(saving.catch(() => {}));
    // A phone with no room left can't keep the new page, but it can show it:
    // only a page whose files didn't arrive gives way to the saved one.
    if (saved) await withTimeout(saving, FILES_TIMEOUT_MS).catch((e) => { if (!e.arrived) throw e; });
    return res;
  } catch (e) {
    if (saved) return saved;
    throw e;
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
    // No room left on the phone is no reason to fail the page.
    try { await cache.put(request, res.clone()); } catch { return res; }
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
    if (!cached) throw e;
    // Marked, so the page knows this is the phone's copy, not the server's.
    const headers = new Headers(cached.headers);
    headers.set('X-FL-Saved', '1');
    return new Response(cached.body, { status: cached.status, headers });
  }
}

// Logos: show the saved copy, refresh it in the background.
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
    if (p.startsWith('/manage') || p.startsWith('/cdn-cgi')) return;
    // The leaderboard embed (FL-20) runs inside other websites: network only.
    if (p.startsWith('/embed/')) return;
    if (request.mode === 'navigate') {
      if (PLAYER_PAGE.test(p)) event.respondWith(playerPage(event));
      return;
    }
    if (p.startsWith('/assets/')) return event.respondWith(asset(request));
    if (PLAYER_DATA.test(p)) return event.respondWith(playerData(request));
    if (/\.(png|svg|ico|webp|jpg)$/.test(p)) return event.respondWith(staleWhileRevalidate(request));
  }
});
