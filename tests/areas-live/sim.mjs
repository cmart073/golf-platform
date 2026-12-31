// Test Guy's stand-in for Cloudflare in front of the site (FL-91 check).
// Made-up keys, people and data; everything stays on this machine.
//   https://<any host>:443-ish  -> Access rules for the release step -> the
//   version that is "live" in that step (old main or the new build).
// Real host names reach it through the browser's host rules, so each area is
// tried on its own address with real signed tokens and real cookies.
import https from 'node:https';
import http from 'node:http';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { generateKeyPairSync, createSign } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync, existsSync, symlinkSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const FRONT = 9443; // Access, the sign-in page and its keys
export const CONTROL = 9444; // the test's own switchboard
const PORT = { new: 8801, old: 8802 };
export const OWNER = 'boss@example.com';
export const AUD = { manage: 'a'.repeat(64), owner: 'b'.repeat(64) };
export const SITE = 'fairwayslive.com', MINE = 'owner.fairwayslive.com', PAGES = 'golf-platform.pages.dev', TEAM = 'localhost', LOGIN = 'zzteam.cloudflareaccess.com';
const ROOT = resolve(import.meta.dirname, '../..');
const WORK = process.env.SIM_DIR || '/tmp/areas-sim';
const OLD_SHA = 'd751a736dc7b0e24a2fab5323c23fea2568add9e';
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' };
const sh = (cmd, args, cwd) => {
  const r = spawnSync(cmd, args, { cwd, env, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')}\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
};

function certs() {
  const d = join(WORK, 'tls'); mkdirSync(d, { recursive: true });
  const f = (n) => join(d, n);
  if (existsSync(f('cert.pem'))) return { key: f('key.pem'), cert: f('cert.pem'), ca: f('ca.pem') };
  sh('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', f('ca.key'), '-out', f('ca.pem'), '-days', '9', '-subj', '/CN=zz sim ca']);
  sh('openssl', ['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', f('key.pem'), '-out', f('req.pem'), '-subj', '/CN=localhost']);
  writeFileSync(f('ext'), `subjectAltName=DNS:localhost,DNS:${SITE},DNS:*.${SITE},DNS:${PAGES},DNS:${LOGIN},IP:127.0.0.1\nbasicConstraints=CA:FALSE\n`);
  sh('openssl', ['x509', '-req', '-in', f('req.pem'), '-CA', f('ca.pem'), '-CAkey', f('ca.key'), '-CAcreateserial', '-out', f('cert.pem'), '-days', '9', '-extfile', f('ext')]);
  return { key: f('key.pem'), cert: f('cert.pem'), ca: f('ca.pem') };
}

function build(which, tls) {
  let dir = ROOT;
  if (which === 'old') {
    dir = join(WORK, 'old');
    if (!existsSync(dir)) {
      try { execFileSync('git', ['cat-file', '-e', OLD_SHA], { cwd: ROOT, stdio: 'ignore' }); } catch { sh('git', ['fetch', '--depth', '1', 'origin', OLD_SHA], ROOT); }
      sh('git', ['worktree', 'add', '--detach', dir, OLD_SHA], ROOT);
      symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'));
    }
  }
  const vars = which === 'old' ? `ACCESS_AUD=${AUD.manage}\n` : `ACCESS_AUD_MANAGE=${AUD.manage}\nACCESS_AUD_OWNER=${AUD.owner}\n`;
  writeFileSync(join(dir, '.dev.vars'), `ACCESS_TEAM_DOMAIN=${TEAM}:${FRONT}\nOWNER_EMAILS=${OWNER}\nMAIL_ENABLED=false\n${vars}`);
  if (which === 'new') sh('npm', ['run', 'migrate:local'], dir);
  sh('npm', ['run', 'build'], dir);
  return { dir };
}

function serve(which, dir, tls) {
  const p = spawn('npx', ['wrangler', 'pages', 'dev', 'dist', '--ip', '127.0.0.1', '--port', String(PORT[which]), '--inspector-port', String(PORT[which] + 100), '--local-protocol', 'https', '--https-key-path', tls.key, '--https-cert-path', tls.cert, '--persist-to', join(ROOT, '.wrangler/state')],
    { cwd: dir, env: { ...env, NODE_EXTRA_CA_CERTS: tls.ca }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  let log = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { log += d; writeFileSync(join(WORK, `${which}.log`), log); });
  return p;
}

// ---- Access ----
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'sim', alg: 'RS256', use: 'sig' };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
export function mint(email, aud, { life = 86400, extra = {} } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'RS256', kid: 'sim', typ: 'JWT' });
  const body = b64({ aud: [aud], email, iat: now, nbf: now, exp: now + life, iss: `https://${TEAM}:${FRONT}`, type: 'app', sub: `s-${email}`, ...extra });
  return `${head}.${body}.${createSign('RSA-SHA256').update(`${head}.${body}`).sign(privateKey, 'base64url')}`;
}
const read = (t) => { try { return JSON.parse(Buffer.from(t.split('.')[1], 'base64url')); } catch { return null; } };

// The release steps in docs/operations.md, as Access and the live version.
const OLD_DEST = [[SITE, '/admin'], [SITE, '/api/admin'], [PAGES, '/admin'], [PAGES, '/api/admin']];
const NEW_DEST = [[SITE, '/manage']];
const OWNER_DEST = [[MINE, '/owner']];
export const STEPS = {
  before: { live: 'old', apps: { manage: OLD_DEST } },
  domain: { live: 'old', apps: { manage: OLD_DEST } },
  ownerapp: { live: 'old', apps: { manage: OLD_DEST, owner: OWNER_DEST } },
  manageapp: { live: 'old', apps: { manage: [...OLD_DEST, ...NEW_DEST], owner: OWNER_DEST } },
  live: { live: 'new', apps: { manage: [...OLD_DEST, ...NEW_DEST], owner: OWNER_DEST } },
  after: { live: 'new', apps: { manage: NEW_DEST, owner: OWNER_DEST } },
  undo: { live: 'old', apps: { manage: [...OLD_DEST, ...NEW_DEST], owner: OWNER_DEST } },
  noaccess: { live: 'new', apps: {} }, // someone deletes both applications
};
const state = { step: 'live', revoked: new Set(), log: [] };
const appFor = (host, path) => {
  for (const [name, dests] of Object.entries(STEPS[state.step].apps)) {
    if (dests.some(([h, p]) => h === host && (path === p || path.startsWith(`${p}/`)))) return name;
  }
  return null;
};

async function start() {
  mkdirSync(WORK, { recursive: true });
  const tls = certs();
  const secure = { key: readFileSync(tls.key), cert: readFileSync(tls.cert) };
  const fwd = (which, req, res, extra = {}) => {
    const headers = { ...req.headers, ...extra };
    const up = https.request({ host: '127.0.0.1', port: PORT[which], path: req.url, method: req.method, headers, rejectUnauthorized: false }, (r) => {
      res.writeHead(r.statusCode, r.headers); r.pipe(res);
    });
    up.on('error', (e) => { res.writeHead(599); res.end(String(e)); });
    req.pipe(up);
  };
  // Access asks the site whether an organizer may in, as it does for real.
  const evaluate = async (email) => {
    const which = STEPS[state.step].live;
    const nonce = String(Math.random());
    const token = mint(email, AUD.manage, { extra: { identity: { email }, nonce } });
    const out = await new Promise((ok) => {
      const r = https.request({ host: '127.0.0.1', port: PORT[which], path: '/api/access/evaluate', method: 'POST', rejectUnauthorized: false, headers: { Host: SITE, 'Content-Type': 'application/json' } }, (x) => { let t = ''; x.on('data', (d) => { t += d; }); x.on('end', () => ok(t)); });
      r.end(JSON.stringify({ token }));
    });
    try { const c = read(JSON.parse(out).token); return c.success === true && c.nonce === nonce; } catch { return false; }
  };
  https.createServer(secure, async (req, res) => {
    const host = String(req.headers.host || '').split(':')[0];
    const u = new URL(req.url, `https://${host}`);
    if (host === TEAM || host === LOGIN) {
      if (u.pathname === '/cdn-cgi/access/certs') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ keys: [jwk] })); }
      if (u.pathname.startsWith('/cdn-cgi/access/login')) {
        const email = u.searchParams.get('email');
        const kid = u.searchParams.get('kid'), back = u.searchParams.get('back');
        const form = (note = '') => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(`<title>Sign in</title><h1>SIM sign-in ${kid === AUD.owner ? 'owner' : 'customer'}</h1><p>${note}</p><form><input name=email aria-label=Email><input type=hidden name=kid value="${kid}"><input type=hidden name=back value="${back}"><button>Sign in</button></form>`); };
        if (!email) return form();
        const ok = email === OWNER || (kid === AUD.manage && await evaluate(email));
        if (!ok) return form('That account does not have access.');
        const b = new URL(back);
        res.writeHead(302, { Location: `${b.origin}/cdn-cgi/access/authorized?t=${mint(email, kid)}&back=${encodeURIComponent(b.pathname + b.search)}` });
        return res.end();
      }
      res.writeHead(404); return res.end();
    }
    if (u.pathname === '/cdn-cgi/access/authorized') {
      res.writeHead(302, { 'Set-Cookie': `CF_Authorization=${u.searchParams.get('t')}; Path=/; Secure; HttpOnly; SameSite=Lax`, Location: u.searchParams.get('back') });
      return res.end();
    }
    // Google Fonts and anything else of the outside world: nothing.
    if (![SITE, MINE, PAGES, `www.${SITE}`].includes(host)) { res.writeHead(204); return res.end(); }
    const which = STEPS[state.step].live;
    const app = appFor(host, u.pathname);
    delete req.headers['cf-access-jwt-assertion'];
    if (state.log.length < 5000) state.log.push(`${req.method} ${host}${u.pathname}`);
    if (!app) return fwd(which, req, res);
    const cookie = /(?:^|;\s*)CF_Authorization=([^;]+)/.exec(req.headers.cookie || '')?.[1];
    const c = cookie && read(cookie);
    if (!c || c.aud[0] !== AUD[app] || c.exp * 1000 < Date.now() || state.revoked.has(cookie) || state.revoked.has(c.email)) {
      res.writeHead(302, { 'Cache-Control': 'no-store', Location: `https://${LOGIN}/cdn-cgi/access/login/${host}?kid=${AUD[app]}&back=${encodeURIComponent(`https://${host}${req.url}`)}` });
      return res.end();
    }
    return fwd(which, req, res, { 'cf-access-jwt-assertion': cookie });
  }).listen(FRONT, '127.0.0.1');

  http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const q = Object.fromEntries(u.searchParams);
    if (q.step) state.step = q.step;
    if (q.revoke) state.revoked.add(q.revoke);
    if (q.allow) state.revoked.delete(q.allow);
    if (q.clear) state.log = [];
    if (u.pathname === '/mint') return res.end(mint(q.email, AUD[q.app] || q.app, { life: Number(q.life || 86400) }));
    if (u.pathname === '/log') return res.end(JSON.stringify(state.log));
    res.writeHead(state.ready ? 200 : 503); res.end(state.ready ? 'ready' : 'starting');
  }).listen(CONTROL, '127.0.0.1');

  const kids = [];
  const stop = () => { for (const k of kids) { try { process.kill(-k.pid); } catch { /* gone */ } } process.exit(0); };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
  const a = build('new', tls); const b = build('old', tls);
  // One after the other: both open the same local database.
  for (const [w, x] of [['new', a], ['old', b]]) {
    kids.push(serve(w, x.dir, tls));
    for (let i = 0; ; i++) {
      const up = await new Promise((ok) => { const r = https.get({ host: '127.0.0.1', port: PORT[w], path: '/version.json', rejectUnauthorized: false }, (y) => { y.resume(); ok(y.statusCode === 200); }); r.on('error', () => ok(false)); });
      if (up) break;
      if (i > 90) throw new Error(`${w} did not start`);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  state.ready = true;
  console.log('SIM ready');
}

if (process.argv[1] === import.meta.filename) start().catch((e) => { console.error(e); process.exit(1); });
