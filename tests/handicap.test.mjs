// Handicap strokes by hole handicap, Stableford, net skins, the scramble
// team handicap and net ranking.
// Run with: node tests/handicap.test.mjs
import assert from 'node:assert/strict';
import { strokesOnHole, rankStrokeIndex, computeGameResults } from '../functions/_game_scoring.js';
import { scrambleHandicap, validateSetup } from '../functions/_setup_checks.js';
import { rankStrokePlay } from '../functions/_leaderboard_rank.js';
import { normalizeGames } from '../functions/_format_registry.js';

let failed = 0;
function test(name, fn) {
  try { fn(); console.log('PASS', name); }
  catch (e) { failed++; console.log('FAIL', name, '\n  ', e.message); }
}

const si18 = Object.fromEntries(Array.from({ length: 18 }, (_, i) => [i + 1, i + 1]));
const par4 = Object.fromEntries(Array.from({ length: 18 }, (_, i) => [i + 1, 4]));

test('strokes fall on the hardest holes', () => {
  assert.equal(strokesOnHole(10, 10, 18), 1);
  assert.equal(strokesOnHole(10, 11, 18), 0);
  assert.equal(strokesOnHole(20, 2, 18), 2);
  assert.equal(strokesOnHole(20, 3, 18), 1);
  assert.equal(strokesOnHole(0, 1, 18), 0);
  // Plus 2 gives back on the two easiest holes
  assert.equal(strokesOnHole(-2, 18, 18), -1);
  assert.equal(strokesOnHole(-2, 17, 18), -1);
  assert.equal(strokesOnHole(-2, 16, 18), 0);
  let total = 0;
  for (let s = 1; s <= 18; s++) total += strokesOnHole(27, s, 18);
  assert.equal(total, 27);
});

test('hole handicaps rank for 9 holes and need a full set', () => {
  const nine = { 1: 7, 2: 3, 3: 15, 4: 1, 5: 11, 6: 17, 7: 5, 8: 13, 9: 9 };
  const r = rankStrokeIndex(nine, 9);
  assert.equal(r[4], 1);
  assert.equal(r[6], 9);
  assert.equal(rankStrokeIndex({ 1: 1, 2: 1 }, 2), null);
  assert.equal(rankStrokeIndex({ 1: 1 }, 2), null);
  assert.equal(rankStrokeIndex(null, 18), null);
});

const teamsAB = [
  { id: 'a', team_name: 'A', handicap_strokes: 0 },
  { id: 'b', team_name: 'B', handicap_strokes: 1 },
];
const scoresOn = (hole, a, b) => [
  { team_id: 'a', hole_number: hole, strokes: a },
  { team_id: 'b', hole_number: hole, strokes: b },
];

test('match play gives the stroke on hole handicap 1 only', () => {
  const event = { enabled_games_json: '["match_play"]', holes: 18, use_handicaps: 1 };
  // B gets 1 stroke on SI 1. Hole 1 (SI 1): 5 vs 5 → B wins net. Hole 2: 4 vs 5 → A.
  const scores = [...scoresOn(1, 5, 5), ...scoresOn(2, 4, 5)];
  const r = computeGameResults({ event, teams: teamsAB, scores, manualPoints: [], parByHole: par4, hcpByHole: si18 });
  const pts = Object.fromEntries(r.match_play.map((x) => [x.team_id, x.points]));
  assert.equal(pts.a, 1);
  assert.equal(pts.b, 1);
});

test('without hole handicaps, whole strokes fall by the default order (FL-107)', () => {
  const event = { enabled_games_json: '["match_play"]', holes: 18, use_handicaps: 1 };
  const won = (hole) => {
    const r = computeGameResults({ event, teams: teamsAB, scores: scoresOn(hole, 5, 5), manualPoints: [], parByHole: par4 });
    return r.match_play.find((x) => x.team_id === 'b').points;
  };
  // All par 4s: the stroke is on the middle of the front nine, nowhere else.
  assert.deepEqual([1, 5, 14].map(won), [0.5, 1, 0.5]);
});

test('net skins use full handicaps; gross skins stay gross', () => {
  const event = { enabled_games_json: '["skins","net_skins"]', holes: 18, use_handicaps: 1 };
  const scores = [...scoresOn(1, 4, 4)];
  const r = computeGameResults({ event, teams: teamsAB, scores, manualPoints: [], parByHole: par4, hcpByHole: si18 });
  assert.equal(r.skins.find((x) => x.team_id === 'a').skins_won, 0);
  assert.equal(r.net_skins.find((x) => x.team_id === 'b').skins_won, 1);
});

test('Stableford points, gross and net', () => {
  const event = { enabled_games_json: '["stableford"]', holes: 18, use_handicaps: 0 };
  const scores = [
    ...scoresOn(1, 3, 4), // birdie 3, par 2
    ...scoresOn(2, 6, 7), // double bogey 0, triple 0
    ...scoresOn(3, 5, 5), // bogey 1, bogey 1
  ];
  let r = computeGameResults({ event, teams: teamsAB, scores, manualPoints: [], parByHole: par4, hcpByHole: si18 });
  assert.deepEqual(r.stableford.map((x) => [x.team_id, x.points]), [['a', 4], ['b', 3]]);
  r = computeGameResults({ event: { ...event, use_handicaps: 1 }, teams: teamsAB, scores, manualPoints: [], parByHole: par4, hcpByHole: si18 });
  // B gets a stroke on hole 1: net 3 = birdie, 3 points.
  assert.equal(r.stableford.find((x) => x.team_id === 'b').points, 4);
});

test('Stableford cannot be mixed with another main game', () => {
  assert.ok(normalizeGames(['stableford', 'stroke_play']).error);
  assert.deepEqual(normalizeGames(['stableford', 'net_skins']).games.sort(), ['net_skins', 'stableford']);
});

test('scramble team handicap allowances', () => {
  assert.equal(scrambleHandicap([10, 20]), 7); // 3.5 + 3
  assert.equal(scrambleHandicap([4, 8, 12, 20]), 6); // 1 + 1.6 + 1.8 + 2 = 6.4
  assert.equal(scrambleHandicap([10]), null);
});

test('net ranking uses the net field', () => {
  const rows = [
    { id: 'a', to_par: 2, net_to_par: 2, holes_completed: 18, last_updated: '1', _card_off: [1] },
    { id: 'b', to_par: 5, net_to_par: -1, holes_completed: 18, last_updated: '2', _card_off: [1] },
  ];
  rankStrokePlay(rows, 18, 'net_to_par');
  assert.equal(rows[0].id, 'b');
});

test('checks warn when handicap games have no hole handicaps', () => {
  const r = validateSetup({
    name: 'x', slug: 'x', holes: 18, courseId: 'c', pars: { ...par4, 1: 5 }, hcpIndex: {},
    games: ['stableford', 'net_skins'], scoringMode: 'distributed', teamSize: 1, useHandicaps: true,
    startType: 'standard', roster: [],
  });
  assert.ok(r.warnings.some((w) => /hole handicaps/.test(w.message)));
  const off = validateSetup({ name: 'x', slug: 'x', holes: 18, courseId: 'c', pars: { ...par4, 1: 5 },
    games: ['net_skins'], scoringMode: 'distributed', useHandicaps: false, startType: 'standard', roster: [] });
  assert.ok(off.warnings.some((w) => /Net skins uses handicaps/.test(w.message)));
});

if (failed) { console.log(`\n${failed} handicap test(s) failed`); process.exit(1); }
console.log('\nAll handicap tests passed');
