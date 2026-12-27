// FL-84: a scorecard that stays blank (its script didn't load, or stopped
// with an error) opens itself again. Runs the small script in index.html on
// a stand-in page. Run: node tests/blank-page.test.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const scripts = [...read('index.html').matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
assert.equal(scripts.length, 1);

let passed = 0;
const t = (name, fn) => { try { fn(); passed += 1; } catch (e) { console.error(`FAIL ${name}`); throw e; } };

t('the site allows this script to run, on every page', () => {
  const hash = `'sha256-${createHash('sha256').update(scripts[0]).digest('base64')}'`;
  const rules = read('public/_headers').match(/script-src [^;]+/g);
  assert.equal(rules.length, 2);
  for (const r of rules) { assert.ok(r.includes(hash), 'the hash in public/_headers is of an older script'); assert.ok(!r.includes('unsafe-inline')); }
});

// One tab. Each load() is a visit; its timers run when the test says so.
function tab(path = '/score/abc', store = new Map()) {
  let reloads = 0;
  const load = () => {
    const root = { kids: [], get firstChild() { return this.kids[0] || null; }, appendChild(x) { this.kids.push(x); } };
    const on = {}; let timers = []; let seen = null; let id = 0;
    const el = () => ({ style: {}, kids: [], appendChild(x) { this.kids.push(x); } });
    vm.runInNewContext(scripts[0], {
      location: { pathname: path, reload() { reloads += 1; } },
      document: { getElementById: () => root, createElement: el },
      sessionStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
      addEventListener: (k, f) => { (on[k] ||= []).push(f); },
      setTimeout: (f, ms) => { timers.push({ f, ms, id: ++id }); return id; },
      clearTimeout: (x) => { timers = timers.filter((q) => q.id !== x); },
      MutationObserver: class { constructor(f) { seen = f; } observe() {} },
    });
    return {
      root,
      fire: (k, e = {}) => (on[k] || []).forEach((f) => f(e)),
      draw: (x) => { root.kids = x ? [x] : []; seen?.(); },
      wait: () => { const now = timers; timers = []; now.forEach((q) => q.f()); },
    };
  };
  return { load, store, reloads: () => reloads };
}
const badScript = { target: { tagName: 'SCRIPT' } };

t('its script did not load: opens again, three times at most, then says so', () => {
  const b = tab();
  for (let i = 1; i <= 3; i++) { const p = b.load(); p.fire('error', badScript); p.wait(); p.fire('load'); p.wait(); assert.equal(b.reloads(), i); }
  const p = b.load(); p.fire('error', badScript); p.wait();
  assert.equal(b.reloads(), 3);
  assert.match(p.root.firstChild.textContent, /still on this phone/);
  p.fire('online'); // signal is back
  assert.equal(b.reloads(), 4);
});

t('a page that draws is left alone, also when it loads slowly', () => {
  const b = tab(); const p = b.load();
  p.wait(); assert.equal(b.reloads(), 0, 'still loading');
  p.draw('card'); p.fire('load'); p.wait();
  assert.equal(b.reloads(), 0);
});

t('drawn, then blank after an error: opens again, but not forever', () => {
  const b = tab();
  for (let i = 0; i < 6; i++) { const p = b.load(); p.draw('card'); p.draw(null); p.wait(); }
  assert.equal(b.reloads(), 3);
  const p = b.load(); p.draw('card'); p.wait(); // stays up: the count starts over
  assert.equal(b.store.size, 0);
});

t('only on scorecards', () => {
  const b = tab('/embed/o/x/e/y'); const p = b.load(); p.fire('error', badScript); p.fire('load'); p.wait();
  assert.equal(b.reloads(), 0);
});

console.log(`blank-page: ${passed} passed`);
