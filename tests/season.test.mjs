// Season standings tests. Run with: node tests/season.test.mjs
import assert from 'node:assert/strict';
import { computeGameResults } from '../functions/_game_scoring.js';
import {
  entryPlayers, parseAliases, rankValues, placePoints, scoreRound, buildStandings,
  seasonView, inSeason, pickGame, describeRule, planFor,
} from '../functions/_season.js';

let failed = 0;
function test(name, fn) {
  try { fn(); console.log('PASS', name); }
  catch (e) { failed++; console.log('FAIL', name, '\n  ', e.message); }
}

const team = (id, players, extra = {}) => ({ id, team_name: id.toUpperCase(), players_json: JSON.stringify(players), handicap_strokes: 0, ...extra });
const sc = (team_id, hole_number, strokes) => ({ team_id, hole_number, strokes });

function bundle({ id = 'e1', date = '2027-04-10', games = ['stroke_play'], holes = 3, teams, scores, manual = [], extra = {} }) {
  const event = { id, slug: id, name: `Round ${id}`, date, holes, enabled_games_json: JSON.stringify(games), status: 'completed', ...extra };
  const parByHole = {}; for (let h = 1; h <= holes; h++) parByHole[h] = 4;
  const results = computeGameResults({ event, teams, scores, manualPoints: manual, parByHole });
  return { event, teams, scores, results, parByHole, aliases: {} };
}

test('players: strings, objects, empty list falls back to team name', () => {
  assert.deepEqual(entryPlayers({ team_name: 'X', players_json: '["Chris Martin"," Jake  R "]' }).map(p => p.name), ['Chris Martin', 'Jake R']);
  assert.deepEqual(entryPlayers({ team_name: 'X', players_json: '[{"name":"Tara"}]' }).map(p => p.key), ['tara']);
  assert.deepEqual(entryPlayers({ team_name: 'Solo Sam', players_json: null }).map(p => p.name), ['Solo Sam']);
});

test('aliases merge two spellings into one player', () => {
  const a = parseAliases('{"Chris M":"Chris Martin"}');
  assert.equal(entryPlayers({ players_json: '["chris  m"]' }, a)[0].key, 'chris martin');
});

test('ranking shares places on ties (1, 1, 3)', () => {
  const r = rankValues([{ team_id: 'a', value: 2 }, { team_id: 'b', value: 0 }, { team_id: 'c', value: 0 }], false);
  assert.deepEqual(r.map(x => [x.team_id, x.pos]), [['b', 1], ['c', 1], ['a', 3]]);
});

test('beat the field: 4 teams score 3, 2, 1, 0', () => {
  const ranked = rankValues([1, 2, 3, 4].map(v => ({ team_id: 't' + v, value: v })), false);
  assert.deepEqual(placePoints(ranked, {}).map(x => x.place_points), [3, 2, 1, 0]);
});

test('beat the field: a tie for first splits (2.5, 2.5, 1, 0)', () => {
  const ranked = rankValues([{ team_id: 'a', value: 1 }, { team_id: 'b', value: 1 }, { team_id: 'c', value: 2 }, { team_id: 'd', value: 3 }], false);
  assert.deepEqual(placePoints(ranked, {}).map(x => x.place_points), [2.5, 2.5, 1, 0]);
});

test('place table: last place gets 0 even inside the table', () => {
  const s = { points_mode: 'place_table', points_table_json: '[5,3,2,1]' };
  const r3 = rankValues([1, 2, 3].map(v => ({ team_id: 't' + v, value: v })), false);
  assert.deepEqual(placePoints(r3, s).map(x => x.place_points), [5, 3, 0]);
  const r6 = rankValues([1, 2, 3, 4, 5, 6].map(v => ({ team_id: 't' + v, value: v })), false);
  assert.deepEqual(placePoints(r6, s).map(x => x.place_points), [5, 3, 2, 1, 0, 0]);
});

test('1v1 match: winner 1, loser 0; both partners on a 2v2 get the points', () => {
  const b = bundle({
    teams: [team('a', ['Chris', 'Jake']), team('b', ['Tara', 'John'])],
    scores: [sc('a', 1, 4), sc('a', 2, 4), sc('a', 3, 3), sc('b', 1, 4), sc('b', 2, 5), sc('b', 3, 4)],
  });
  const r = scoreRound(b, {});
  assert.equal(r.game, 'stroke_play');
  assert.deepEqual(r.entries.map(e => [e.team_id, e.points]), [['a', 1], ['b', 0]]);
  const st = buildStandings([r], {});
  assert.deepEqual(st.filter(p => p.points === 1).map(p => p.name).sort(), ['Chris', 'Jake']);
});

test('bingo bango bongo decides the round when it is the game', () => {
  const b = bundle({
    games: ['bingo', 'bango', 'bongo'],
    teams: [team('a', ['A']), team('b', ['B']), team('c', ['C'])],
    scores: [sc('a', 1, 4), sc('b', 1, 4), sc('c', 1, 4)],
    manual: [{ team_id: 'b', hole_number: 1, game_type: 'bingo', points: 1 }, { team_id: 'b', hole_number: 1, game_type: 'bongo', points: 1 }, { team_id: 'c', hole_number: 1, game_type: 'bango', points: 1 }],
  });
  const r = scoreRound(b, {});
  assert.equal(r.game, 'bingo_bango_bongo');
  assert.deepEqual(r.entries.map(e => [e.team_id, e.pos, e.points]), [['b', 1, 2], ['c', 2, 1], ['a', 3, 0]]);
});

test('organizer can pick skins over stroke play', () => {
  const b = bundle({
    games: ['stroke_play', 'skins'], extra: { standings_game: 'skins' },
    teams: [team('a', ['A']), team('b', ['B'])],
    scores: [sc('a', 1, 3), sc('b', 1, 4), sc('a', 2, 6), sc('b', 2, 4), sc('a', 3, 6), sc('b', 3, 5)],
  });
  assert.equal(pickGame('skins', b.results), 'skins');
  const r = scoreRound(b, {});
  assert.equal(r.entries[0].team_id, 'b'); // 2 skins to 1, though A loses stroke play too
});

test('no-show teams are left out of the field', () => {
  const b = bundle({ teams: [team('a', ['A']), team('b', ['B']), team('c', ['C'])], scores: [sc('a', 1, 4), sc('b', 1, 5)] });
  const r = scoreRound(b, {});
  assert.equal(r.field, 2);
});

test('double-points round and show-up points', () => {
  const b = bundle({ extra: { season_weight: 2 }, teams: [team('a', ['A']), team('b', ['B'])], scores: [sc('a', 1, 3), sc('b', 1, 4)] });
  const r = scoreRound(b, { show_up_points: 1 });
  assert.deepEqual(r.entries.map(e => e.points), [4, 2]);
});

test('season: best N rounds, wins, head-to-head and partners', () => {
  const mk = (id, date, aScore, bScore) => bundle({ id, date, teams: [team('a', ['Chris', 'Jake']), team('b', ['Tara'])], scores: [sc('a', 1, aScore), sc('b', 1, bScore)] });
  const bundles = [mk('r1', '2027-04-01', 3, 4), mk('r2', '2027-04-08', 5, 4), mk('r3', '2027-04-15', 3, 4), mk('old', '2026-06-01', 3, 4)];
  const v = seasonView(bundles, { starts_on: '2027-01-01', ends_on: '2027-12-31', best_rounds: 2 });
  assert.equal(v.rounds.length, 3);
  const chris = v.standings.find(p => p.key === 'chris');
  assert.equal(chris.wins, 2);
  assert.equal(chris.points, 2);
  assert.deepEqual(chris.rivals.find(r => r.key === 'tara'), { key: 'tara', name: 'Tara', w: 2, l: 1, t: 0, played: 3 });
  assert.equal(chris.partners[0].name, 'Jake');
  assert.equal(chris.partners[0].rounds, 3);
  assert.equal(v.standings[0].pos, 1);
});

test('excluded rounds and date windows', () => {
  assert.equal(inSeason('2027-05-01', { starts_on: '2027-01-01', ends_on: null }), true);
  assert.equal(inSeason('2026-12-31', { starts_on: '2027-01-01' }), false);
  const b = bundle({ extra: { season_counts: 0 }, teams: [team('a', ['A']), team('b', ['B'])], scores: [sc('a', 1, 3), sc('b', 1, 4)] });
  assert.equal(seasonView([b], {}).rounds.length, 0);
});

test('rule text reads plainly', () => {
  assert.match(describeRule({}), /1 point for every player or team you finish ahead of/);
  assert.match(describeRule({ points_mode: 'place_table', points_table_json: '[5,3,2,1]', best_rounds: 8 }), /5, 3, 2, 1 points.*best 8 rounds/);
});

test('plans: orgs get full access unless set to a golf group tier', () => {
  assert.equal(planFor('free').id, 'full');
  assert.equal(planFor(undefined).id, 'full');
  assert.equal(planFor('nonsense').id, 'full');
  assert.equal(planFor('full').extras, true);
  assert.equal(planFor('full').players, null);
  assert.equal(planFor('group_free').extras, false);
  assert.equal(planFor('group_free').players, 4);
  assert.equal(planFor('foursome').players, 4);
  assert.equal(planFor('crew').players, 16);
  assert.equal(planFor('league').players, null);
});

if (failed) { console.log(`\n${failed} season test(s) failed`); process.exit(1); }
console.log('\nAll season tests passed');
