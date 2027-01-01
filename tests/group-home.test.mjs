// FL-101: the group's own page and "start a round", on the real routes and an
// in-memory SQLite built from every migration. Who may open it, what it shows,
// and that a start can't go past the plan, make two rounds from two taps, or
// touch another group.
// Run: node tests/group-home.test.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const root = fileURLToPath(new URL('..', import.meta.url));
const group = await import('../functions/api/score/match/[scorerToken]/group.js');
const first = await import('../functions/api/public/group-start.js');
const login = await import('../functions/api/public/group-login.js');
const control = await import('../functions/api/score/match/[scorerToken]/round.js');
const hole = await import('../functions/api/score/match/[scorerToken]/hole.js');
const teamHole = await import('../functions/api/score/[accessToken]/hole.js');
const playersHole = await import('../functions/api/score/[accessToken]/players-hole.js');
const { hashCode } = await import('../functions/_group_code.js');
const { createGroupRound, todayCT } = await import('../functions/_free_start.js');

let passed = 0;
const t = async (name, fn) => { try { await fn(); passed += 1; console.log('PASS', name); } catch (e) { console.error(`FAIL ${name}`); throw e; } };

function d1() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  const dir = join(root, 'migrations');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) db.exec(readFileSync(join(dir, f), 'utf8'));
  const stmt = (sql, args = []) => ({
    bind(...a) { return stmt(sql, a); },
    async first() { return db.prepare(sql).get(...args) ?? null; },
    async all() { return { results: db.prepare(sql).all(...args) }; },
    async run() { return { meta: db.prepare(sql).run(...args) }; },
    _go() { const s = db.prepare(sql); return /^\s*SELECT/i.test(sql) ? { results: s.all(...args) } : { results: [], meta: s.run(...args) }; },
  });
  return { raw: db, prepare: (sql) => stmt(sql), async batch(list) { db.exec('BEGIN'); try { const out = list.map((s) => s._go()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
}

const PARS = [4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5, 4];
async function world(plan = 'crew') {
  const DB = d1();
  const org = (id, p) => DB.raw.prepare('INSERT INTO organizations (id, slug, name, group_plan, season_tracking, access_code_hash) VALUES (?, ?, ?, ?, 1, ?)');
  org().run('o1', 'dozen', 'Thursday Dozen', plan, await hashCode('maple-birdie-river-47'));
  org().run('o2', 'other', 'Other group', 'crew', await hashCode('oak-eagle-stone-12'));
  DB.raw.exec("INSERT INTO courses (id, org_id, name) VALUES ('c1', 'o1', 'Willow Bend'), ('c2', 'o2', 'Their course')");
  for (const c of ['c1', 'c2']) PARS.forEach((p, i) => DB.raw.prepare('INSERT INTO course_holes (id, course_id, hole_number, par, hcp_index) VALUES (?, ?, ?, ?, ?)').run(`${c}h${i}`, c, i + 1, p, ((i * 7) % 18) + 1));
  DB.raw.exec("INSERT INTO seasons (id, org_id, name, starts_on, ends_on, is_public) VALUES ('s1', 'o1', '2026-27', '2020-01-01', '2099-12-31', 1)");
  let n = 0;
  const round = async (names, { games = ['skins', 'stroke_play'], status = 'completed', scores = null, orgId = 'o1', courseId = 'c1', holes = 18 } = {}) => {
    const r = await createGroupRound(DB, { orgId, courseId, entries: names.map((x) => (typeof x === 'string' ? { team_name: x, players: [x], handicap_strokes: 0 } : x)), holes, pars: PARS.slice(0, holes), games });
    n += 1; // each one a day later than the one before, all in the past
    const past = status === 'completed'; const at = new Date(Date.now() - (past ? (30 - n) * 86400000 : 7200000 - n * 1000)); // what isn't finished was made two hours ago
    DB.raw.prepare('UPDATE events SET status = ?, created_at = ?, date = ? WHERE id = ?').run(status, at.toISOString(), past ? `2026-11-${String(n).padStart(2, '0')}` : todayCT(), r.eventId);
    const teams = DB.raw.prepare('SELECT id, team_name FROM teams WHERE event_id = ?').all(r.eventId);
    for (const [name, list] of Object.entries(scores || {})) list.forEach((v, i) => DB.raw.prepare('INSERT INTO hole_scores (id, team_id, hole_number, strokes, updated_at) VALUES (?, ?, ?, ?, ?)').run(`s${r.eventId}${name}${i}`, teams.find((x) => x.team_name === name).id, i + 1, v, 'x'));
    return r;
  };
  const req = (body, headers = {}) => new Request('https://fairwayslive.com/x', { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { origin: 'https://fairwayslive.com', 'CF-Connecting-IP': '198.51.100.7', ...headers } });
  const say = async (res) => ({ status: res.status, ...(await res.json()) });
  return {
    DB, round,
    home: async (token) => say(await group.onRequestGet({ env: { DB }, params: { scorerToken: token }, request: req() })),
    start: async (token, body, h) => say(await group.onRequestPost({ env: { DB }, params: { scorerToken: token }, request: req(body, h) })),
    first: async (body) => say(await first.onRequestPost({ env: { DB }, params: {}, request: req(body) })),
    login: async (code) => say(await login.onRequestPost({ env: { DB }, params: {}, request: req({ code }) })),
    event: (url) => DB.raw.prepare('SELECT * FROM events WHERE scorer_token = ?').get(url.split('/').pop()),
    round_: async (token, action) => say(await control.onRequestPost({ env: { DB }, params: { scorerToken: token }, request: req({ action }) })),
    score: async (token, h, strokes) => { const ts = DB.raw.prepare('SELECT t.id FROM teams t JOIN events e ON e.id = t.event_id WHERE e.scorer_token = ? ORDER BY t.rowid').all(token); return say(await hole.onRequestPost({ env: { DB }, params: { scorerToken: token }, waitUntil() {}, request: req({ hole_number: h, scores: strokes.map((v, i) => ({ team_id: ts[i].id, strokes: v })) }) })); },
    age: (token, days, date) => DB.raw.prepare('UPDATE events SET created_at = ?, date = ? WHERE scorer_token = ?').run(new Date(Date.now() - days * 86400000).toISOString(), date === undefined ? todayCT(new Date(Date.now() - days * 86400000)) : date, token),
    teams: (id) => DB.raw.prepare('SELECT * FROM teams WHERE event_id = ? ORDER BY rowid').all(id),
    rounds: (o = 'o1') => DB.raw.prepare('SELECT COUNT(*) AS n FROM events WHERE org_id = ?').get(o).n,
  };
}
const FOUR = ['Mike', 'Dave', 'Tom', 'Joe'];
const all = (v) => Array(18).fill(v);

await t('the page: the round on now, who won before, the season, and the regulars with the last line-up picked', async () => {
  const w = await world();
  await w.round(['Mike', 'Dave', 'Cal'], { scores: { Mike: all(5), Dave: all(4), Cal: all(6) } });
  const last = await w.round(FOUR, { scores: { Mike: all(4), Dave: all(5), Tom: all(6), Joe: all(6) }, games: ['stroke_play'] });
  let h = await w.home(last.scorerToken);
  assert.equal(h.status, 200); assert.deepEqual(h.on, []);
  assert.deepEqual(h.past.map((r) => r.winners), [['Mike'], ['Dave']]);
  assert.equal(h.past[0].course, 'Willow Bend');
  assert.deepEqual(h.season.top.slice(0, 2).map((p) => [p.name, p.points]).sort(), [['Dave', 4], ['Mike', 4]]);
  assert.deepEqual(h.start.people.map((p) => [p.name, p.here]), [['Dave', true], ['Joe', true], ['Mike', true], ['Tom', true], ['Cal', false]]);
  assert.deepEqual(h.start.games, ['stroke_play']); assert.equal(h.start.course_id, 'c1');
  assert.deepEqual(h.start.courses, [{ id: 'c1', name: 'Willow Bend', holes: 18, par: 72 }], "only this group's courses");

  const on = await w.round(FOUR, { status: 'live', scores: { Mike: [3, 3] } });
  h = await w.home(last.scorerToken); // an older round's link opens the same page
  assert.equal(h.on[0].scorer_url, `/match/${on.scorerToken}`); assert.equal(h.on[0].status, 'live');
  assert.deepEqual(h.on[0].teams.find((x) => x.name === 'Mike').scores, { 1: 3, 2: 3 });
  assert.equal(h.key, `/match/${on.scorerToken}`);
  assert.equal((await w.login('Maple Birdie River 47')).scorer_url, h.on[0].scorer_url, '/login opens the same round');
});

await t('two rounds on at once: both are listed, the one the link belongs to first, and it stays the phone\'s own', async () => {
  const w = await world();
  const a = await w.round(['Mike', 'Dave'], { status: 'live' }); const b = await w.round(['Tom', 'Joe'], { status: 'live' }); const old = await w.round(['Mike', 'Tom'], { scores: { Mike: all(4), Tom: all(5) } });
  for (const [mine, other] of [[a, b], [b, a]]) {
    const h = await w.home(mine.scorerToken);
    assert.deepEqual(h.on.map((r) => r.scorer_url), [`/match/${mine.scorerToken}`, `/match/${other.scorerToken}`]); assert.equal(h.key, `/match/${mine.scorerToken}`);
    assert.deepEqual(h.on[0].teams.map((x) => x.name), mine === a ? ['Dave', 'Mike'] : ['Joe', 'Tom']); assert.ok(h.on.every((r) => r.status === 'live'));
  }
  const h = await w.home(old.scorerToken); assert.deepEqual(h.on.map((r) => r.scorer_url), [`/match/${b.scorerToken}`, `/match/${a.scorerToken}`], 'an old link: the newest first');
  w.DB.raw.exec("UPDATE events SET status = 'draft' WHERE status = 'live'"); const d = await w.home(a.scorerToken); assert.deepEqual(d.on.map((r) => r.scorer_url), [`/match/${a.scorerToken}`], 'two waiting: the one the link belongs to');
});
// What a round that never got a score does to the group's page (Review Guy's find).
const say2 = async (r) => (await r).status;
const tok = (r) => (r.scorerToken || r.scorer_url.split('/').pop());
await t('a round started by mistake and never scored is not "on" a week later: not on the page, not from the code, not from its own link', async () => {
  const w = await world(); const last = await w.round(FOUR, { scores: { Mike: all(4), Dave: all(5), Tom: all(6), Joe: all(6) } });
  const wrong = tok(await w.start(last.scorerToken, { players: FOUR, games: ['wolf'] })); const right = tok(await w.start(last.scorerToken, { players: FOUR, games: ['skins'] })); assert.notEqual(wrong, right);
  assert.deepEqual((await w.home(right)).on.map(tok), [right, wrong], 'today both are there');
  for (let h = 1; h <= 18; h++) assert.equal((await w.score(right, h, [4, 5, 5, 5])).status, 200);
  assert.deepEqual((await w.home(right)).on.map(tok), [right, wrong], 'while they play, both are there');
  assert.equal((await w.round_(right, 'finish')).status, 'completed');
  // Finished: the wrong one steps aside at once, for the code and every link (Test Guy's S15).
  for (const x of [right, last.scorerToken, wrong]) { const h = await w.home(x); assert.deepEqual(h.on, []); assert.deepEqual(h.aside.map(tok), [wrong]); assert.equal(tok({ scorer_url: h.key }), right); assert.ok(h.start); assert.ok(!h.start.games.includes('wolf')); }
  assert.equal(tok(await w.login('maple-birdie-river-47')), right);
  for (const [x, d] of [[wrong, 7.001], [right, 7]]) w.age(x, d);
  for (const x of [right, last.scorerToken, wrong]) { const h = await w.home(x); assert.deepEqual([h.on, h.aside], [[], []], x === wrong ? 'its own link' : ''); assert.equal(tok({ scorer_url: h.key }), right); assert.ok(h.start); assert.equal(h.past.length, 2); }
  assert.equal(tok(await w.login('maple-birdie-river-47')), right);
  // Nothing is lost: a score that comes in late brings it back.
  assert.equal((await w.score(wrong, 1, [4])).status, 200); assert.deepEqual((await w.home(right)).on.map(tok), [wrong]);
});
await t('what stays on although nobody scored on it: one made days ahead, the other four\'s, one with a day to come, a trip\'s day', async () => {
  const w = await world(); const last = await w.round(FOUR); const live = tok(await w.round(FOUR, { status: 'live' })); const on = async () => (await w.home(last.scorerToken)).on.map(tok);
  const at = (d) => todayCT(new Date(Date.now() + d * 86400000));
  for (const [days, date, yes] of [[0.1, at(0), true], [2, at(-2), true], [7, at(-7), true], [13, at(-13), true], [15, at(-15), false], [15, at(2), true], [15, at(0), true], [0.5, at(-20), true], [15, null, false], [3, null, true]]) { w.age(live, days, date); assert.deepEqual(await on(), yes ? [live] : [], `made ${days} days ago for ${date}`); }
  // Made on Thursday for Saturday, two fours: the first four's scores say nothing about the other four's round.
  w.age(live, 2); const other = tok(await w.round(['Cal', 'Dee', 'Ray', 'Lou'], { status: 'live' })); w.age(other, 1.9); assert.equal((await w.score(other, 1, [4])).status, 200); assert.deepEqual((await on()).sort(), [live, other].sort());
  // Somebody on it has scored on a later one, so this one was a mistake; not while its own day is still to come.
  const later = tok(await w.round(['Sam', 'JOE '], { status: 'live' })); w.age(later, 1.8); assert.equal((await w.score(later, 1, [4])).status, 200); assert.deepEqual((await on()).sort(), [other, later].sort()); w.age(live, 2, at(1)); assert.equal((await on()).length, 3); w.age(live, 0.5, at(-1)); assert.equal((await on()).length, 3, 'made today');
  w.age(live, 1.5); assert.equal((await on()).length, 3, 'made after the one they scored on');
  assert.equal((await w.score(live, 1, [4])).status, 200); w.age(live, 40); assert.equal((await on()).length, 3, 'it has a score, so it can be finished from its card');
  const x = await world('trip'); const day = tok(await x.round(FOUR, { status: 'live' })); x.age(day, 20); assert.deepEqual((await x.home(day)).on.map(tok), [day], 'a rained out day is played later');
});
await t('what steps aside: only a round with nobody\'s score, when somebody on it finished a later one; it comes back with a score, and never when its day is still to come', async () => {
  const w = await world(); const last = await w.round(FOUR); const early = tok(await w.round(FOUR, { status: 'live' })); w.age(early, 2, todayCT(new Date(Date.now() - 86400000 / 2)));
  const at = (d) => todayCT(new Date(Date.now() + d * 86400000)); const both = async () => { const h = await w.home(last.scorerToken); return [h.on.map(tok), h.aside.map(tok)]; };
  const other = tok(await w.round(['Cal', 'Dee', 'Ray', 'Lou'], { status: 'live' })); assert.equal((await w.score(other, 1, [4])).status, 200); assert.equal((await w.round_(other, 'finish')).status, 'completed'); w.age(early, 0.5, at(0)); w.age(other, 0.1, at(0));
  assert.deepEqual(await both(), [[early], []], "the other four's round says nothing about ours");
  const ours = tok(await w.round(['Sam', 'JOE '], { status: 'live' })); w.age(ours, 0.05, at(0)); assert.equal((await w.score(ours, 1, [4])).status, 200); assert.deepEqual((await both())[1], [], 'not finished yet');
  assert.equal((await w.round_(ours, 'finish')).status, 'completed'); assert.deepEqual(await both(), [[], [early]]);
  w.age(early, 0.5, at(2)); assert.deepEqual(await both(), [[early], []], 'Saturday is still to come'); w.age(early, 0.01, at(0)); assert.deepEqual(await both(), [[early], []], 'made after the one they finished');
  w.age(early, 0.5, at(0)); w.DB.raw.prepare("UPDATE events SET status = 'draft', date = NULL WHERE scorer_token = ?").run(early); assert.deepEqual(await both(), [[early], []], 'waiting, no day set'); w.DB.raw.prepare("UPDATE events SET status = 'live', date = ? WHERE scorer_token = ?").run(at(0), early);
  assert.equal((await w.score(early, 1, [4])).status, 200); assert.deepEqual(await both(), [[early], []], 'a score brings it back'); w.DB.raw.exec('DELETE FROM hole_scores WHERE strokes = 4 AND team_id IN (SELECT t.id FROM teams t JOIN events e ON e.id = t.event_id WHERE e.scorer_token = \'' + early + '\')');
  assert.deepEqual((await both())[1], [early]); assert.equal((await w.round_(early, 'take_off')).status, 'completed'); assert.deepEqual(await both(), [[], []]);
  const x = await world('trip'); const day = tok(await x.round(FOUR, { status: 'live' })); const next = tok(await x.round(FOUR, { status: 'live' })); x.age(next, 0.01, at(0)); assert.equal((await x.score(next, 1, [4])).status, 200); await x.round_(next, 'finish'); assert.deepEqual((await x.home(day)).on.map(tok), [day], 'a trip day');
});
await t('"take it off": only a live round nobody scored on, only from its main link; it is kept, counts nowhere and fills in nothing', async () => {
  const w = await world(); const last = await w.round(FOUR, { scores: { Mike: all(4), Dave: all(5), Tom: all(6), Joe: all(6) }, games: ['stroke_play'] });
  const wrong = tok(await w.start(last.scorerToken, { players: ['Zed', 'Yan'], games: ['match_play'] })); const id = w.event(wrong).id;
  w.DB.raw.prepare("INSERT INTO play_groups (id, event_id, label, sort, scorer_token, created_at) VALUES ('g1', ?, 'Group 1', 0, 'GROUPLINK', 'x')").run(id);
  assert.equal((await w.round_('GROUPLINK', 'take_off')).status, 403); assert.equal((await w.round_('nothere', 'take_off')).status, 404);
  assert.equal((await w.score(wrong, 1, [4, 4])).status, 200); let r = await w.round_(wrong, 'take_off'); assert.match(r.error, /has a score/); assert.equal(w.event(wrong).status, 'live');
  w.DB.raw.exec("DELETE FROM hole_scores WHERE team_id IN (SELECT id FROM teams WHERE event_id = '" + id + "')");
  assert.match((await w.round_(wrong, 'finish')).error, /at least one hole/);
  r = await w.round_(wrong, 'take_off'); assert.equal(r.status, 'completed'); assert.equal((await w.round_(wrong, 'take_off')).status, 'completed', 'twice is once');
  const h = await w.home(wrong); assert.deepEqual(h.on, []); assert.equal(h.past.length, 1); assert.equal(tok({ scorer_url: h.key }), last.scorerToken);
  assert.deepEqual(h.start.games, ['stroke_play']); assert.deepEqual(h.start.people.filter((p) => p.here).map((p) => p.name).sort(), [...FOUR].sort(), 'the last round they played fills in the next');
  assert.ok(h.start.people.some((p) => p.name === 'Zed')); assert.equal(tok(await w.login('maple-birdie-river-47')), last.scorerToken);
  assert.equal(w.teams(id).length, 2, 'nothing is deleted'); assert.match(w.DB.raw.prepare("SELECT reason FROM audit_log WHERE event_id = ? ORDER BY rowid DESC").get(id).reason, /nothing was scored/i);
  const done = last.scorerToken; assert.match((await w.round_(done, 'take_off')).error, /has a score/);
  const o = await world('outing'); const ev = await o.round(FOUR, { status: 'live' }); assert.equal((await o.round_(ev.scorerToken, 'take_off')).status, 403);
  const x = await world('trip'); const day = await x.round(FOUR, { status: 'live' }); assert.equal((await x.round_(day.scorerToken, 'take_off')).status, 403);
});
// Test Guy's two gaps. Best ball: a team score needs two players, so the first
// score typed is only in player_hole_scores.
await t('best ball: one player\'s score is a score: the round can\'t be taken off, isn\'t offered, and doesn\'t step aside; cleared, it can go', async () => {
  const w = await world(); const last = await w.round(FOUR); const r = await w.round([{ team_name: 'Oak', players: FOUR, handicap_strokes: 0 }], { status: 'live', games: ['stroke_play'] }); const token = tok(r); const id = w.event(token).id;
  w.DB.raw.prepare('UPDATE events SET balls_counted = 2 WHERE id = ?').run(id); const link = w.teams(id)[0].access_token;
  const put = (strokes) => say2(playersHole.onRequestPost({ env: { DB: w.DB }, params: { accessToken: link }, request: new Request('https://fairwayslive.com/x', { method: 'POST', body: JSON.stringify({ hole_number: 1, strokes }) }) }));
  assert.equal((await w.home(token)).on[0].scored, false); assert.equal(await put([4, null, null, null]), 200); assert.equal(w.DB.raw.prepare('SELECT COUNT(*) AS n FROM hole_scores WHERE team_id = ?').get(w.teams(id)[0].id).n, 0);
  let x = await w.round_(token, 'take_off'); assert.equal(x.status, 409); assert.match(x.error, /player has a score/i); assert.equal(w.event(token).status, 'live');
  const h = await w.home(last.scorerToken); assert.deepEqual(h.on.map(tok), [token]); assert.equal(h.on[0].scored, true);
  // Somebody on it finished a later one: with a score on it, it stays on top.
  const later = tok(await w.round(['Mike', 'Dave'], { status: 'live' })); w.age(token, 2); assert.equal((await w.score(later, 1, [4, 5])).status, 200); assert.equal((await w.round_(later, 'finish')).status, 'completed'); assert.deepEqual((await w.home(last.scorerToken)).on.map(tok), [token]);
  assert.equal(await put([null, null, null, null]), 200); x = await w.round_(token, 'take_off'); assert.equal(x.status, 'completed');
});
await t('a score in the same instant as the round closes: it is on the round before it closes, or it is refused and stays on the phone, never in between', async () => {
  for (const close of ['take_off', 'finish']) for (const from of ['main', 'team', 'player']) {
    const w = await world(); const ball = from === 'player'; const r = await w.round(ball ? [{ team_name: 'Oak', players: FOUR, handicap_strokes: 0 }] : ['Mike', 'Dave'], { status: 'live', games: ['stroke_play'] }); const token = tok(r); const ev = w.event(token); const team = w.teams(ev.id)[0];
    if (ball) w.DB.raw.prepare('UPDATE events SET balls_counted = 1 WHERE id = ?').run(ev.id);
    if (close === 'finish') assert.equal((await w.score(token, 2, [4])).status, 200);
    const all_ = () => w.DB.raw.prepare('SELECT (SELECT COUNT(*) FROM hole_scores) AS h, (SELECT COUNT(*) FROM player_hole_scores) AS p, (SELECT COUNT(*) FROM score_stamps) AS s, (SELECT COUNT(*) FROM audit_log WHERE entity_type LIKE \'%score%\') AS a').get();
    // The score has read "live", and the round closes before it is written.
    let closed = null; const before = all_();
    const DB = { ...w.DB, async batch(list) { if (!closed) closed = await w.round_(token, close); return w.DB.batch(list); } };
    const body = from === 'main' ? { hole_number: 1, scores: [{ team_id: team.id, strokes: 4 }] } : from === 'team' ? { hole_number: 1, strokes: 4 } : { hole_number: 1, strokes: [4, 5, null, null] };
    const res = await (from === 'main' ? hole : from === 'team' ? teamHole : playersHole).onRequestPost({ env: { DB }, params: from === 'main' ? { scorerToken: token } : { accessToken: team.access_token }, request: new Request('https://fairwayslive.com/x', { method: 'POST', body: JSON.stringify(body) }) });
    const name = `${close}, ${from}`; assert.equal(closed.status, 'completed', name); assert.equal(res.status, 403, name); assert.match((await res.json()).error, /locked/, name); assert.deepEqual(all_(), before, `${name}: nothing half written`);
    // Opened again, the same save goes in.
    w.DB.raw.prepare("UPDATE events SET status = 'live', locked_at = NULL WHERE id = ?").run(ev.id); if (from === 'main') { assert.equal((await w.score(token, 1, [4])).status, 200); assert.equal(all_().h, before.h + 1); }
  }
});
await t('an old round the organizer never opened is not "up next" for good', async () => {
  const w = await world(); const last = await w.round(FOUR, { scores: { Mike: all(4), Dave: all(5) } }); const d = tok(await w.round(FOUR, { status: 'draft' }));
  assert.deepEqual((await w.home(last.scorerToken)).on.map(tok), [d]); w.age(d, 9); assert.equal((await w.home(last.scorerToken)).on.length, 1); w.age(d, 15); const h = await w.home(last.scorerToken); assert.deepEqual(h.on, []); assert.ok(h.start); assert.equal(tok({ scorer_url: h.key }), last.scorerToken);
  w.age(d, 15, null); assert.deepEqual((await w.home(last.scorerToken)).on.map(tok), [d], 'no day set: it waits');
});
await t('who may open it: not a playing group, not an outing, not a made-up or another group\'s link', async () => {
  const w = await world();
  const mine = await w.round(FOUR); const theirs = await w.round(['Zed', 'Yan'], { orgId: 'o2', courseId: 'c2' });
  w.DB.raw.prepare("INSERT INTO play_groups (id, event_id, label, sort, scorer_token, created_at) VALUES ('g1', ?, 'Group 1', 0, 'GROUPLINK', 'x')").run(mine.eventId);
  for (const f of [w.home, (x) => w.start(x, { players: FOUR })]) {
    assert.equal((await f('GROUPLINK')).status, 403); assert.equal((await f('nothere')).status, 404);
  }
  assert.ok(!JSON.stringify(await w.home(theirs.scorerToken)).includes('Mike'));
  w.DB.raw.exec("UPDATE organizations SET group_plan = 'outing' WHERE id = 'o1'");
  assert.equal((await w.home(mine.scorerToken)).status, 403); assert.equal((await w.start(mine.scorerToken, { players: FOUR })).status, 403);
  assert.equal(w.rounds(), 1);
  assert.equal((await w.start(theirs.scorerToken, { players: ['A', 'B'] }, { origin: 'https://evil.example' })).status, 403);
});

await t('a start: one off, one new, another game; the course card, strokes and tie rule come along', async () => {
  const w = await world();
  const last = await w.round(['Mike', 'Dave', { team_name: 'Tom', players: ['Tom'], handicap_strokes: 6 }, 'Joe']);
  w.DB.raw.prepare('UPDATE events SET bet_config_json = ? WHERE id = ?').run(JSON.stringify({ skins_carryover: false, values: { skins: 2, nassau: 5 } }), last.eventId);
  w.DB.raw.prepare('UPDATE event_holes SET par = 5 WHERE event_id = ? AND hole_number = 1').run(last.eventId);
  const r = await w.start(last.scorerToken, { players: [{ name: 'mike' }, { name: 'Tom' }, { name: 'New Guy', strokes: 3 }], games: ['match_play', 'skins'] });
  assert.equal(r.status, 201);
  const ev = w.event(r.scorer_url);
  assert.equal(ev.status, 'live'); assert.equal(ev.org_id, 'o1'); assert.equal(ev.course_id, 'c1');
  assert.deepEqual(JSON.parse(ev.enabled_games_json), ['match_play', 'skins']);
  assert.deepEqual(JSON.parse(ev.bet_config_json), { skins_carryover: false, values: { skins: 2 } });
  assert.deepEqual(w.teams(ev.id).map((x) => [x.team_name, x.handicap_strokes]), [['Mike', 0], ['Tom', 6], ['New Guy', 3]]);
  assert.equal(ev.use_handicaps, 1);
  assert.equal(w.DB.raw.prepare('SELECT par FROM event_holes WHERE event_id = ? AND hole_number = 1').get(ev.id).par, 5, "last time's fixed par");
  assert.equal(w.DB.raw.prepare('SELECT COUNT(*) AS n FROM play_groups WHERE event_id = ?').get(ev.id).n, 0);
});

await t('only side games: the game they play for decides who won, and no strokes are added (FL-108)', async () => {
  const w = await world();
  // Mike takes fewer strokes, Dave wins more holes.
  const r = await w.round(['Mike', 'Dave'], { games: ['nassau'], holes: 9, scores: { Mike: PARS.slice(0, 9), Dave: PARS.slice(0, 9).map((p, i) => (i < 3 ? p - 1 : i === 6 ? p + 6 : p)) } });
  const h = await w.home(r.scorerToken);
  assert.deepEqual(h.past[0].winners, ['Dave']); assert.deepEqual(h.start.games, ['nassau']);
  const s = await w.start(r.scorerToken, { players: FOUR, games: ['nassau', 'skins'] }); assert.equal(s.status, 201);
  assert.deepEqual(JSON.parse(w.event(s.scorer_url).enabled_games_json), ['nassau', 'skins']);
});

await t('nine holes after eighteen: the strokes aren\'t halved, and the page knows where they come from', async () => {
  const w = await world();
  const r = await w.round([{ team_name: 'Dave', players: ['Dave'], handicap_strokes: 14 }, 'Mike'], { games: ['match_play'], scores: { Mike: all(4), Dave: all(5) } });
  assert.deepEqual((await w.home(r.scorerToken)).start.people.map((p) => [p.name, p.strokes, p.holes]), [['Dave', 14, 18], ['Mike', 0, 18]]);
  const nine = await w.start(r.scorerToken, { players: [{ name: 'Dave' }, { name: 'Mike' }], games: ['match_play'], holes: 9 });
  assert.deepEqual(w.teams(w.event(nine.scorer_url).id).map((x) => x.handicap_strokes), [14, 0], 'what they had, until they change it');
  const seven = await w.start(r.scorerToken, { players: [{ name: 'Dave', strokes: 7 }, { name: 'Mike' }], games: ['match_play'], holes: 9 });
  assert.deepEqual(w.teams(w.event(seven.scorer_url).id).map((x) => x.handicap_strokes), [7, 0]);
});

await t('a trip\'s next day on nine holes: the same strokes, or the ones they type', async () => {
  for (const [typed, want] of [[undefined, [14, 0]], [{ Dave: 7 }, [7, 0]]]) {
    const w = await world('trip');
    const r = await w.round([{ team_name: 'Dave', players: ['Dave'], handicap_strokes: 14 }, 'Mike'], { games: ['match_play'], scores: { Mike: all(4), Dave: all(5) } });
    w.DB.raw.prepare('UPDATE events SET date = ? WHERE id = ?').run(todayCT(), r.eventId);
    const ids = Object.fromEntries(w.teams(r.eventId).map((x) => [x.team_name, x.id]));
    const go = async (strokes) => { const res = await control.onRequestPost({ env: { DB: w.DB }, params: { scorerToken: r.scorerToken }, request: new Request('https://fairwayslive.com/x', { method: 'POST', body: JSON.stringify({ action: 'next_day', course: { name: 'Short nine', pars: PARS.slice(0, 9) }, strokes }), headers: { origin: 'https://fairwayslive.com', 'CF-Connecting-IP': '198.51.100.7' } }) }); return { status: res.status, ...(await res.json()) }; };
    for (const bad of [{ [ids.Dave]: 7.5 }, { [ids.Dave]: 99 }, { [ids.Dave]: '7' }, [7], 'x']) assert.equal((await go(bad)).status, 400, JSON.stringify(bad));
    assert.equal(w.rounds(), 1, 'nothing made');
    const d = await go(typed && { [ids.Dave]: typed.Dave }); assert.equal(d.status, 201);
    assert.deepEqual(w.teams(w.event(d.scorer_url).id).sort((a, b) => a.team_name.localeCompare(b.team_name)).map((x) => x.handicap_strokes), want);
  }
});

await t('a pair stays a pair when its name is picked', async () => {
  const w = await world();
  const last = await w.round([{ team_name: 'Mike & Dave', players: ['Mike', 'Dave'], handicap_strokes: 0 }, { team_name: 'Tom & Joe', players: ['Tom', 'Joe'], handicap_strokes: 0 }]);
  const r = await w.start(last.scorerToken, { players: ['Mike & Dave', 'Tom & Joe'], games: ['match_play'] });
  assert.deepEqual(w.teams(w.event(r.scorer_url).id).map((x) => JSON.parse(x.players_json)), [['Mike', 'Dave'], ['Tom', 'Joe']]);
});

await t('eight players split into two fours in the order picked, each with a link; a one-card game stays on one card', async () => {
  const w = await world();
  const last = await w.round(FOUR); const eight = ['Mike', 'Dave', 'Tom', 'Joe', 'Cal', 'Dee', 'Ray', 'Lou'];
  let r = await w.start(last.scorerToken, { players: eight, games: ['stroke_play', 'skins'] });
  const id = w.event(r.scorer_url).id;
  const groups = w.DB.raw.prepare('SELECT * FROM play_groups WHERE event_id = ? ORDER BY sort').all(id);
  assert.deepEqual(groups.map((g) => w.teams(id).filter((x) => x.play_group_id === g.id).map((x) => x.team_name)), [eight.slice(0, 4), eight.slice(4)]);
  assert.equal(new Set(groups.map((g) => g.scorer_token)).size, 2);
  r = await w.start(last.scorerToken, { players: [...eight, 'Sam'], games: ['wolf', 'stroke_play'] });
  assert.equal(w.DB.raw.prepare('SELECT COUNT(*) AS n FROM play_groups WHERE event_id = ?').get(w.event(r.scorer_url).id).n, 0);
  r = await w.start(last.scorerToken, { players: [...eight, 'Pat'], games: ['skins'], split: false });
  assert.equal(w.DB.raw.prepare('SELECT COUNT(*) AS n FROM play_groups WHERE event_id = ?').get(w.event(r.scorer_url).id).n, 0);
});

await t('a course from the shared list, one the setup picked for an earlier round, starts the next one too', async () => {
  const w = await world('foursome');
  const last = await w.round(FOUR, { courseId: 'c2' }); // c2 is on another organizer's list
  const offered = (await w.home(last.scorerToken)).start;
  assert.equal(offered.course_id, 'c2'); assert.deepEqual(offered.courses.map((c) => c.id), ['c2']);
  w.DB.raw.prepare('UPDATE event_holes SET par = 5 WHERE event_id = ? AND hole_number = 1').run(last.eventId);
  // What the page sends: the course it offered.
  const r = await w.start(last.scorerToken, { players: FOUR, course_id: offered.course_id });
  assert.equal(r.status, 201, JSON.stringify(r));
  const ev = w.event(r.scorer_url); assert.equal(ev.course_id, 'c2');
  assert.equal(w.DB.raw.prepare('SELECT par FROM event_holes WHERE event_id = ? AND hole_number = 1').get(ev.id).par, 5, 'the card of that day, as put right');
  // No course named: last time's, not a made-up one.
  const again = await w.start(last.scorerToken, { players: ['Mike', 'Dave'] });
  assert.equal(again.status, 201, JSON.stringify(again)); assert.equal(w.event(again.scorer_url).course_id, 'c2');
  assert.equal(w.DB.raw.prepare('SELECT COUNT(*) AS n FROM courses').get().n, 2);
});

await t('nine holes last time and eighteen now, on an 18-hole course: the nine as they were that day, the rest from the course', async () => {
  for (const courseId of ['c1', 'c2']) { // c2: picked from another organizer's list
    const w = await world('foursome'); const last = await w.round(FOUR, { courseId, holes: 9 });
    w.DB.raw.prepare('UPDATE event_holes SET par = 5 WHERE event_id = ? AND hole_number = 1').run(last.eventId);
    const r = await w.start(last.scorerToken, { players: FOUR, course_id: courseId, holes: 18 }); assert.equal(r.status, 201, JSON.stringify(r));
    const card = w.DB.raw.prepare('SELECT hole_number, par, hcp_index FROM event_holes WHERE event_id = ? ORDER BY hole_number').all(w.event(r.scorer_url).id);
    assert.deepEqual(card.map((h) => h.par), [5, ...PARS.slice(1)]); assert.deepEqual(card.map((h) => h.hcp_index), PARS.map((_, i) => ((i * 7) % 18) + 1));
    assert.equal(w.event(r.scorer_url).holes, 18); assert.equal(w.event(r.scorer_url).course_id, courseId);
    // Nine again is still nine, and with no number it is what they played last.
    const nine = await w.start(last.scorerToken, { players: ['Mike', 'Dave'], course_id: courseId, holes: 9 }); assert.equal(nine.status, 201); assert.equal(w.event(nine.scorer_url).holes, 9);
  }
  // A course that only has nine still says so.
  const w = await world('foursome'); w.DB.raw.exec("DELETE FROM course_holes WHERE course_id = 'c1' AND hole_number > 9"); const last = await w.round(FOUR, { holes: 9 });
  const no = await w.start(last.scorerToken, { players: FOUR, course_id: 'c1', holes: 18 }); assert.equal(no.status, 400); assert.match(no.error, /9 holes on its card/); assert.equal(w.rounds(), 1);
});

await t('what is refused, with a reason, and makes nothing', async () => {
  const w = await world('foursome'); const last = await w.round(FOUR); const k = last.scorerToken;
  const no = async (body, status, words) => { const r = await w.start(k, body); assert.equal(r.status, status, JSON.stringify(r)); assert.match(r.error, words); };
  await no({ players: ['Mike'] }, 400, /at least two/); await no({ players: [] }, 400, /at least two/); await no({}, 400, /who/i);
  await no({ players: ['Mike', 'MIKE '] }, 400, /on the list twice/);
  await no({ players: [...FOUR, 'Cal'] }, 403, /covers up to 4 players/);
  await no({ players: ['Mike', 'Dave'], games: ['wolf', 'stroke_play'] }, 400, /Wolf needs at least 3/);
  await no({ players: FOUR, games: ['stroke_play', 'match_play'] }, 400, /not both/);
  await no({ players: FOUR, games: ['stroke_play', 'jeff_martin'] }, 403, /isn.t available/);
  await no({ players: FOUR, course_id: 'c2' }, 404, /isn.t on your list/);
  await no({ players: FOUR, course: { name: 'New place', pars: [4, 4] } }, 400, /9 or 18/);
  await no({ players: [{ name: 'Mike', strokes: 'lots' }, 'Dave'] }, 400, /whole number/);
  await no({ players: [{ name: 'Mike', strokes: 99 }, 'Dave'] }, 400, /whole number/);
  assert.equal(w.rounds(), 1); assert.equal(w.DB.raw.prepare('SELECT COUNT(*) AS n FROM courses').get().n, 2);
});

await t('two taps, or an answer lost on the way, make one round; different players make another', async () => {
  const w = await world(); const last = await w.round(FOUR);
  const a = await w.start(last.scorerToken, { players: FOUR }); const b = await w.start(last.scorerToken, { players: [...FOUR].reverse() });
  assert.equal(b.scorer_url, a.scorer_url); assert.equal(b.existing, true); assert.equal(w.rounds(), 2);
  await w.start(last.scorerToken, { players: ['Mike', 'Dave'] }); assert.equal(w.rounds(), 3);
  w.DB.raw.prepare("UPDATE events SET created_at = ? WHERE id != ''").run(new Date(Date.now() - 240000).toISOString());
  await w.start(last.scorerToken, { players: ['Mike', 'Dave'] }); assert.equal(w.rounds(), 4, 'a second game with the same two, later');
});

await t('a rematch pressed again after a lost answer opens the one just made; later, or after another game, it is a new round', async () => {
  const w = await world(); const last = await w.round([...FOUR, 'Ann'], { games: ['stroke_play', 'skins'], scores: { Mike: all(4), Dave: all(5) } });
  w.DB.raw.prepare("INSERT INTO play_groups (id, event_id, label, sort, scorer_token, created_at) VALUES ('g1', ?, 'Group 1', 0, 'GROUPLINK', 'x')").run(last.eventId); w.DB.raw.prepare("UPDATE teams SET play_group_id = 'g1' WHERE event_id = ?").run(last.eventId);
  const a = await w.round_(last.scorerToken, 'rematch'); assert.equal(a.status, 201, a.error); const b = await w.round_(last.scorerToken, 'rematch'); assert.equal(b.status, 200); assert.equal(b.existing, true); assert.equal(b.scorer_url, a.scorer_url); assert.equal(w.rounds(), 2);
  const own = say2(await control.onRequestPost({ env: { DB: w.DB }, params: { scorerToken: tok(a) }, request: new Request('https://fairwayslive.com/x', { method: 'POST', body: JSON.stringify({ action: 'rematch', source_slug: w.DB.raw.prepare('SELECT slug FROM events WHERE id = ?').get(last.eventId).slug }), headers: { 'CF-Connecting-IP': '198.51.100.7' } }) })); assert.equal(await own, 201, 'from the new one itself: another'); w.DB.raw.prepare('DELETE FROM events WHERE created_at = (SELECT MAX(created_at) FROM events)').run();
  const c = await w.start(last.scorerToken, { players: ['Mike', 'Dave'] }); assert.equal(c.status, 201); await new Promise((r) => setTimeout(r, 5));
  assert.equal((await w.round_(last.scorerToken, 'rematch')).status, 201, 'the newest one is another round'); assert.equal(w.rounds(), 4);
  w.DB.raw.prepare("UPDATE events SET created_at = ? WHERE created_at > ?").run(new Date(Date.now() - 240000).toISOString(), new Date(Date.now() - 100000).toISOString()); assert.equal((await w.round_(last.scorerToken, 'rematch')).status, 201);
});
await t('something put right within the three minutes is a new round: a game, the holes, strokes, one card for all', async () => {
  const w = await world(); const last = await w.round([...FOUR, 'Ann'], { games: ['stroke_play'] }); const base = { players: [...FOUR, 'Ann'], games: ['stroke_play'] };
  const a = await w.start(last.scorerToken, base); assert.equal(a.status, 201);
  let n = 2;
  for (const put of [{ games: ['stroke_play', 'skins'] }, { holes: 9 }, { players: [{ name: 'Mike', strokes: 4 }, 'Dave', 'Tom', 'Joe', 'Ann'] }, { split: false }]) {
    w.DB.raw.exec("UPDATE events SET date = '2026-11-01'"); // the six a day are another rule
    const b = await w.start(last.scorerToken, { ...base, ...put }); n += 1; assert.equal(b.status, 201, JSON.stringify(put)); assert.equal(w.rounds(), n);
    const again = await w.start(last.scorerToken, { ...base, ...put }); assert.equal(again.existing, true, JSON.stringify(put)); assert.equal(again.scorer_url, b.scorer_url); assert.equal(w.rounds(), n);
  }
});
await t('the organizer ended the links: the code still gets them on, an ended link does not', async () => {
  const w = await world(); const old = await w.round(FOUR, { scores: { Mike: all(4), Dave: all(5), Tom: all(6), Joe: all(6) } }); const last = await w.round(FOUR, { scores: { Mike: all(4), Dave: all(5), Tom: all(6), Joe: all(6) } });
  const end = (id) => w.DB.raw.prepare("UPDATE events SET token_expires_at = '2026-01-01 00:00:00' WHERE id = ?").run(id); end(last.eventId);
  assert.equal((await w.home(last.scorerToken)).status, 410);
  let l = await w.login('maple-birdie-river-47'); assert.equal(l.scorer_url, `/match/${old.scorerToken}`, 'another round of theirs still opens the page'); const h = await w.home(old.scorerToken); assert.equal(h.past.length, 2); assert.equal(h.key, `/match/${old.scorerToken}`);
  end(old.eventId); l = await w.login('maple-birdie-river-47'); assert.equal(l.scorer_url, null); assert.equal(l.ended, true); assert.equal(l.can_start, true); assert.deepEqual(l.start.people.map((p) => p.name).sort(), [...FOUR].sort()); assert.ok(!JSON.stringify(l).includes(last.scorerToken));
  const s = await w.first({ code: 'maple-birdie-river-47', players: FOUR }); assert.equal(s.status, 201); assert.equal((await w.login('maple-birdie-river-47')).scorer_url, s.scorer_url);
});
await t('a day has room for six rounds', async () => {
  const w = await world('league'); const last = await w.round(FOUR);
  for (let i = 0; i < 6; i++) assert.equal((await w.start(last.scorerToken, { players: ['Mike', `Guest ${i}`] })).status, 201);
  assert.equal((await w.start(last.scorerToken, { players: ['Mike', 'Guest 9'] })).status, 429);
});

await t('another course: a new one is kept for next time, nine holes of eighteen works, eighteen of nine does not', async () => {
  const w = await world(); const last = await w.round(FOUR);
  let r = await w.start(last.scorerToken, { players: FOUR, course: { name: 'Cedar Run', pars: PARS.slice(0, 9) } });
  assert.equal(w.event(r.scorer_url).holes, 9);
  const h = await w.home(last.scorerToken); const cedar = h.start.courses.find((c) => c.name === 'Cedar Run'); assert.equal(cedar.holes, 9);
  assert.match((await w.start(last.scorerToken, { players: ['Mike', 'Tom'], course_id: cedar.id, holes: 18 })).error, /9 holes on its card/);
  r = await w.start(last.scorerToken, { players: ['Mike', 'Joe'], course_id: 'c1', holes: 9 });
  assert.equal(w.event(r.scorer_url).holes, 9); assert.equal(w.DB.raw.prepare('SELECT COUNT(*) AS n FROM event_holes WHERE event_id = ?').get(w.event(r.scorer_url).id).n, 9);
});

await t('Free: the page is there, a next round is not, unless an upgrade request holds the group; old rounds are gone', async () => {
  const w = await world('group_free'); const last = await w.round(FOUR.slice(0, 2), { status: 'live' });
  w.DB.raw.prepare('UPDATE events SET created_at = ? WHERE id = ?').run(new Date().toISOString(), last.eventId);
  let h = await w.home(last.scorerToken); assert.equal(h.status, 200); assert.equal(h.start, null);
  let r = await w.start(last.scorerToken, { players: FOUR }); assert.equal(r.status, 403); assert.equal(r.upgrade, true); assert.equal(w.rounds(), 1);
  w.DB.raw.prepare('UPDATE events SET created_at = ? WHERE id = ?').run(new Date(Date.now() - 80 * 3600000).toISOString(), last.eventId);
  assert.equal((await w.home(last.scorerToken)).status, 410);
});

await t('Trip pass: days stay on the scorecard; a locked group can look but not start', async () => {
  let w = await world('trip'); let last = await w.round(FOUR, { status: 'live' });
  w.DB.raw.prepare('UPDATE events SET created_at = ?, date = ? WHERE id = ?').run(new Date().toISOString(), new Date().toISOString().slice(0, 10), last.eventId);
  const h = await w.home(last.scorerToken); assert.equal(h.start, null); assert.equal(h.plan.trip, true); assert.equal(h.on[0].day, 1);
  assert.equal((await w.start(last.scorerToken, { players: FOUR })).status, 403);
  w = await world(); last = await w.round(FOUR);
  w.DB.raw.exec("UPDATE organizations SET plan_pending = 'crew', plan_hold_until = '2020-01-01T00:00:00Z' WHERE id = 'o1'");
  assert.equal((await w.home(last.scorerToken)).status, 200); assert.equal((await w.start(last.scorerToken, { players: FOUR })).status, 423);
});

await t('a group whose organizer uses team links: the code sends them to the organizer, it starts nothing', async () => {
  const w = await world(); const r = await w.round(FOUR, { status: 'live' }); w.DB.raw.exec('UPDATE events SET scorer_token = NULL');
  const l = await w.login('maple-birdie-river-47'); assert.equal(l.scorer_url, null); assert.equal(l.can_start, false); assert.ok(l.season_url);
  const s = await w.first({ code: 'maple-birdie-river-47', players: ['Ann', 'Ben'] }); assert.equal(s.status, 409); assert.match(s.error, /organizer/i); assert.equal(w.rounds(), 1); assert.ok(r);
});
await t('a group with a code and no round yet starts its first one; a wrong code or a Free group does not', async () => {
  const w = await world();
  const l = await w.login('maple-birdie-river-47'); assert.equal(l.scorer_url, null); assert.equal(l.can_start, true);
  assert.equal((await w.first({ code: 'maple-birdie-river-48', players: FOUR })).status, 404); assert.equal(w.rounds(), 0);
  let r = await w.first({ code: 'maple-birdie-river-47', players: FOUR, games: ['skins'] }); assert.equal(r.status, 201);
  assert.equal(w.event(r.scorer_url).org_id, 'o1');
  assert.deepEqual(JSON.parse(w.event(r.scorer_url).enabled_games_json), ['skins'], 'a side game alone is what they play for, no strokes are added');
  const f = await world('group_free'); r = await f.first({ code: 'maple-birdie-river-47', players: FOUR }); assert.equal(r.status, 404); assert.equal(f.rounds(), 0);
  const many = []; for (let i = 0; i < 12; i++) many.push((await f.first({ code: 'x' })).status); assert.ok(many.includes(429), 'tries are counted');
});
console.log(`${passed} checks`);
