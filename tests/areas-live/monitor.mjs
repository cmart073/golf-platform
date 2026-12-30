// The old and the new outage monitor, at every release step, against the
// answers the stand-in gives. Which would send Chris an email?
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { control, send } from './client.mjs';
const mods = { new: await import('../../workers/fairways-ops/worker.js'), old: await import(pathToFileURL('/tmp/areas-sim/old/workers/fairways-ops/worker.js')) };
const d1 = (db) => ({ prepare: (sql) => { const mk = (a = []) => ({ bind: (...b) => mk(b), first: async () => db.prepare(sql).get(...a) ?? null, all: async () => ({ results: db.prepare(sql).all(...a) }), run: async () => { const r = db.prepare(sql).run(...a); return { meta: { changes: Number(r.changes) } }; } }); return mk(); }, batch: async (l) => Promise.all(l.map((x) => x.run())) });
const fetcher = async (url, init = {}) => {
  const u = new URL(url); const r = await send(init.method || 'GET', u.hostname, u.pathname + u.search, { headers: init.headers || {} });
  return new Response([204, 301, 302, 304].includes(r.status) ? null : r.text, { status: r.status, headers: Object.fromEntries(Object.entries(r.headers).filter(([k]) => !/encoding|length|connection/.test(k)).map(([k, v]) => [k, String(v)])) });
};
let t = Date.parse('2026-12-30T12:00:00Z');
for (const which of ['old', 'new']) {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync('migrations').sort()) { try { db.exec(readFileSync(`migrations/${f}`, 'utf8')); } catch { /* order quirks don't matter here */ } }
  const sent = []; const env = { DB: d1(db), SITE: 'https://fairwayslive.com', MONITOR_BOARD: '', MAIL_WORKER: { fetch: async (u, i) => { const raw = String(i?.body ?? await new Response(u.body).text()); sent.push(/Subject: (.*)/i.exec(raw)?.[1] || raw.slice(0, 80)); return new Response('ok'); } } };
  for (const step of ['before', 'domain', 'ownerapp', 'manageapp', 'live', 'after', 'undo', 'noaccess']) {
    await control(`/?step=${step}`); sent.length = 0; let out;
    for (let i = 0; i < 3; i++) { t += 300000; out = await mods[which].runChecks(env, { fetcher, nowIso: new Date(t).toISOString() }); }
    console.log(which.padEnd(4), step.padEnd(10), Object.entries(out).filter(([k]) => /home|admin|manage|owner/.test(k)).map(([k, v]) => `${k}=${v.state.status}`).join(' ').padEnd(46), sent.join(' | '));
  }
}
await control('/?step=live');
