// One made-up site for the tests of a press that is sent twice (FL-102, FL-106):
// the real routes on an in-memory SQLite built from every migration. The answer
// of a call is its JSON with the status added.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { onRequestPost as startRound } from '../../functions/api/public/start-round.js';
import { onRequestPost as book } from '../../functions/api/public/lead.js';
import { newToken } from '../../functions/_shared.js';

const root = fileURLToPath(new URL('../..', import.meta.url));
let passed = 0;
export const count = () => `${passed} checks`;
export const t = async (name, fn) => { try { await fn(); passed += 1; console.log('PASS', name); } catch (e) { console.error(`FAIL ${name}`); throw e; } };

function d1() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  const dir = join(root, 'migrations');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) db.exec(readFileSync(join(dir, f), 'utf8'));
  const o = { raw: db, fail: null };
  // Every call waits a moment, like the real one, so two requests cross.
  const wait = async (sql) => { await new Promise((r) => setImmediate(r)); if (o.fail?.(sql)) throw new Error('D1_ERROR: storage reset'); };
  const go = (sql, args) => { const s = db.prepare(sql); return /^\s*SELECT|RETURNING/i.test(sql) ? { results: s.all(...args), meta: {} } : { results: [], meta: { changes: Number(s.run(...args).changes) } }; };
  const stmt = (sql, args = []) => ({
    sql, args, bind: (...a) => stmt(sql, a),
    async first() { await wait(sql); return db.prepare(sql).get(...args) ?? null; },
    async all() { await wait(sql); return go(sql, args); },
    async run() { await wait(sql); return go(sql, args); },
  });
  o.prepare = (sql) => stmt(sql);
  o.batch = async (list) => {
    await wait('batch');
    db.exec('BEGIN');
    try { const out = list.map((s) => { if (o.fail?.(s.sql)) throw new Error('D1_ERROR: storage reset'); return go(s.sql, s.args); }); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
  };
  return o;
}

let n = 0;
export const newIp = () => `203.0.${Math.floor(n / 250)}.${(n += 1) % 250}`;
export function world() {
  const DB = d1(); const mails = [];
  const env = { DB, MAIL_ENABLED: 'true', MAIL_WORKER: { async fetch(_, mail) { mails.push(mail.body); return new Response('{"ok":true}'); } } };
  const call = async (route, body, { ip = newIp(), params = {}, data = {} } = {}) => {
    const later = [];
    const res = await route({ request: new Request('https://fairwayslive.com/x', { method: 'POST', body: JSON.stringify(body), headers: { origin: 'https://fairwayslive.com', 'CF-Connecting-IP': ip } }), env, params, data, waitUntil: (p) => later.push(p) });
    const out = { ...(await res.json()), status: res.status };
    await Promise.all(later);
    return out;
  };
  const many = (sql, ...a) => Number(DB.raw.prepare(`SELECT COUNT(*) AS n FROM ${sql}`).get(...a).n);
  const rows = (sql, ...a) => DB.raw.prepare(sql).all(...a);
  return { DB, env, mails, call, many, rows, start: (b, o) => call(startRound, b, o), book: (b, o) => call(book, b, o) };
}
// A key like the phone makes (src/lib/pressKey.js).
export const key = () => newToken(40);
export const CREW = { package: 'Group: Crew', name: 'Mike', email: 'mike@example.test', organization: 'Tuesday Crew' };
export const TWO = { players: ['Mike', 'Dave'], holes: 9 };
export const same = (a, b) => { for (const k of ['scorer_url', 'leaderboard_url', 'season_url', 'group_code', 'group', 'plan', 'held_until']) assert.equal(b[k], a[k], k); assert.deepEqual(b.players, a.players); assert.deepEqual(b.teams, a.teams); };
