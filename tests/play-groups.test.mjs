// FL-50: playing groups inside one round, each with its own scorer link.
// Runs the real SQL against an in-memory SQLite built from every migration.
// Run: node tests/play-groups.test.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { autoGroups, orderTeams, planGroups, oneCardGames, replaceStatements, copyPlayGroups, cleanLabel } from '../functions/_play_groups.js';
import { loadScorer, groupTeamIds, GROUP_LINK_ROUTES, playGroupsReady } from '../functions/_scorer.js';
import { PLAN_FEATURES, featureNote } from '../functions/_plan_limits.js';

const root = fileURLToPath(new URL('..', import.meta.url));
let passed = 0;
const t = async (name, fn) => { await fn(); passed++; console.log('PASS', name); };

function d1({ skip = [] } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  const dir = join(root, 'migrations');
  for (const f of readdirSync(dir).filter(f => f.endsWith('.sql') && !skip.includes(f)).sort()) {
    db.exec(readFileSync(join(dir, f), 'utf8'));
  }
  const stmt = (sql, args = []) => ({
    bind(...a) { return stmt(sql, a); },
    async first() { return db.prepare(sql).get(...args) ?? null; },
    async all() { return { results: db.prepare(sql).all(...args) }; },
    async run() { db.prepare(sql).run(...args); return {}; },
    _run() { return db.prepare(sql).run(...args); },
  });
  return {
    raw: db,
    prepare: (sql) => stmt(sql),
    async batch(list) {
      db.exec('BEGIN');
      try { const out = list.map(s => s._run()); db.exec('COMMIT'); return out; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}

const mk = (n, extra = () => ({})) => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, team_name: `P${i}`, created_at: String(i).padStart(3, '0'), ...extra(i) }));
const sizes = (g) => g.map(x => x.team_ids.length).join(',');

function seed(db, players = 8) {
  db.raw.exec(`INSERT INTO organizations (id, slug, name, group_plan) VALUES ('o1', 'lg', 'League', 'league')`);
  db.raw.exec(`INSERT INTO courses (id, org_id, name) VALUES ('c1', 'o1', 'Course')`);
  db.raw.exec(`INSERT INTO events (id, org_id, course_id, slug, name, holes, status, created_at, scorer_token, scoring_mode, event_type)
               VALUES ('e1', 'o1', 'c1', 'r1', 'Round', 18, 'live', '2026-12-18', 'MAIN', 'single', 'weekly_match')`);
  for (let i = 0; i < players; i++) {
    db.raw.prepare(`INSERT INTO teams (id, event_id, team_name, access_token, created_at) VALUES (?, 'e1', ?, ?, ?)`)
      .run(`t${i}`, `P${i}`, `at${i}`, String(i).padStart(3, '0'));
  }
}
const sqlFor = (col) => `SELECT e.*, o.slug AS org_slug FROM events e JOIN organizations o ON o.id = e.org_id WHERE e.${col} = ?`;

await t('auto split: 40 -> ten 4s, 10 -> 4,4,2, a lone last player joins the group before', () => {
  assert.equal(sizes(autoGroups(mk(40))), '4,4,4,4,4,4,4,4,4,4');
  assert.equal(sizes(autoGroups(mk(10))), '4,4,2');
  assert.equal(sizes(autoGroups(mk(9))), '4,5');
  assert.equal(sizes(autoGroups(mk(7), 3)), '3,4');
  assert.deepEqual(autoGroups(mk(6)).map(g => g.label), ['Group 1', 'Group 2']);
  assert.equal(sizes(autoGroups(mk(5))), '5');
});

await t('order by tee time, then starting hole, then entry', () => {
  const teams = mk(4, (i) => ({ tee_time: ['08:20', '08:00', null, '08:10'][i], starting_hole: [10, 1, 1, 5][i] }));
  assert.deepEqual(orderTeams(teams, 'tee_time').map(x => x.id), ['t1', 't3', 't0', 't2']);
  assert.deepEqual(orderTeams(teams, 'starting_hole').map(x => x.id), ['t1', 't2', 't3', 't0']);
  assert.deepEqual(orderTeams(teams, 'entry').map(x => x.id), ['t0', 't1', 't2', 't3']);
});

await t('hand assignments: names cleaned, every player must be in the round, once', () => {
  const teams = mk(3);
  assert.deepEqual(planGroups({ assignments: [{ team_id: 't0', label: ' A ' }, { team_id: 't1', label: 'A' }, { team_id: 't2', label: 'B' }] }, teams).groups,
    [{ label: 'A', team_ids: ['t0', 't1'] }, { label: 'B', team_ids: ['t2'] }]);
  assert.match(planGroups({ assignments: [{ team_id: 'nope', label: 'A' }] }, teams).error, /in this round/);
  assert.match(planGroups({ assignments: [{ team_id: 't0', label: 'A' }, { team_id: 't0', label: 'B' }] }, teams).error, /one group/);
  assert.match(planGroups({ assignments: [{ team_id: 't0', label: '  ' }] }, teams).error, /1 to 30/);
  assert.match(planGroups({ mode: 'auto', size: 9 }, teams).error, /2 to 6/);
  assert.equal(cleanLabel('<b>Group</b> 1 and a very very long name here'), 'bGroup/b 1 and a very very lon');
});

await t('games: field games split; wolf, match play, Nassau, BBB and the private game need one card', () => {
  assert.deepEqual(oneCardGames('["stroke_play","skins","stableford","net_skins","nine_points"]'), []);
  assert.deepEqual(oneCardGames('["stroke_play","wolf"]'), ['wolf']);
  for (const g of ['match_play', 'nassau', 'bingo_bango_bongo', 'jeff_martin']) assert.deepEqual(oneCardGames(JSON.stringify([g])), [g]);
});

await t('plan: Crew, League and Full; not Foursome or Free', () => {
  for (const id of ['full', 'crew', 'league']) assert.equal(PLAN_FEATURES[id].play_groups, true, id);
  for (const id of ['foursome', 'group_free']) assert.equal(PLAN_FEATURES[id].play_groups, false, id);
  assert.match(featureNote('Foursome', 'play_groups'), /Crew plan/);
});

await t('loadScorer: main link, group link, unknown link', async () => {
  const db = d1();
  seed(db, 6);
  await db.batch(replaceStatements(db, 'e1', [{ label: 'Group 1', team_ids: ['t0', 't1', 't2'] }, { label: 'Group 2', team_ids: ['t3', 't4', 't5'] }]));
  const main = await loadScorer(db, 'MAIN', sqlFor);
  assert.equal(main.event.id, 'e1'); assert.equal(main.group, null); assert.equal(main.event.org_slug, 'lg');
  const g = db.raw.prepare("SELECT id, scorer_token FROM play_groups WHERE label = 'Group 2'").get();
  assert.equal(g.scorer_token.length, 32);
  const grp = await loadScorer(db, g.scorer_token, sqlFor);
  assert.equal(grp.event.id, 'e1'); assert.equal(grp.group.label, 'Group 2');
  assert.deepEqual([...(await groupTeamIds(db, grp.group.id))].sort(), ['t3', 't4', 't5']);
  assert.equal(await loadScorer(db, 'nope', sqlFor), null);
  assert.equal(await loadScorer(db, '', sqlFor), null);
});

await t('a new split makes new links; moving by hand keeps each named group\'s link', async () => {
  const db = d1();
  seed(db, 8);
  await db.batch(replaceStatements(db, 'e1', autoGroups(mk(8))));
  const before = db.raw.prepare('SELECT id, label, scorer_token FROM play_groups ORDER BY sort').all();
  const keep = new Map(before.map(g => [g.label, g]));
  await db.batch(replaceStatements(db, 'e1', [
    { label: 'Group 1', team_ids: ['t0', 't1', 't2', 't3', 't4'] }, { label: 'Group 2', team_ids: ['t5', 't6', 't7'] },
  ], undefined, keep));
  const after = db.raw.prepare('SELECT id, label, scorer_token FROM play_groups ORDER BY sort').all();
  assert.deepEqual(after.map(g => g.scorer_token), before.map(g => g.scorer_token));
  assert.equal(db.raw.prepare("SELECT play_group_id AS g FROM teams WHERE id = 't4'").get().g, before[0].id);
  await db.batch(replaceStatements(db, 'e1', autoGroups(mk(8))));
  const fresh = db.raw.prepare('SELECT scorer_token FROM play_groups').all().map(g => g.scorer_token);
  assert.ok(fresh.every(tok => !before.some(b => b.scorer_token === tok)), 'split again keeps an old link');
  await db.batch(replaceStatements(db, 'e1', []));
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM play_groups').get().n, 0);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM teams WHERE play_group_id IS NOT NULL').get().n, 0);
});

await t('rematch and copy keep the groups by name, with new links', async () => {
  const db = d1();
  seed(db, 4);
  await db.batch(replaceStatements(db, 'e1', [{ label: 'Early', team_ids: ['t0', 't1'] }, { label: 'Late', team_ids: ['t2', 't3'] }]));
  db.raw.exec(`INSERT INTO events (id, org_id, course_id, slug, name, holes, status, created_at, scorer_token) VALUES ('e2', 'o1', 'c1', 'r2', 'Round 2', 18, 'live', '2026-12-25', 'MAIN2')`);
  for (let i = 0; i < 4; i++) db.raw.prepare(`INSERT INTO teams (id, event_id, team_name, access_token) VALUES (?, 'e2', ?, ?)`).run(`n${i}`, `P${i}`, `an${i}`);
  await copyPlayGroups(db, 'e1', 'e2');
  const rows = db.raw.prepare("SELECT g.label, t.id FROM teams t JOIN play_groups g ON g.id = t.play_group_id WHERE t.event_id = 'e2' ORDER BY t.id").all();
  assert.deepEqual(rows.map(r => `${r.label}:${r.id}`), ['Early:n0', 'Early:n1', 'Late:n2', 'Late:n3']);
  const oldTokens = db.raw.prepare("SELECT scorer_token FROM play_groups WHERE event_id = 'e1'").all().map(r => r.scorer_token);
  const newTokens = db.raw.prepare("SELECT scorer_token FROM play_groups WHERE event_id = 'e2'").all().map(r => r.scorer_token);
  assert.ok(newTokens.every(x => !oldTokens.includes(x)));
});

await t('before migration 0036: no group links, main link unchanged', async () => {
  const db = d1({ skip: ['0036_play_groups.sql'] });
  seed(db, 2);
  assert.equal(await playGroupsReady(db), false);
  assert.equal((await loadScorer(db, 'MAIN', sqlFor)).event.id, 'e1');
  assert.equal(await loadScorer(db, 'x'.repeat(32), sqlFor), null);
  await copyPlayGroups(db, 'e1', 'e1'); // quietly nothing
});

await t('every scorer route looks tokens up through loadScorer; only context, hole and mulligan take group links', () => {
  const dir = join(root, 'functions/api/score/match/[scorerToken]');
  assert.deepEqual(GROUP_LINK_ROUTES, ['context', 'hole', 'mulligan']);
  for (const f of readdirSync(dir).filter(f => f.endsWith('.js'))) {
    const src = readFileSync(join(dir, f), 'utf8');
    const name = f.replace(/\.js$/, '');
    assert.doesNotMatch(src, /scorer_token = \?/, `${f} looks up scorer_token itself`);
    assert.match(src, /loadScorer\(/, `${f} skips loadScorer`);
    if (GROUP_LINK_ROUTES.includes(name)) assert.doesNotMatch(src, /mainLinkOnly\(\)/, `${f} refuses group links`);
    else assert.match(src, /if \(scorer\?\.group\) return mainLinkOnly\(\);/, `${f} lets a group link through`);
  }
  for (const f of ['hole.js', 'mulligan.js']) assert.match(readFileSync(join(dir, f), 'utf8'), /isn\\u2019t in your group/, f);
});

await t('delete paths include play_groups (Free sweep and admin event delete)', () => {
  assert.match(readFileSync(join(root, 'functions/_free_retention.js'), 'utf8'), /DELETE FROM play_groups WHERE event_id IN/);
  assert.match(readFileSync(join(root, 'functions/api/admin/events/[eventId]/index.js'), 'utf8'), /DELETE FROM play_groups WHERE event_id = \?/);
});

await t('offline: best-ball player scores are queued, not dropped to a team total', () => {
  const off = readFileSync(join(root, 'src/offline/scorer.js'), 'utf8');
  assert.match(off, /registerSyncHandler\('players_hole'/);
  assert.match(off, /dedup_key: `players_hole:\$\{accessToken\}:\$\{hole_number\}`/);
  const page = readFileSync(join(root, 'src/pages/ScoreEntry.jsx'), 'utf8');
  assert.match(page, /submitPlayersHole\(\{ accessToken/);
  assert.match(page, /No signal\. Scores saved and will sync\./);
});

console.log(`\nplay-groups: ${passed} passed`);
