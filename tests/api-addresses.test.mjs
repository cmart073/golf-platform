// FL-100: every call the app can make has a server behind it. "Delete team"
// went to an address that takes no deletes, so the button never worked.
// Each function in src/api.js is run with made-up ids and its address is
// looked up in functions/, the way Cloudflare Pages picks a file.
// Run: node tests/api-addresses.test.mjs
import assert from 'node:assert/strict';
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(fileURLToPath(new URL('..', import.meta.url)), 'functions');

// The file that answers an address: exact names before [one] before [[rest]].
function fileFor(parts, dir = root) {
  const names = readdirSync(dir, { withFileTypes: true });
  const [head, ...rest] = parts;
  if (head === undefined) return existsSync(join(dir, 'index.js')) ? join(dir, 'index.js') : null;
  if (!rest.length && existsSync(join(dir, `${head}.js`))) return join(dir, `${head}.js`);
  const exact = names.find((n) => n.isDirectory() && n.name === head);
  const found = exact && fileFor(rest, join(dir, head));
  if (found) return found;
  if (!rest.length) { const one = names.find((n) => n.isFile() && /^\[[^[\]]+\]\.js$/.test(n.name)); if (one) return join(dir, one.name); }
  for (const n of names.filter((x) => x.isDirectory() && /^\[[^[\]]+\]$/.test(x.name))) { const f = fileFor(rest, join(dir, n.name)); if (f) return f; }
  return null;
}

let call = null;
globalThis.fetch = async (url, options = {}) => { call = { path: String(url).split('?')[0], method: options.method || 'GET' }; return new Response('{}', { headers: { 'content-type': 'application/json' } }); };
const { api } = await import('../src/api.js');

const bad = []; let n = 0;
for (const [name, fn] of Object.entries(api)) {
  // kind is a word, not an id: both cards have a loadCard.
  const tries = name === 'loadCard' ? [['team', 'x1'], ['group', 'x1']] : name === 'postScore' ? [['x1/hole', {}], ['match/x1/hole', {}]]
    : [name === 'findScorecard' || name === 'searchCourses' || name === 'getFormats' ? [{}] : ['x1', 'x2', 'x3']];
  for (const args of tries) {
    call = null;
    await fn(...(name === 'getFormats' ? [[]] : args));
    assert.ok(call, `${name} made no call`);
    n += 1;
    const file = fileFor(call.path.split('/').filter(Boolean));
    const m = file && await import(pathToFileURL(file).href);
    const verb = `onRequest${call.method[0]}${call.method.slice(1).toLowerCase()}`;
    if (!m || !(m[verb] || m.onRequest)) bad.push(`${name}: ${call.method} ${call.path} -> ${file ? file.replace(root, 'functions') : 'no file'}`);
  }
}
assert.ok(n > 80, `${n} calls looked at`);
assert.deepEqual(bad, [], 'calls with no server behind them');
console.log(`PASS ${n} calls in src/api.js all have a server behind them`);
