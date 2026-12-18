#!/usr/bin/env node
// FL-37: full-outing load test. Not part of npm test.
//
// Simulates outing day: N teams scoring (one hole every ~4 minutes each,
// plus their scorecard's leaderboard check every 60 s and a context load
// every 60 s), V viewers on phones polling the leaderboard every 5 s, and
// T clubhouse TVs polling the leaderboard every 5 s and sponsors every 5 min.
// Prints request counts, p50/p95/max response times, non-2xx by status, and
// the edge cache hit ratio (X-Board-Cache).
//
// Local run (safe, the default):
//   npm run build && npx wrangler pages dev dist --port 8788   (.dev.vars: ADMIN_AUTH_DISABLED=1)
//   node scripts/load-outing.mjs --setup --minutes 20
//
// --setup makes a throwaway "zz-load-" organization, course, live event and
// N teams through the admin API (local only, needs ADMIN_AUTH_DISABLED=1),
// and deletes nothing. Without --setup pass --org, --event and
// --score-tokens <file with one team scoring token per line>.
//
// Production: refused unless --i-have-ok is passed. A prod run writes real
// scores to the live database and sends ~15k requests, so it needs Chris's
// own OK and a throwaway test event first. --setup is never allowed off
// localhost.

import { readFileSync } from 'node:fs';

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next == null || next.startsWith('--')) out[key] = true;
    else { out[key] = next; i++; }
  }
  return out;
}

export function isLocalBase(base) {
  try {
    const h = new URL(base).hostname;
    return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
  } catch { return false; }
}

export function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[i];
}

const opt = args(process.argv.slice(2));
const BASE = String(opt.base || 'http://127.0.0.1:8788').replace(/\/$/, '');
const TEAMS = Number(opt.teams || 36);
const VIEWERS = Number(opt.viewers || 60);
const TVS = Number(opt.tv ?? 1);
const MINUTES = Number(opt.minutes || 20);
const HOLE_EVERY_MS = Number(opt['hole-every-sec'] || 240) * 1000;

const isMain = import.meta.url === `file://${process.argv[1]}`;


async function api(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${String(text).slice(0, 200)}`);
  return data;
}

async function setup() {
  const run = Date.now().toString(36);
  const holes = Array.from({ length: 18 }, (_, i) => ({ hole_number: i + 1, par: [4, 4, 3, 5, 4, 4, 3, 4, 5][i % 9] }));
  const org = await api('POST', '/api/admin/orgs', { name: `zz-load ${run}`, slug: `zz-load-${run}` });
  const course = await api('POST', `/api/admin/orgs/${org.id}/courses`, { name: `zz-load course ${run}`, holes, pars: holes.map((h) => h.par), force_new: true });
  const ev = await api('POST', `/api/admin/orgs/${org.id}/events`, {
    name: `zz-load outing ${run}`, slug: `zz-load-${run}`, holes: 18,
    course_id: course.id || course.course?.id, enabled_games: ['stroke_play'],
  });
  const rows = Array.from({ length: TEAMS }, (_, i) => `Team ${i + 1}, Player A${i + 1}, Player B${i + 1}`).join('\n');
  const bulk = await api('POST', `/api/admin/events/${ev.id}/teams/bulk`, { rows });
  const teams = bulk.teams || bulk.created || bulk;
  await api('POST', `/api/admin/events/${ev.id}/leaderboard-visibility`, { visible: true });
  await api('POST', `/api/admin/events/${ev.id}/status`, { status: 'live' });
  return { org: org.slug, event: ev.slug || `zz-load-${run}`, tokens: teams.map((t) => t.access_token) };
}

function makeStats() {
  return { count: 0, times: [], status: {}, cache: {}, errors: 0 };
}

async function timed(stats, method, path, body) {
  const t0 = performance.now();
  try {
    const res = await fetch(BASE + path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    await res.arrayBuffer();
    const ms = performance.now() - t0;
    stats.count++;
    stats.times.push(ms);
    if (res.status < 200 || res.status >= 300) stats.status[res.status] = (stats.status[res.status] || 0) + 1;
    const c = res.headers.get('x-board-cache');
    if (c) stats.cache[c] = (stats.cache[c] || 0) + 1;
  } catch (e) {
    stats.count++;
    stats.errors++;
  }
}

// Never sleeps past the end of the run.
const sleepUntil = (ms, stopAt) => new Promise((r) => setTimeout(r, Math.max(0, Math.min(ms, stopAt - Date.now()))));

function every(ms, jitterMs, fn, stopAt) {
  return (async () => {
    await sleepUntil(Math.random() * jitterMs, stopAt);
    while (Date.now() < stopAt) {
      const started = Date.now();
      await fn();
      await sleepUntil(ms - (Date.now() - started), stopAt);
    }
  })();
}

function summary(name, s) {
  const t = [...s.times].sort((a, b) => a - b);
  const hits = s.cache.hit || 0;
  const misses = s.cache.miss || 0;
  const ratio = hits + misses ? `${Math.round((100 * hits) / (hits + misses))}%` : '-';
  const bad = Object.entries(s.status).map(([k, v]) => `${k}:${v}`).join(' ') || 'none';
  return `${name.padEnd(12)} ${String(s.count).padStart(7)} ${percentile(t, 50).toFixed(0).padStart(6)} ${percentile(t, 95).toFixed(0).padStart(6)} ${(t[t.length - 1] || 0).toFixed(0).padStart(7)}  ${ratio.padStart(6)}  ${misses.toString().padStart(6)}  ${bad}${s.errors ? ` neterr:${s.errors}` : ''}`;
}

async function main() {
  let org = opt.org;
  let event = opt.event;
  let tokens = [];
  if (opt.setup) {
    console.log(`Setting up a throwaway ${TEAMS}-team live event on ${BASE} ...`);
    ({ org, event, tokens } = await setup());
  } else {
    if (!org || !event || !opt['score-tokens']) {
      console.error('Pass --setup (local), or --org, --event and --score-tokens <file>.');
      process.exit(2);
    }
    tokens = readFileSync(opt['score-tokens'], 'utf8').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, TEAMS);
  }
  const lb = `/api/public/org/${org}/event/${event}/leaderboard`;
  const sp = `/api/public/org/${org}/event/${event}/sponsors`;
  const stopAt = Date.now() + MINUTES * 60 * 1000;
  const stats = { leaderboard: makeStats(), sponsors: makeStats(), context: makeStats(), hole: makeStats() };

  console.log(`Load: ${tokens.length} teams, ${VIEWERS} viewers, ${TVS} TV(s), ${MINUTES} min against ${lb}`);
  const jobs = [];
  for (let v = 0; v < VIEWERS; v++) jobs.push(every(5000, 5000, () => timed(stats.leaderboard, 'GET', `${lb}?v=${v}`), stopAt));
  for (let t = 0; t < TVS; t++) {
    jobs.push(every(5000, 5000, () => timed(stats.leaderboard, 'GET', lb), stopAt));
    jobs.push(every(300000, 5000, () => timed(stats.sponsors, 'GET', sp), stopAt));
  }
  tokens.forEach((tok, i) => {
    let hole = (i % 18) + 1; // shotgun start: each team starts on its own hole
    let played = 0;
    jobs.push(every(HOLE_EVERY_MS, HOLE_EVERY_MS, async () => {
      if (played >= 18) return;
      await timed(stats.hole, 'POST', `/api/score/${tok}/hole`, { hole_number: hole, strokes: 3 + Math.floor(Math.random() * 3) });
      hole = (hole % 18) + 1;
      played++;
    }, stopAt));
    jobs.push(every(60000, 60000, () => timed(stats.context, 'GET', `/api/score/${tok}/context`), stopAt));
    jobs.push(every(60000, 60000, () => timed(stats.leaderboard, 'GET', lb), stopAt));
  });

  const ticker = setInterval(() => {
    const left = Math.max(0, Math.round((stopAt - Date.now()) / 1000));
    console.log(`  ... ${left}s left, ${Object.values(stats).reduce((n, s) => n + s.count, 0)} requests so far`);
  }, 60000);
  await Promise.all(jobs);
  clearInterval(ticker);

  const total = Object.values(stats).reduce((n, s) => n + s.count, 0);
  console.log('');
  console.log(`route          count    p50    p95     max   hit%  misses  non-2xx`);
  for (const [name, s] of Object.entries(stats)) console.log(summary(name, s));
  console.log('');
  console.log(`Total requests: ${total} in ${MINUTES} min (${(total / (MINUTES * 60)).toFixed(1)}/s).`);
  console.log(`Leaderboard builds (cache misses, each one board read from D1): ${stats.leaderboard.cache.miss || 0}.`);
  console.log(`Event: ${org}/${event} (throwaway; delete it from the admin when done).`);
}

if (isMain) {
  if (!isLocalBase(BASE) && !opt['i-have-ok']) {
    console.error(`Refusing to load-test ${BASE}: not localhost. A production run writes real scores and needs Chris's OK; pass --i-have-ok only after he gives it.`);
    process.exit(2);
  }
  if (opt.setup && !isLocalBase(BASE)) {
    console.error('--setup only runs against localhost.');
    process.exit(2);
  }
  await main();
}
