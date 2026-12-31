// One made-up world for the alert tests (FL-87, FL-90): the site's real
// endpoints, the real outage monitor and the real fairways-mail Worker, on
// one real SQLite database built from migrations/, with one made-up clock.
// The last step, Cloudflare's own send, is a fake inbox. Nothing leaves here.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import './cf-email-stub.mjs';
import { readMail } from './read-mail.mjs';
import { onRequest as gate } from '../../functions/_middleware.js';
import { onRequestPost as clientError } from '../../functions/api/public/client-error.js';
import { onRequestPost as book } from '../../functions/api/public/lead.js';
import * as ops from '../../workers/fairways-ops/worker.js';

const mailWorker = (await import('../../workers/fairways-mail/worker.js')).default;
const R = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');

export const clock = { now: Date.UTC(2027, 0, 5, 18, 0) }; // noon in Peoria
const RealDate = Date;
globalThis.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(clock.now); } static now() { return clock.now; } };

// What Cloudflare's database takes in bind(), and the error it gives for
// anything else. That error quotes the value.
function bindable(v) {
  if (v === null || typeof v === 'number' || typeof v === 'string') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (Array.isArray(v) && v.every((b) => typeof b === 'number' && b >= 0 && b < 256)) return new Uint8Array(v);
  throw new Error(`D1_TYPE_ERROR: Type '${typeof v}' not supported for value '${v}'`);
}

export function d1() {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync(`${R}/migrations`).filter((x) => x.endsWith('.sql')).sort()) db.exec(readFileSync(`${R}/migrations/${f}`, 'utf8'));
  const o = { raw: db, broken: null };
  const g = (s, a) => { if (o.broken?.(s, a)) throw new Error('D1 down'); };
  const like = (s, a) => { if (/ LIKE \?/.test(s) && a.some((v) => typeof v === 'string' && v.includes('%') && new TextEncoder().encode(v).length > 50)) throw new Error('D1_ERROR: LIKE or GLOB pattern too complex: SQLITE_ERROR'); };
  const st = (s, a = []) => ({
    bind: (...b) => { const v = b.map(bindable); like(s, v); return st(s, v); },
    first: async (c) => { await 0; g(s, a); const r = db.prepare(s).get(...a) ?? null; return c && r ? r[c] : r; },
    all: async () => { await 0; g(s, a); return { results: db.prepare(s).all(...a) }; },
    any: async () => { await 0; g(s, a); const q = db.prepare(s); return /^\s*(SELECT|WITH)|RETURNING/i.test(s) ? { results: q.all(...a) } : { results: [], meta: { changes: Number(q.run(...a).changes) } }; },
    run: async () => { await 0; g(s, a); const r = db.prepare(s).run(...a); return { meta: { changes: Number(r.changes) }, results: [] }; },
  });
  o.prepare = (s) => st(s); o.batch = async (l) => { const out = []; for (const s of l) out.push(await s.any()); return out; };
  return o;
}

const timeout = () => Object.assign(new Error('timed out'), { name: 'TimeoutError' });

// mail: 'ok', a Cloudflare code ('E_DAILY_LIMIT_EXCEEDED'), 'none' (no
// answer, not sent), 'late' (sent, but no answer), 'crash' (HTTP 500, no
// code), 'took it' (sent, then HTTP 502 with no code), or a function of the
// email that returns one of these.
export function world({ build = 'aaa1111-k1', alerts = 'email', siteMail = true, opsMail = true, MAIL_ENABLED = 'true' } = {}) {
  clock.now = (Math.floor((clock.now - 18 * 3600e3) / 86400e3) + 2) * 86400e3 + 18 * 3600e3; // noon in Peoria, a later day
  const w = { db: d1(), mail: 'ok', home: 200, admin: 302, owner: 302, build, alerts, version: null, inbox: [], bookings: [], tried: 0, siteCalls: [], ntfy: 0, ip: 0, t0: clock.now, siteMail, opsMail };
  const EMAIL = { send: async (m) => {
    const p = { ...readMail(m.raw), to: m.to, at: (clock.now - w.t0) / 60000 };
    const a = typeof w.mail === 'function' ? w.mail(p) : w.mail;
    if (/^E_/.test(a)) throw Object.assign(new Error('refused'), { code: a });
    if (a === 'crash' || a === 'none') throw new Error('broken');
    (/^Fairways Live|^URGENT/.test(p.subject) ? w.inbox : w.bookings).push(p);
    if (a === 'took it') throw new Error('broken after sending');
  } };
  const MAIL_WORKER = { fetch: async (u, i) => {
    if ((i?.method || 'GET') === 'GET') return w.health ? w.health() : mailWorker.fetch(new Request(u, { headers: i?.headers }), { EMAIL });
    w.tried++;
    await new Promise((r) => setImmediate(r));
    const a = typeof w.mail === 'function' ? w.mail(readMail(i.body)) : w.mail;
    const res = await mailWorker.fetch(new Request(u, { method: 'POST', body: i.body }), { EMAIL });
    if (a === 'none' || a === 'late') throw timeout();
    return res;
  } };
  w.siteEnv = () => ({ DB: w.db, MAIL_ENABLED, ALERT_TOPIC_SECRET: 'madeup-leftover-name-Kd8Wq2Lp5Zx7Vb3N', ...(w.siteMail ? { MAIL_WORKER } : {}) });
  w.env = (more) => ({ DB: w.db, SITE: 'https://fairwayslive.com', MONITOR_BOARD: '', ALERT_TOPIC_SECRET: 'madeup-leftover-name-Kd8Wq2Lp5Zx7Vb3N', ...(w.opsMail ? { MAIL_WORKER } : {}), ...more });
  w.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    if (u.hostname === 'ntfy.sh') { w.ntfy++; return new Response('{}'); }
    // The two signed-in areas (FL-91). w.admin is what the customer area
    // answers, w.owner what the owner area answers; 302 is the Access sign-in.
    const area = u.hostname === 'fairwayslive.com' && ['/manage', '/manage/api/me'].includes(u.pathname) ? 'admin'
      : u.hostname === 'owner.fairwayslive.com' && ['/owner', '/owner/api/me'].includes(u.pathname) ? 'owner' : null;
    if (area) return new Response(w[area] === 200 ? 'open' : null, { status: w[area], headers: w[area] === 200 ? {} : { Location: `https://t.cloudflareaccess.com/x?kid=${area}` } });
    assert.equal(u.hostname, 'fairwayslive.com', `unexpected request to ${u.hostname}`);
    if (u.pathname === '/version.json') return w.version ? w.version() : Response.json(w.alerts ? { build: w.build, alerts: w.alerts } : { build: w.build });
    if (u.pathname === '/api/public/client-error') {
      w.siteCalls.push(String(init.body));
      const h = new Headers(init.headers); if (!h.has('CF-Connecting-IP')) h.set('CF-Connecting-IP', `10.0.${++w.ip >> 8}.${w.ip & 255}`);
      return w.site(new Request(u, { method: init.method, body: init.body, headers: h }));
    }
    return new Response('<div id="root"></div><script src="/assets/i.js"></script>', { status: w.home });
  };
  w.site = async (request, next) => {
    const ws = []; const c = { request, env: w.siteEnv(), waitUntil: (p) => ws.push(p) };
    const r = await gate({ ...c, next: next || (() => clientError(c)) });
    await Promise.all(ws); return r;
  };
  w.crash = (m, path = '/api/x', host = 'fairwayslive.com') => w.site(new Request(`https://${host}${path}`), async () => { const e = new Error(m); e.stack = `Error: ${m}`; throw e; });
  w.browser = (message, page = '/o/x', more = {}) => w.fetch('https://fairwayslive.com/api/public/client-error', { method: 'POST', headers: { 'Content-Type': 'application/json', ...more.headers }, body: JSON.stringify({ page, message, ...more.body }) });
  w.book = async () => {
    const ws = [];
    const res = await book({ request: new Request('https://fairwayslive.com/api/public/lead', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://fairwayslive.com', 'CF-Connecting-IP': `10.9.${++w.ip >> 8}.${w.ip & 255}` }, body: JSON.stringify({ name: 'Pat Customer', email: 'pat@club.example', phone: '555 0100', package: 'Outing', notes: 'Private note' }) }), env: w.siteEnv(), waitUntil: (p) => ws.push(p) });
    await Promise.all(ws); return res;
  };
  w.iso = () => new Date(clock.now).toISOString();
  w.run = () => ops.runChecks(w.env(), { fetcher: w.fetch, nowIso: w.iso() });
  w.tick = async (min = 5, fresh = false) => { clock.now += min * 60000; if (fresh) ops._resetMemory(); return w.run(); };
  // Moves the clock on to an hour in Peoria (winter), running every 5 minutes.
  w.until = async (hourCT) => { do { await w.tick(); } while (new Date(clock.now).getUTCHours() !== (hourCT + 6) % 24 || new Date(clock.now).getUTCMinutes() >= 5); };
  w.rows = (like = 'waiting:%') => w.db.raw.prepare('SELECT * FROM monitor_state WHERE check_id LIKE ?').all(like);
  w.row = (id) => w.db.raw.prepare('SELECT * FROM monitor_state WHERE check_id = ?').get(id);
  w.find = (re) => w.inbox.filter((p) => re.test(`${p.subject}\n${p.text}`));
  w.count = (re) => w.find(re).length;
  w.subjects = () => w.inbox.map((p) => p.subject);
  globalThis.fetch = w.fetch; ops._resetMemory();
  return w;
}
// A world where the first "alerts on" emails are out of the way.
export async function start(o) { const w = world(o); await w.tick(); await w.tick(); w.inbox.length = 0; w.tried = 0; w.siteCalls.length = 0; return w; }
let k = 0;
export const uniq = (s) => `${s} no${++k}x`;

export function runner(name) {
  const say = console.log; console.log = () => {}; console.warn = () => {}; console.error = () => {};
  let passed = 0; let failed = 0;
  return {
    test: async (title, fn) => { try { await fn(); passed++; say('PASS', title); } catch (e) { failed++; say('FAIL', title, '\n  ', String(e.message).split('\n').slice(0, 3).join(' ')); } },
    end: () => { say(`${name}: ${passed} passed, ${failed} failed`); if (failed) process.exitCode = 1; },
  };
}
export { ops };
