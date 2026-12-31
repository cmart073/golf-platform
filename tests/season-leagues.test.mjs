// FL-51: more than one league table per course. Run with: node tests/season-leagues.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { computeGameResults } from '../functions/_game_scoring.js';
import { seasonView, countsIn, leagueIds, isLeague, cleanSeason } from '../functions/_season.js';
import { PLAN_FEATURES, seasonPlanCheck, featureNote } from '../functions/_plan_limits.js';

let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('PASS', name); }
  catch (e) { failed++; console.log('FAIL', name, '\n  ', e.message); }
}

const team = (id, players) => ({ id, team_name: id.toUpperCase(), players_json: JSON.stringify(players), handicap_strokes: 0 });
function round(id, date, players, extra = {}) {
  const teams = players.map((p, i) => team(`${id}_${i}`, [p]));
  const scores = [];
  teams.forEach((t, i) => { for (let h = 1; h <= 3; h++) scores.push({ team_id: t.id, hole_number: h, strokes: 4 + i }); });
  const event = { id, slug: id, name: id, date, holes: 3, enabled_games_json: '["stroke_play"]', status: 'completed', ...extra };
  const parByHole = { 1: 4, 2: 4, 3: 4 };
  return { event, teams, scores, results: computeGameResults({ event, teams, scores, parByHole }), parByHole, aliases: {} };
}

const tuesday = { id: 'sea_tue', name: 'Tuesday men', picked_only: 1 };
const wednesday = { id: 'sea_wed', name: 'Wednesday ladies', picked_only: 1, starts_on: '2027-01-01', ends_on: '2027-12-31' };
const year = { id: 'sea_2027', name: '2027 Season', picked_only: 0, starts_on: '2027-01-01', ends_on: '2027-12-31' };
const seasons = [year, tuesday, wednesday];
const leagues = leagueIds(seasons);

const bundles = [
  round('tue1', '2027-05-04', ['Al', 'Bo'], { season_id: 'sea_tue' }),
  round('tue2', '2027-05-11', ['Al', 'Cy'], { season_id: 'sea_tue' }),
  round('wed1', '2027-05-05', ['Di', 'Eve'], { season_id: 'sea_wed' }),
  round('outing', '2027-06-01', ['Fay', 'Gus']),
];
const names = (v) => v.standings.map(p => p.name).sort();
const ids = (v) => v.rounds.map(r => r.event_id).sort();

await test('leagueIds picks only picked_only seasons', () => {
  assert.deepEqual([...leagues].sort(), ['sea_tue', 'sea_wed']);
  assert.equal(isLeague(year), false);
  assert.equal(isLeague({ picked_only: '1' }), true);
});

await test('each league counts only its own rounds', () => {
  const t = seasonView(bundles, tuesday, { leagueIds: leagues });
  assert.deepEqual(ids(t), ['tue1', 'tue2']);
  assert.deepEqual(names(t), ['Al', 'Bo', 'Cy']);
  const w = seasonView(bundles, wednesday, { leagueIds: leagues });
  assert.deepEqual(ids(w), ['wed1']);
  assert.deepEqual(names(w), ['Di', 'Eve']);
});

await test('a date season leaves league rounds out', () => {
  assert.deepEqual(ids(seasonView(bundles, year, { leagueIds: leagues })), ['outing']);
});

await test('All time counts every round', () => {
  assert.deepEqual(ids(seasonView(bundles, {}, { leagueIds: leagues })), ['outing', 'tue1', 'tue2', 'wed1']);
});

await test('no leagues: a date season counts what it always did', () => {
  assert.deepEqual(ids(seasonView(bundles, year)), ['outing', 'tue1', 'tue2', 'wed1']);
});

await test('season_counts 0 is still left out of a league', () => {
  const off = [...bundles, round('tue3', '2027-05-18', ['Al', 'Hal'], { season_id: 'sea_tue', season_counts: 0 })];
  assert.deepEqual(ids(seasonView(off, tuesday, { leagueIds: leagues })), ['tue1', 'tue2']);
});

await test('league dates still apply when set', () => {
  const late = round('wed0', '2026-09-01', ['Ivy', 'Jo'], { season_id: 'sea_wed' });
  assert.equal(countsIn(late.event, wednesday, leagues), false);
  assert.equal(countsIn(late.event, {}, leagues), true);
});

await test('a deleted league frees its rounds into the date season', () => {
  const after = leagueIds([year, wednesday]);
  assert.deepEqual(ids(seasonView(bundles, year, { leagueIds: after })), ['outing', 'tue1', 'tue2']);
});

await test('cleanSeason keeps picked_only as 0 or 1', () => {
  assert.equal(cleanSeason({ name: 'L', picked_only: true }).picked_only, 1);
  assert.equal(cleanSeason({ name: 'L' }).picked_only, 0);
  assert.equal(cleanSeason({ name: 'L', picked_only: 0 }).picked_only, 0);
});

await test('plan gate: leagues on League and Full only', async () => {
  for (const id of ['full', 'league']) assert.equal(PLAN_FEATURES[id].leagues, true, id);
  for (const id of ['group_free', 'foursome', 'crew']) assert.equal(PLAN_FEATURES[id].leagues, false, id);
  const ctx = { data: { access: { owner: false } } };
  const crew = { name: 'Crew', features: PLAN_FEATURES.crew };
  const res = await seasonPlanCheck(ctx, crew, cleanSeason({ name: 'L', picked_only: true }), null);
  assert.equal(res.status, 403);
  // Renaming a league the owner already set up is not a change of plan.
  assert.equal(await seasonPlanCheck(ctx, crew, cleanSeason({ name: 'L2', picked_only: true }), { picked_only: 1 }), null);
  assert.match(featureNote('Crew', 'leagues'), /League plan/);
});

await test('league routes keep working before the migration', () => {
  const src = readFileSync(new URL('../functions/_leagues.js', import.meta.url), 'utf8');
  assert.match(src, /LEAGUES_OFF/);
  assert.match(src, /no such column/);
  for (const f of ['functions/manage/api/orgs/[orgId]/season-rounds.js', 'functions/manage/api/orgs/[orgId]/events.js']) {
    assert.match(readFileSync(new URL('../' + f, import.meta.url), 'utf8'), /checkLeague/, f);
  }
  for (const f of ['functions/manage/api/events/[eventId]/clone.js', 'functions/api/score/match/[scorerToken]/round.js']) {
    assert.match(readFileSync(new URL('../' + f, import.meta.url), 'utf8'), /copyEventLeague/, f);
  }
});

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nAll league tests passed');
