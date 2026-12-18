// Rate limit on every score save (FL-25): one shared limitScoreWrite,
// called first by every public score write route; phones queue a 429.
// Run: node tests/score-limit.test.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { limitScoreWrite, scoreLimits, SCORE_LINK_LIMIT, SCORE_NET_LIMIT } from '../functions/_rate_limit.js';

const root = fileURLToPath(new URL('..', import.meta.url));
let passed = 0;
const t = async (name, fn) => { await fn(); passed++; console.log('PASS', name); };

// Fake D1 that counts like rate_limits' upsert.
function fakeDb() {
  const rows = new Map();
  return {
    rows,
    prepare(sql) {
      let args = [];
      return {
        bind(...a) { args = a; return this; },
        async first() {
          const [k] = args;
          const n = (rows.get(k) || 0) + 1;
          rows.set(k, n);
          return { n };
        },
        async run() { return {}; },
      };
    },
  };
}
const req = (ip) => new Request('https://x.test/api/score/abc/hole', { method: 'POST', headers: { 'CF-Connecting-IP': ip } });
const ctx = (db, ip, env = {}) => ({ env: { DB: db, ...env }, request: req(ip) });

// Guard: every write route under functions/api/score must be limited.
function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (p.endsWith('.js')) out.push(p);
  }
  return out;
}

await t('every score write route calls limitScoreWrite (or its own hit) first', () => {
  const files = walk(join(root, 'functions/api/score'));
  let writes = 0;
  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    const m = /export async function onRequest(Post|Put|Patch|Delete)\(context\)\s*\{([\s\S]*)/.exec(text);
    if (!m) continue;
    writes++;
    const rel = f.slice(root.length);
    if (/limitScoreWrite\(/.test(text)) {
      // Must run before the body is read or the database is touched.
      const body = m[2];
      const iLimit = body.indexOf('limitScoreWrite(');
      for (const before of ['request.json(', 'readJson(', 'db.prepare(', 'DB.prepare(']) {
        const i = body.indexOf(before);
        assert.ok(i === -1 || iLimit < i, `${rel}: limitScoreWrite must come before ${before}`);
      }
    } else {
      assert.match(text, /\bhit\(/, `${rel} saves scores with no rate limit; call limitScoreWrite first`);
    }
  }
  assert.ok(writes >= 13, `expected at least 13 score write routes, found ${writes}`);
});

await t('the 11 named routes use the shared limiter', () => {
  const names = [
    'functions/api/score/[accessToken]/hole.js', 'functions/api/score/[accessToken]/players-hole.js',
    'functions/api/score/[accessToken]/mulligan.js', 'functions/api/score/[accessToken]/your-hole.js',
    'functions/api/score/[accessToken]/submit.js',
    'functions/api/score/match/[scorerToken]/hole.js', 'functions/api/score/match/[scorerToken]/bbb.js',
    'functions/api/score/match/[scorerToken]/wolf.js', 'functions/api/score/match/[scorerToken]/press.js',
    'functions/api/score/match/[scorerToken]/mulligan.js', 'functions/api/score/match/[scorerToken]/your-hole.js',
  ];
  for (const n of names) {
    const text = readFileSync(join(root, n), 'utf8');
    assert.match(text, /import \{ limitScoreWrite \} from '(\.\.\/)+_rate_limit\.js';/, n);
    assert.match(text, /limitScoreWrite\(context, context\.params\.(accessToken|scorerToken)\)/, n);
  }
});

await t('defaults and env overrides (clamped 10..100000)', () => {
  assert.deepEqual(scoreLimits({}), { link: SCORE_LINK_LIMIT, net: SCORE_NET_LIMIT });
  assert.equal(SCORE_LINK_LIMIT, 300);
  assert.equal(SCORE_NET_LIMIT, 3000);
  assert.deepEqual(scoreLimits({ SCORE_LINK_LIMIT: '25', SCORE_NET_LIMIT: '40' }), { link: 25, net: 40 });
  assert.deepEqual(scoreLimits({ SCORE_LINK_LIMIT: '1', SCORE_NET_LIMIT: '9999999' }), { link: 10, net: 100000 });
  assert.deepEqual(scoreLimits({ SCORE_LINK_LIMIT: 'abc', SCORE_NET_LIMIT: '' }), { link: 300, net: 3000 });
});

await t('under the limit: allowed (null)', async () => {
  const db = fakeDb();
  for (let i = 0; i < 10; i++) assert.equal(await limitScoreWrite(ctx(db, '1.1.1.1', { SCORE_LINK_LIMIT: '10' }), 'tok'), null);
});

await t('link over the limit: 429 with Retry-After and a friendly message', async () => {
  const db = fakeDb();
  const env = { SCORE_LINK_LIMIT: '10' };
  for (let i = 0; i < 10; i++) await limitScoreWrite(ctx(db, '1.1.1.1', env), 'tok');
  const r = await limitScoreWrite(ctx(db, '1.1.1.1', env), 'tok');
  assert.equal(r.status, 429);
  const ra = Number(r.headers.get('Retry-After'));
  assert.ok(ra >= 1 && ra <= 300, `Retry-After ${ra}`);
  assert.equal(r.headers.get('Content-Type'), 'application/json');
  const body = await r.json();
  assert.match(body.error, /saved on this phone/);
  // Another link from the same network still works.
  assert.equal(await limitScoreWrite(ctx(db, '1.1.1.1', env), 'other'), null);
});

await t('network over the limit: 429 even across many links', async () => {
  const db = fakeDb();
  const env = { SCORE_NET_LIMIT: '10' };
  for (let i = 0; i < 10; i++) assert.equal(await limitScoreWrite(ctx(db, '2.2.2.2', env), `t${i}`), null);
  const r = await limitScoreWrite(ctx(db, '2.2.2.2', env), 'fresh');
  assert.equal(r.status, 429);
  assert.equal(await limitScoreWrite(ctx(db, '3.3.3.3', env), 'fresh2'), null);
});

await t('no token or IP kept in clear', async () => {
  const db = fakeDb();
  await limitScoreWrite(ctx(db, '9.8.7.6'), 'secret-link-key');
  for (const k of db.rows.keys()) {
    assert.ok(!k.includes('secret-link-key') && !k.includes('9.8.7.6'), k);
  }
});

await t('fails open when the table is missing', async () => {
  const db = { prepare() { throw new Error('no such table: rate_limits'); } };
  const origErr = console.error; console.error = () => {};
  try { assert.equal(await limitScoreWrite(ctx(db, '1.1.1.1'), 'tok'), null); }
  finally { console.error = origErr; }
});

await t('phones treat a 429 as "retry later", not a refusal', () => {
  const scorer = readFileSync(join(root, 'src/offline/scorer.js'), 'utf8');
  const sync = readFileSync(join(root, 'src/offline/sync.js'), 'utf8');
  assert.match(scorer, /\[408, 425, 429\]\.includes\(err\.status\)/);
  assert.match(scorer, /\[408, 425, 429\]\.includes\(code\)/);
  assert.match(sync, /!\[408, 425, 429\]\.includes\(Number\(status\)\)/);
});

console.log(`score-limit: ${passed} passed`);
