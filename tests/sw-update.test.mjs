// The service worker (public/sw.js), run with stand-in browser parts: a phone
// with signal must always get the live version of the site, also when it has
// no room left to keep it (FL-84 review). Run: node tests/sw-update.test.mjs
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
const SITE = 'https://site.test';
const pathOf = (r) => new URL(typeof r === 'string' ? r : r.url, SITE).pathname;

function phone() {
  const stores = new Map();
  const on = {};
  const is = { full: false, offline: false, live: 'ONE', filesMissing: false };
  const room = () => { if (is.full) throw new Error('QuotaExceededError'); };
  const cache = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name);
    return {
      match: async (r) => m.get(pathOf(r))?.clone(),
      put: async (r, v) => { room(); m.delete(pathOf(r)); m.set(pathOf(r), v); },
      keys: async () => [...m.keys()].map((k) => new Request(SITE + k)),
      delete: async (r) => m.delete(pathOf(r)),
      addAll: async (list) => { room(); for (const u of list) m.set(u, new Response('x')); },
    };
  };
  const reply = (text, type) => {
    const mark = (r) => { Object.defineProperty(r, 'type', { value: 'basic' }); const c = r.clone.bind(r); r.clone = () => mark(c()); return r; };
    return mark(new Response(text, { headers: { 'content-type': type } }));
  };
  const fetch = async (r) => {
    if (is.offline) throw new TypeError('no signal');
    const p = pathOf(r);
    if (p.startsWith('/assets/') && p.includes(is.live) && !is.filesMissing) return reply('js', 'text/javascript');
    return reply(`<script src="/assets/index-${is.live}.js"></script>`, 'text/html'); // also for unknown files, as the site does
  };
  const SiteRequest = class extends Request { constructor(u, o) { super(new URL(typeof u === 'string' ? u : u.url, SITE), o); } };
  vm.runInNewContext(src, {
    self: { addEventListener: (t, f) => { on[t] = f; }, skipWaiting() {}, clients: { claim() {} }, location: { origin: SITE } },
    caches: { open: async (n) => cache(n), keys: async () => [...stores.keys()], delete: async (n) => stores.delete(n) },
    fetch, Request: SiteRequest, Response, Headers, URL, setTimeout, clearTimeout, console,
  });
  const fire = async (type, event = {}) => {
    const waits = []; let out;
    on[type]({ waitUntil: (p) => waits.push(p), respondWith: (p) => { out = p; }, ...event });
    const res = await out;
    await Promise.allSettled(waits);
    return res;
  };
  return {
    is,
    start: async () => { await fire('install'); await fire('activate'); },
    open: async () => (await (await fire('fetch', { request: { url: `${SITE}/score/abc`, method: 'GET', mode: 'navigate' } })).text()).match(/index-(\w+)/)[1],
  };
}

let p = phone(); await p.start();
assert.equal(await p.open(), 'ONE');
p.is.live = 'TWO';
assert.equal(await p.open(), 'TWO', 'a new version shows with good signal');
p.is.offline = true;
assert.equal(await p.open(), 'TWO', 'and is there with no signal');

p = phone(); await p.start(); await p.open();
p.is.live = 'TWO'; p.is.full = true;
assert.equal(await p.open(), 'TWO', 'no room left: still the live version');
assert.equal(await p.open(), 'TWO', 'and again the next time');

p = phone(); await p.start(); await p.open();
p.is.live = 'TWO'; p.is.filesMissing = true;
assert.equal(await p.open(), 'ONE', 'half a new version: the saved one opens');
console.log('PASS a phone with signal always gets the live version');
