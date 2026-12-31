// FL-91: the customer area and the owner area stay apart.
// - every customer call has the same call in the owner area, and no owner
//   call is in the customers' API
// - folders, routes and settings agree with functions/_areas.js
// - nothing of the owner area is in the files a customer's browser gets
// - the owner's own address opens the owner area and nothing else
// Who gets through the lock: tests/admin-auth.test.mjs. The two areas in a
// browser: tests/smoke/areas.spec.mjs. Run: node tests/areas.test.mjs
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as areas from '../functions/_areas.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');
let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('PASS', name); } catch (e) { failed += 1; console.log('FAIL', name, '\n  ', e.message); }
}
const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const routes = (area) => walk(join(root, 'functions', area, 'api')).map((f) => relative(join(root, 'functions', area, 'api'), f)).filter((f) => !f.endsWith('[[path]].js') && !f.endsWith('_middleware.js')).sort();
const handlers = async (area, f) => {
  const m = await import(pathToFileURL(join(root, 'functions', area, 'api', f)).href);
  return Object.fromEntries(Object.entries(m).filter(([k]) => k.startsWith('onRequest')));
};

// Owner only. A new file here is a decision: it must never be in functions/manage.
const OWNER_ONLY = ['client-error.js', 'free-retention.js', 'leads.js', 'leads/[leadId]/approve.js', 'leads/[leadId]/welcome.js', 'members/[memberId].js', 'members/index.js', 'settings/course-data.js'];
// Same address, a different answer in each area.
const DIFFERENT = ['orgs.js'];
// The customers' own.
const CUSTOMER_ONLY = ['me.js'];

await test('the owner can make every call a customer can, with the same code', async () => {
  const mine = routes('owner'); const theirs = routes('manage');
  assert.ok(theirs.length > 40, `${theirs.length} customer routes`);
  assert.deepEqual(theirs.filter((f) => !mine.includes(f)), CUSTOMER_ONLY, 'customer routes with no twin in functions/owner/api');
  for (const f of theirs) {
    if (CUSTOMER_ONLY.includes(f) || DIFFERENT.includes(f)) continue;
    const a = await handlers('manage', f); const b = await handlers('owner', f);
    assert.deepEqual(Object.keys(b).sort(), Object.keys(a).sort(), `${f}: the owner twin lacks a method`);
    for (const k of Object.keys(a)) assert.equal(b[k], a[k], `${f} ${k} is a copy, not the same code`);
  }
});

await test("no owner call is in the customers' API", () => {
  const theirs = routes('manage');
  assert.deepEqual(routes('owner').filter((f) => !theirs.includes(f)).sort(), OWNER_ONLY);
  for (const f of theirs) assert.doesNotMatch(read(`functions/manage/api/${f}`), /owner\/api\//, `${f} pulls in owner code`);
});

await test('folders, routes, headers and robots agree with functions/_areas.js', () => {
  const { include } = JSON.parse(read('public/_routes.json'));
  for (const p of [areas.MANAGE_PATH, areas.OWNER_PATH]) {
    assert.ok(existsSync(join(root, 'functions', p, '_middleware.js')), `functions${p} has no lock`);
    assert.ok(existsSync(join(root, 'functions', p, 'api/_middleware.js')), `functions${p}/api has no second check`);
    assert.ok(include.includes(p) && include.includes(`${p}/*`), `${p} is not in public/_routes.json, so its lock would not run`);
  }
  assert.ok(include.includes('/'), "the owner address's front page needs its Function");
  assert.match(read('functions/manage/_middleware.js'), /areaGate\('manage'\)/);
  assert.match(read('functions/owner/_middleware.js'), /areaGate\('owner'\)/);
  assert.ok(read('public/robots.txt').includes(`Disallow: ${areas.MANAGE_PATH}\n`));
  // Public files don't point to the owner area.
  for (const f of ['public/robots.txt', 'public/_headers', 'public/sw.js', 'public/sitemap.xml', 'index.html']) assert.doesNotMatch(read(f), /owner|\/admin/i, f);
});

await test('the old address is gone', () => {
  assert.ok(!existsSync(join(root, 'functions/api/admin')) && !existsSync(join(root, 'functions/admin')));
  const left = [...walk(join(root, 'functions')), ...walk(join(root, 'src')), ...walk(join(root, 'public')), ...walk(join(root, 'workers'))]
    .filter((f) => /\.(js|jsx|json|html|txt|xml|toml)$/.test(f) && !f.includes('node_modules') && /['"`/]\/?(api\/)?admin(\/|['"`*])/.test(readFileSync(f, 'utf8').replace(/['"`]admin['"`]/g, '')))
    .map((f) => relative(root, f));
  assert.deepEqual(left, [], 'files that still use /admin');
});

await test('each area answers on its own address', () => {
  const { areaHostOk, areaOf, isLiveHost, SITE_HOST, OWNER_HOST } = areas;
  for (const h of [SITE_HOST, 'localhost']) assert.equal(areaHostOk('manage', h), true, h);
  for (const h of [OWNER_HOST, 'localhost']) assert.equal(areaHostOk('owner', h), true, h);
  for (const h of ['golf-platform.pages.dev', 'x.golf-platform.pages.dev', 'live.cmart073.com', `www.${SITE_HOST}`, '']) {
    assert.equal(areaHostOk('manage', h) || areaHostOk('owner', h), false, h);
  }
  assert.equal(areaHostOk('manage', OWNER_HOST) || areaHostOk('owner', SITE_HOST), false);
  assert.deepEqual(['/manage', '/manage/x', '/managed', '/owner', '/owner/api/x', '/owners', '/', '/x/owner'].map(areaOf), ['manage', 'manage', null, 'owner', 'owner', null, null, null]);
  assert.ok(isLiveHost(OWNER_HOST), 'approving a booking on the owner address must still email the customer');
  assert.ok(!isLiveHost('golf-platform.pages.dev') && !isLiveHost('localhost'));
});

// ---- The owner's address --------------------------------------------------
const { onRequest: front } = await import('../functions/_middleware.js');
const { onRequest: homePage } = await import('../functions/index.js');
const { onRequest: ownerPages } = await import('../functions/owner/[[path]].js');
const SHELL = '<html><body><div id="root"></div></body></html>';
const ASSETS = { fetch: async (u) => (/\/owner\/assets\/real\.js$/.test(String(u)) ? new Response('code', { headers: { 'Content-Type': 'application/javascript' } }) : new Response(/\/owner\/$/.test(String(u)) ? '<html>owner app</html>' : SHELL, { headers: { 'Content-Type': 'text/html' } })) };
const ask = (url, next = async () => new Response('site')) => front({ request: new Request(url), env: { ASSETS }, data: {}, next, waitUntil() {} });

await test("the owner's address opens nothing of the public site or the customer area", async () => {
  for (const p of ['/o/lions/e/day', '/golf-groups', '/login', '/manage', '/manage/org/x', '/admin']) {
    const r = await ask(`https://${areas.OWNER_HOST}${p}`);
    assert.equal(r.status, 404, p);
    assert.ok((await r.text()).includes('data-missing'), `${p}: the ordinary not-found page`);
  }
  for (const p of ['/api/public/pricing', '/manage/api/orgs', '/api/admin/orgs']) {
    const r = await ask(`https://${areas.OWNER_HOST}${p}`);
    assert.equal(r.status, 404, p);
    assert.deepEqual(await r.json(), { error: 'Not found' });
  }
  assert.equal(await (await ask(`https://${areas.OWNER_HOST}/owner`)).text(), 'site', 'the owner area goes on to its lock');
  assert.equal(await (await ask(`https://${areas.SITE_HOST}/golf-groups`)).text(), 'site', 'the public site is unchanged');
});

await test("the owner's bare address goes to the owner area; the public home page stays", async () => {
  const go = await homePage({ request: new Request(`https://${areas.OWNER_HOST}/`), next: () => assert.fail('served the public home page') });
  assert.deepEqual([go.status, go.headers.get('Location')], [302, '/owner']);
  const home = await homePage({ request: new Request(`https://${areas.SITE_HOST}/`), next: async () => new Response('home') });
  assert.equal(await home.text(), 'home');
});

await test('the owner app: its page for every address, its files by name, no page in place of a missing file', async () => {
  const get = (p) => ownerPages({ request: new Request(`https://${areas.OWNER_HOST}${p}`), env: { ASSETS } });
  for (const p of ['/owner', '/owner/', '/owner/event/x']) assert.match(await (await get(p)).text(), /owner app/, p);
  assert.equal(await (await get('/owner/assets/real.js')).text(), 'code');
  assert.equal((await get('/owner/assets/old.js')).status, 404);
});

// ---- What a browser gets ---------------------------------------------------
await test('the files a customer gets hold nothing of the owner area; the owner app has its own', async () => {
  const { build } = await import('vite');
  const tmp = mkdtempSync(join(tmpdir(), 'areas-'));
  try {
    const [site, owner] = await Promise.all([['vite.config.js', 'site'], ['vite.owner.config.js', 'owner']].map(async ([configFile, dir]) => {
      const outDir = join(tmp, dir);
      await build({ configFile: join(root, configFile), logLevel: 'error', build: { outDir, emptyOutDir: true, reportCompressedSize: false } });
      return walk(outDir).filter((f) => !/\/_\w+(\.json)?$/.test(f) && /\.(js|html|css|json|txt|xml)$/.test(f)).map((f) => readFileSync(f, 'utf8')).join('\n');
    }));
    // In the owner app, never in the site's files. Checking both sides keeps
    // a reworded screen from turning this test into one that always passes.
    for (const words of ['Booking requests', 'Approve', 'as the owner', '/leads', '/members', '/free-retention', '/course-data', '"/owner"']) {
      assert.ok(owner.includes(words), `the owner app lacks "${words}": reword this list`);
      assert.ok(!site.includes(words), `the site's files hold "${words}": ${site.slice(site.indexOf(words) - 80, site.indexOf(words) + 80)}`);
    }
    for (const words of [areas.OWNER_HOST, '/owner/', '/admin', '/api/admin']) assert.ok(!site.includes(words), `the site's files hold "${words}"`);
    for (const [app, files] of [['site', site], ['owner app', owner]]) assert.doesNotMatch(files, /fonts\.(googleapis|gstatic)\.com\/css/, `the ${app} asks Google for fonts`);
    assert.ok(site.includes('"/manage"'), 'the site is built with the customer area');
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

await test('a live build without the owner sign-in tag stops; other builds go on', async () => {
  const { default: config } = await import('../vite.owner.config.js');
  const plugin = config.plugins.flat().find((p) => p?.name === 'fairways-owner-tag');
  const tag = /^ACCESS_AUD_OWNER\s*=\s*"([^"]*)"/m.exec(read('wrangler.toml'))?.[1];
  const run = (branch) => {
    const before = process.env.CF_PAGES_BRANCH;
    if (branch) process.env.CF_PAGES_BRANCH = branch; else delete process.env.CF_PAGES_BRANCH;
    try { plugin.buildStart.call({ error: (m) => { throw new Error(m); } }); return 'built'; } catch (e) { return e.message; } finally {
      if (before === undefined) delete process.env.CF_PAGES_BRANCH; else process.env.CF_PAGES_BRANCH = before;
    }
  };
  assert.equal(run(''), 'built');
  assert.equal(run('claude/x'), 'built');
  if (tag) { assert.match(tag, /^[0-9a-f]{64}$/); assert.equal(run('main'), 'built'); } else assert.match(run('main'), /ACCESS_AUD_OWNER/);
});

await test('each area has its own sign-in tag in wrangler.toml, and the old setting is gone', () => {
  const vars = Object.fromEntries([...read('wrangler.toml').matchAll(/^(ACCESS_\w+)\s*=\s*"([^"]*)"/gm)].map((m) => [m[1], m[2]]));
  assert.deepEqual(Object.keys(vars).filter((k) => k.startsWith('ACCESS_AUD')).sort(), ['ACCESS_AUD_MANAGE', 'ACCESS_AUD_OWNER']);
  assert.match(vars.ACCESS_AUD_MANAGE, /^[0-9a-f]{64}$/);
  assert.notEqual(vars.ACCESS_AUD_OWNER, vars.ACCESS_AUD_MANAGE);
});

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nAll area tests passed');
