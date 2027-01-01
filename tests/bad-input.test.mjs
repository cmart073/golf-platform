// FL-90: values of the wrong kind get a plain "no", never a server error, and
// alerts keep to our own words.
//
// Every public address that takes something from a visitor is asked here
// through the real endpoints and the real gate (functions/_middleware.js),
// with a database that refuses the same things Cloudflare's does. The list
// of addresses comes from the folders, so a new one without a case fails.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { start, runner, uniq, clock } from './helpers/alert-world.mjs';
import { hashCode } from '../functions/_group_code.js';

const { test, end } = runner('bad-input');
const API = new URL('../functions/api/', import.meta.url);
const SITE = 'https://fairwayslive.com';
const CODE = 'ember-clover-candle-24';
const CODE_HASH = await hashCode(CODE);
const files = ['score', 'public', 'access'].flatMap((d) => readdirSync(new URL(`${d}/`, API), { recursive: true }).filter((f) => /\.js$/.test(f) && !/(^|\/)_/.test(f)).map((f) => `${d}/${f}`)).sort();
const routes = {};
for (const f of files) routes[f] = await import(new URL(f, API));

// One request through the gate, from its own network, with fresh limits.
async function ask(w, file, method, url, params, raw, { keepLimits = false, headers = {} } = {}) {
  if (!keepLimits) w.db.raw.exec("DELETE FROM rate_limits WHERE k NOT LIKE 'alert%'");
  const m = routes[file];
  const fn = m[`onRequest${method[0]}${method.slice(1).toLowerCase()}`];
  const request = new Request(`${SITE}${url}`, { method, headers: { 'Content-Type': 'application/json', Origin: SITE, 'CF-Connecting-IP': '203.0.113.9', ...headers }, ...(raw === undefined ? {} : { body: raw }) });
  const env = { ...w.siteEnv(), FREE_RETENTION_ENABLED: '1', ACCESS_TEAM_DOMAIN: 'team.example' };
  const ws = [];
  return w.site(request, async () => { const r = await fn({ request, env, params, waitUntil: (p) => ws.push(p), data: {} }); await Promise.all(ws); return r; });
}

// A world with a live round on every kind of link. Scorer link with every
// game on, a team link that scores per player, a team link, a roster link.
async function course() {
  const w = await start();
  const made = await ask(w, 'public/start-round.js', 'POST', '/api/public/start-round', {}, JSON.stringify({ player1: 'zz One', player2: 'zz Two', holes: 9, course: 'zz' }));
  const body = await made.json();
  assert.equal(made.status, 201, JSON.stringify(body));
  const match = body.scorer_url.split('/').pop();
  const q = (s, ...a) => w.db.raw.prepare(s).run(...a);
  const ev = w.db.raw.prepare('SELECT * FROM events WHERE scorer_token = ?').get(match);
  const teams = w.db.raw.prepare('SELECT id FROM teams WHERE event_id = ?').all(ev.id).map((t) => t.id);
  q('UPDATE organizations SET group_plan = ? WHERE id = ?', 'crew', ev.org_id);
  q('UPDATE events SET enabled_games_json = ?, balls_counted = 1, status = ? WHERE id = ?', JSON.stringify(['stroke_play', 'skins', 'nassau', 'wolf', 'bingo', 'bango', 'bongo', 'jeff_martin']), 'live', ev.id);
  q('UPDATE teams SET access_token = ?, roster_token = ?, players_json = ? WHERE id = ?', 'TeamLinkForTests000001', 'RosterLinkForTests00001', '["zz A","zz B"]', teams[0]);
  q('UPDATE teams SET players_json = ? WHERE id = ?', '["zz C","zz D"]', teams[1]);
  const org = w.db.raw.prepare('SELECT slug FROM organizations WHERE id = ?').get(ev.org_id).slug;
  return { w, ev, org, match, teams, q };
}

// [file, method, address, params, a good body, what a good one answers,
// what to set up before each request] for each way in.
function cases({ ev, org, match, teams: [a, b], q }) {
  const status = (s) => q('UPDATE events SET status = ?, locked_at = NULL WHERE id = ?', s, ev.id);
  const plan = (p) => q('UPDATE organizations SET group_plan = ? WHERE id = ?', p, ev.org_id);
  const live = () => { status('live'); plan('crew'); };
  const noScores = () => { for (const t of ['hole_scores', 'player_hole_scores', 'team_mulligans']) q(`DELETE FROM ${t}`); q('UPDATE teams SET locked_at = NULL'); };
  const oneRound = () => { q('DELETE FROM events WHERE org_id = ? AND id <> ?', ev.org_id, ev.id); };
  const allHoles = () => { live(); for (let h = 1; h <= 9; h++) q("INSERT OR REPLACE INTO hole_scores (id, team_id, hole_number, strokes, updated_at) VALUES (?, ?, ?, 4, '2027-01-01T00:00:00Z')", `x${h}`, a, h); q('UPDATE teams SET locked_at = NULL'); };
  const M = (name, body, wants = 200, prep = live, method = 'POST') => [`score/match/[scorerToken]/${name}.js`, method, `/api/score/match/${match}/${name}`, { scorerToken: match }, body, wants, prep];
  const T = (name, body, prep = () => { live(); noScores(); }) => [`score/[accessToken]/${name}.js`, 'POST', `/api/score/TeamLinkForTests000001/${name}`, { accessToken: 'TeamLinkForTests000001' }, body, 200, prep];
  const P = (name, body, wants, prep = live) => [`public/${name}.js`, 'POST', `/api/public/${name}`, {}, body, wants, prep];
  const now = clock.now;
  return [
    M('hole', { hole_number: 1, scores: [{ team_id: a, strokes: 4, typed_at: now }, { team_id: b, strokes: 5 }] }),
    M('wolf', { hole_number: 1, wolf_team_id: a, partner_team_id: b, typed_at: now }),
    M('bbb', { hole_number: 1, bingo: a, bango: b, bongo: a, typed_at: { bingo: now, bango: now } }),
    M('your-hole', { team_id: a, hole_number: 1, player_index: 0, typed_at: now }),
    M('mulligan', { team_id: a, player_index: 0, hole_number: 1, delta: 1, op_id: 'op_for_tests_1' }, 200, () => { live(); noScores(); }),
    M('press', { team_id: a, game_type: 'nassau_overall', hole_number: 1, op_id: 'op_for_tests_2' }),
    M('stroke-order', { order: Array.from({ length: ev.holes }, (_, i) => ({ hole_number: i + 1, hcp_index: ev.holes - i })) }, 200, live, 'PUT'),
    M('partners', { sides: null }, 200, live, 'PUT'),
    M('stakes', { values: { skins: 1 }, unit: '$' }, 200, live, 'PUT'),
    M('group-code', {}, 201),
    M('group', { players: [{ name: 'zz A', handicap: 1 }, { name: 'zz B' }], games: ['skins'], holes: 9, course: { name: 'zz', pars: [4, 4, 4, 4, 4, 4, 4, 4, 4] } }, 201, () => { live(); oneRound(); status('completed'); }),
    M('round', { action: 'set_time', start_time: '08:10' }, 200, () => { live(); status('draft'); }),
    M('round', { action: 'start' }, 200, () => { live(); status('draft'); }),
    M('round', { action: 'finish' }, 200, allHoles),
    M('round', { action: 'rematch', source_slug: ev.slug }, 201, () => { live(); oneRound(); status('completed'); }),
    M('round', { action: 'next_day', course: { name: 'zz', pars: [4, 4, 4, 4, 4, 4, 4, 4, 4] } }, 201, () => { oneRound(); plan('trip'); status('completed'); }),
    T('hole', { hole_number: 1, strokes: 4, typed_at: now }),
    T('players-hole', { hole_number: 1, strokes: [4, 5], typed_at: [now, now] }),
    T('your-hole', { hole_number: 1, player_index: 0, typed_at: now }),
    T('mulligan', { player_index: 0, hole_number: 1, delta: 1, op_id: 'op_for_tests_3' }),
    T('submit', {}, allHoles),
    P('view', { org, event: ev.slug, page: 'leaderboard' }, 204),
    P('group-login', { code: CODE }, 200, () => { live(); q('UPDATE organizations SET access_code_hash = ? WHERE id = ?', CODE_HASH, ev.org_id); }),
    P('group-start', { code: CODE, players: [{ name: 'zz A' }, { name: 'zz B' }], games: ['skins'], holes: 9, course: { name: 'zz', pars: [4, 4, 4, 4, 4, 4, 4, 4, 4] } }, 201, () => { live(); oneRound(); status('completed'); q('UPDATE organizations SET access_code_hash = ? WHERE id = ?', CODE_HASH, ev.org_id); }),
    P('client-error', { page: '/o/x', message: 'x', stack: 'y', key: 'z' }, 204),
    P('lead', { name: 'zz Pat', email: 'pat@club.example', phone: '1', organization: 'x', event_name: 'x', event_date: 'x', course: 'x', teams: 3, format: 'x', package: 'Crew', notes: 'x', nonprofit: true, ein: '12-3456789', ref: org, via: 'lb', website: '' }, 201, () => { q('DELETE FROM leads'); }),
    P('start-round', { player1: 'zz A', player2: 'zz B', players: ['zz A', 'zz B'], holes: 9, course: 'x', course_id: 'c1', pars: [4, 4, 4, 4, 4, 4, 4, 4, 4], group: 'zz', games: ['skins'], handicaps: [1, 2], date: '2027-01-09', start_time: '08:10', website: '' }, 201),
    P('start-round', { player1: 'zz A', player2: 'zz B', holes: 9, held_token: 'x', teams: [], team_size: 1 }, 410),
    ['public/roster/[token].js', 'PUT', '/api/public/roster/RosterLinkForTests00001', { token: 'RosterLinkForTests00001' }, { names: ['zz A'] }, 200, () => { live(); noScores(); status('draft'); q('UPDATE teams SET players_json = ? WHERE id = ?', '["zz A",""]', a); }],
    ['public/org/[orgSlug]/upgrade-request.js', 'POST', `/api/public/org/${org}/upgrade-request`, { orgSlug: org }, { name: 'zz Pat', email: 'pat@club.example', plan: 'league', note: 'x', token: match, website: '' }, 201, live],
    ['access/evaluate.js', 'POST', '/api/access/evaluate', {}, { token: 'x.y.z' }, 403, live],
  ];
}

const MARK = 'zz marked text at evil.example/page, 555 0100';
const deep = (n) => '['.repeat(n) + ']'.repeat(n);
const BAD = [MARK, `x' ${MARK}`, [MARK], [[MARK]], { a: MARK }, { toString: MARK, valueOf: MARK }, { toJSON: MARK, length: 3 }, `${MARK}\n    at ${MARK} (x.js:1:1)`, 'x'.repeat(3000), '\u0000', '%_'.repeat(40), '', null, true, -1, 1.5, 1e99, [], [1, 2], [null]];
const WHOLE = ['null', '5', 'true', '"text"', '[]', '[null]', JSON.stringify([MARK]), `{"a":"${MARK}`, '', deep(3000), deep(9000), `{"hole_number":${deep(3000)}}`];

// Every value at every place in a good body.
function* spoiled(v, put) {
  for (const b of BAD) yield put(b);
  if (v && typeof v === 'object') for (const k of Object.keys(v)) yield* spoiled(v[k], (x) => put(Array.isArray(v) ? v.map((y, i) => (String(i) === k ? x : y)) : { ...v, [k]: x }));
}

await test('every public address that reads a body is in this list', async () => {
  const c = await course();
  const have = new Set(cases(c).map((x) => `${x[0]} ${x[1]}`));
  const need = files.flatMap((f) => ['POST', 'PUT', 'PATCH', 'DELETE'].filter((m) => routes[f][`onRequest${m[0]}${m.slice(1).toLowerCase()}`]).map((m) => `${f} ${m}`));
  assert.deepEqual(need.filter((n) => !have.has(n)), []);
});

await test('score addresses read the body with readBody only', () => {
  for (const f of files.filter((x) => x.startsWith('score/'))) assert.doesNotMatch(readFileSync(new URL(f, API), 'utf8'), /request\.json\(/, f);
});

const c = await course();
const all = cases(c);
for (const [file, method, url, params, good, wants, prep] of all) {
  await test(`${method} ${file}${good.action ? ` (${good.action})` : ''}: wrong values are refused or ignored, never a server error`, async () => {
    const { w } = c;
    prep();
    const first = await ask(w, file, method, url, params, JSON.stringify(good));
    assert.equal(first.status, wants, `a good one answers ${first.status} ${(await first.text()).slice(0, 200)}`);
    const failed = new Map();
    for (const raw of [...WHOLE, ...[...spoiled(good, (x) => x)].map((x) => JSON.stringify(x) ?? 'null')]) {
      prep();
      const r = await ask(w, file, method, url, params, raw);
      if (r.status >= 500) failed.set(raw.slice(0, 110), r.status);
    }
    assert.equal(failed.size, 0, `${failed.size} server errors, like ${[...failed.keys()].slice(0, 2).join('  ')}`);
  });
}

await test('odd things in the address itself: never a server error', async () => {
  const { w } = c; const failed = [];
  const odd = [MARK, "x' OR 1", '%', '\u0000x', 'x'.repeat(5000), '%_'.repeat(200), '../..', '🏌️', '__proto__'];
  for (const f of files) {
    if (!routes[f].onRequestGet) continue;
    for (const o of odd) {
      const params = Object.fromEntries([...f.matchAll(/\[(\w+)\]/g)].map((m) => [m[1], o]));
      const url = `/api/${f.replace(/\.js$/, '').replace(/\[\w+\]/g, encodeURIComponent(o))}`;
      for (const qs of ['', ...['q', 'season', 'league', 'round', 'event', 'team', 'v'].map((k) => `?${k}=${encodeURIComponent(o)}`)]) {
        const r = await ask(w, f, 'GET', url + qs, params);
        if (r.status >= 500) failed.push(`${r.status} ${(url + qs).slice(0, 80)}`);
      }
    }
  }
  const org = { orgSlug: c.org }; const ev = { ...org, eventSlug: c.ev.slug };
  for (const o of odd) for (const [f, params, keys] of [['public/org/[orgSlug]/season.js', org, ['season', 'league', 'year', 'compare']], ['public/org/[orgSlug]/event/[eventSlug]/leaderboard.js', ev, ['round', 'day', 'v', 'team']], ['score/match/[scorerToken]/context.js', { scorerToken: c.match }, ['v']], ['score/[accessToken]/context.js', { accessToken: 'TeamLinkForTests000001' }, ['v']]]) for (const k of keys) {
    const r = await ask(w, f, 'GET', `/api/x?${k}=${encodeURIComponent(o)}`, params);
    if (r.status >= 500) failed.push(`${r.status} ${f}?${k}=${o.slice(0, 20)}`);
  }
  assert.deepEqual(failed, []);
});

await test('none of the values above are in an email or in a kept alert', async () => {
  const { w } = c; for (let i = 0; i < 3; i++) await w.tick();
  const kept = w.rows().filter((r) => !r.check_id.startsWith('waiting:site:browser:'));
  assert.deepEqual(kept.map((r) => r.last_detail), []);
  assert.deepEqual(w.subjects(), []);
  for (const r of w.rows()) assert.doesNotMatch(r.last_detail, /evil/);
});

await test('many wrong saves: refused, no email, and a real error right after still arrives', async () => {
  const { w, match, teams } = await course(); w.inbox.length = 0;
  for (const [name, body] of [['press', { game_type: 'skins', hole_number: 1 }], ['mulligan', { player_index: 0, hole_number: 1 }], ['your-hole', { player_index: 0, hole_number: 1 }]]) {
    for (let k = 0; k < 14; k++) {
      const r = await ask(w, `score/match/[scorerToken]/${name}.js`, 'POST', `/api/score/match/${match}/${name}`, { scorerToken: match }, JSON.stringify({ ...body, team_id: [`${k}\n\n${MARK}`] }));
      assert.equal(r.status, 400, name);
    }
  }
  const press = await ask(w, 'score/match/[scorerToken]/press.js', 'POST', `/api/score/match/${match}/press`, { scorerToken: match }, JSON.stringify({ team_id: teams[0], hole_number: 1, game_type: [MARK] }));
  assert.equal(press.status, 400);
  assert.deepEqual(w.subjects(), []);
  const real = uniq('real trouble'); await w.crash(real);
  assert.equal(w.count(new RegExp(real)), 1);
});

end();
