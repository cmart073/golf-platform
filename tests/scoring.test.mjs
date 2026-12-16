// Scoring, ranking and offline-safety tests. Run with: node tests/scoring.test.mjs
import assert from 'node:assert/strict';
import { computeGameResults, getHoleOrder, stablefordPoints } from '../functions/_game_scoring.js';
import { rankStrokePlay, cardOffTotals } from '../functions/_leaderboard_rank.js';
import { positionLabels, formatEventDate } from '../src/lib/leaderboard.js';

let failed = 0;
function test(name, fn) {
  try { fn(); console.log('PASS', name); }
  catch (e) { failed++; console.log('FAIL', name, '\n  ', e.message); }
}

const T = (id) => ({ id, team_name: id.toUpperCase(), handicap_strokes: 0 });
const sc = (team_id, hole_number, strokes) => ({ team_id, hole_number, strokes });
const event = (games, holes = 18) => ({ enabled_games_json: JSON.stringify(games), holes });

// ── Stroke play side game ───────────────────────────────────
test('stroke play: ranks by score against par for holes played, unplayed last', () => {
  const par = { 1: 4, 2: 3, 3: 5 };
  const r = computeGameResults({ event: event(['stroke_play'], 3), parByHole: par,
    teams: [T('none'), T('two'), T('one')], scores: [
      sc('two', 1, 3), sc('two', 2, 4),      // -1 +1 = E thru 2
      sc('one', 1, 3),                       // -1 thru 1
    ], manualPoints: [] }).stroke_play;
  assert.deepEqual(r.map(x => x.team_id), ['one', 'two', 'none']);
  assert.equal(r[0].net_to_par, -1);
  assert.equal(r[1].net_to_par, 0);
  assert.equal(r[1].gross_strokes, 7);
  assert.equal(r[2].holes_scored, 0);
});

// ── Skins ───────────────────────────────────────────────────
test('skins: outright low score wins the hole', () => {
  const r = computeGameResults({ event: event(['skins'], 3), teams: [T('a'), T('b')], scores: [
    sc('a', 1, 3), sc('b', 1, 4), sc('a', 2, 4), sc('b', 2, 3), sc('a', 3, 4), sc('b', 3, 5),
  ], manualPoints: [] });
  const won = Object.fromEntries(r.skins.map(x => [x.team_id, x.skins_won]));
  assert.deepEqual(won, { a: 2, b: 1 });
  assert.equal(r.skins_unresolved_carry, 0);
});

test('skins: ties carry over to the next outright winner', () => {
  const r = computeGameResults({ event: event(['skins'], 3), teams: [T('a'), T('b')], scores: [
    sc('a', 1, 4), sc('b', 1, 4), sc('a', 2, 4), sc('b', 2, 4), sc('a', 3, 3), sc('b', 3, 4),
  ], manualPoints: [] });
  const a = r.skins.find(x => x.team_id === 'a');
  assert.equal(a.skins_won, 3);
  const h3 = r.skins_detail.find(d => d.hole_number === 3);
  assert.equal(h3.carry_pot, 3);
  assert.deepEqual(h3.holes_collected, [1, 2, 3]);
});

test('skins: a tie on the last hole is reported as unresolved', () => {
  const r = computeGameResults({ event: event(['skins'], 2), teams: [T('a'), T('b')], scores: [
    sc('a', 1, 3), sc('b', 1, 4), sc('a', 2, 4), sc('b', 2, 4),
  ], manualPoints: [] });
  assert.equal(r.skins_unresolved_carry, 1);
});

test('skins: a hole is pending until two teams have scored it', () => {
  const r = computeGameResults({ event: event(['skins'], 2), teams: [T('a'), T('b')], scores: [
    sc('a', 1, 3), sc('b', 1, 4), sc('a', 2, 3),
  ], manualPoints: [] });
  assert.equal(r.skins_detail.find(d => d.hole_number === 2).status, 'pending');
});

test('skins: shotgun start resolves carryovers in play order', () => {
  assert.deepEqual(getHoleOrder(7, 9), [7, 8, 9, 1, 2, 3, 4, 5, 6]);
  // Tie on 9, then A wins hole 1 in play order and collects both.
  const scores = [];
  for (let h = 1; h <= 9; h++) {
    const aWins = h === 1;
    scores.push(sc('a', h, aWins ? 3 : 4), sc('b', h, 4));
  }
  scores.find(s => s.team_id === 'a' && s.hole_number === 8).strokes = 3; // A wins 8 outright
  const r = computeGameResults({ event: event(['skins'], 9), teams: [T('a'), T('b')], scores,
    manualPoints: [], holeOrder: getHoleOrder(7, 9) });
  const h1 = r.skins_detail.find(d => d.hole_number === 1);
  assert.equal(h1.winner_team_id, 'a');
  assert.deepEqual(h1.holes_collected, [9, 1]);
});

// ── Jeff Martin (Modified Stableford scramble) ──────────────
test('stableford points table', () => {
  assert.deepEqual([2, 1, 0, -1, -2, -3, -4].map(stablefordPoints), [0, 1, 2, 3, 4, 5, 6]);
});

test('jeff martin: your-hole takes one stroke off and ranks by points', () => {
  const parByHole = { 1: 4, 2: 5, 3: 3 };
  const r = computeGameResults({
    event: event(['jeff_martin'], 3), teams: [T('a'), T('b')], manualPoints: [], parByHole,
    scores: [sc('a', 1, 4), sc('a', 2, 5), sc('a', 3, 3), sc('b', 1, 3), sc('b', 2, 5), sc('b', 3, 3)],
    yourHoles: [{ team_id: 'a', hole_number: 2, player_index: 1 }],
  });
  const [first, second] = r.jeff_martin;
  // A: par(2) + birdie via your-hole(3) + par(2) = 7. B: birdie(3) + par + par = 7.
  assert.equal(first.points, 7);
  assert.equal(second.points, 7);
  const a = r.jeff_martin.find(x => x.team_id === 'a');
  assert.equal(a.your_hole_count, 1);
  assert.equal(a.birdies, 1);
});

test('jeff martin: unscored holes count as nothing yet', () => {
  const r = computeGameResults({ event: event(['jeff_martin'], 3), teams: [T('a')], manualPoints: [],
    parByHole: { 1: 4, 2: 4, 3: 4 }, scores: [sc('a', 1, 3)] });
  assert.equal(r.jeff_martin[0].points, 3);
  assert.equal(r.jeff_martin[0].holes_scored, 1);
});

// ── Leaderboard ranking and ties ────────────────────────────
function row(id, to_par, holes_completed, byHole, last_updated = '2026-07-03T15:00:00Z') {
  return { id, to_par, holes_completed, last_updated, _card_off: cardOffTotals(byHole, 18) };
}
const card = (back9) => { const b = {}; for (let h = 1; h <= 18; h++) b[h] = h > 9 ? back9[h - 10] : 4; return b; };

test('ranking: lower to-par first, then more holes played', () => {
  const rows = rankStrokePlay([row('x', -2, 9, {}), row('y', -3, 9, {}), row('z', -2, 12, {})], 18);
  assert.deepEqual(rows.map(r => r.id), ['y', 'z', 'x']);
  assert.ok(rows.every(r => !('_card_off' in r)));
});

test('ranking: teams that have not started go last with no place', () => {
  const rows = rankStrokePlay([row('none', 0, 0, {}, null), row('over', 3, 4, {}), row('even', 0, 2, {})], 18);
  assert.deepEqual(rows.map(r => r.id), ['even', 'over', 'none']);
  assert.deepEqual(positionLabels(rows, { holes: 18, scoreOf: r => r.to_par }).map(p => p.label), ['1', '2', '–']);
});

test('ranking: finished ties split by matching cards (back 9 even, better last 6 wins)', () => {
  const worseBack = card([3, 4, 4, 4, 4, 4, 4, 4, 5]); // last 6 = 25
  const betterBack = card([4, 4, 4, 4, 4, 4, 4, 4, 4]); // last 6 = 24
  const rows = rankStrokePlay([row('a', 0, 18, worseBack, '2026-07-03T14:00:00Z'), row('b', 0, 18, betterBack)], 18);
  assert.deepEqual(rows.map(r => r.id), ['b', 'a']);
  assert.ok(!rows[1].card_off_tied);
  assert.deepEqual(positionLabels(rows, { holes: 18, scoreOf: r => r.to_par }).map(p => p.label), ['1', '2']);
});

test('ranking: identical cards stay tied and show T1', () => {
  const same = card([4, 4, 4, 4, 4, 4, 4, 4, 4]);
  const rows = rankStrokePlay([row('a', 0, 18, same), row('b', 0, 18, same)], 18);
  assert.equal(rows[1].card_off_tied, true);
  assert.deepEqual(positionLabels(rows, { holes: 18, scoreOf: r => r.to_par }).map(p => p.label), ['T1', 'T1']);
});

test('positions: in-progress teams on the same score share a place', () => {
  const teams = [
    { to_par: -4, holes_completed: 10 },
    { to_par: -2, holes_completed: 12 },
    { to_par: -2, holes_completed: 9 },
    { to_par: 1, holes_completed: 9 },
  ];
  assert.deepEqual(positionLabels(teams, { holes: 18, scoreOf: t => t.to_par }).map(p => p.label), ['1', 'T2', 'T2', '4']);
});

test('positions: Jeff Martin ties go by points alone', () => {
  const teams = [{ jm_points: 30, holes_completed: 18 }, { jm_points: 30, holes_completed: 18 }, { jm_points: 25, holes_completed: 18 }];
  const labels = positionLabels(teams, { holes: 18, scoreOf: t => t.jm_points, cardOff: false }).map(p => p.label);
  assert.deepEqual(labels, ['T1', 'T1', '3']);
});

test('event dates read as "Jul 3, 2026" without shifting the day', () => {
  assert.equal(formatEventDate('2026-07-03'), 'Jul 3, 2026');
  assert.equal(formatEventDate('2026-01-01'), 'Jan 1, 2026');
  assert.equal(formatEventDate('Saturday'), 'Saturday');
  assert.equal(formatEventDate(null), '');
});

if (failed) { console.log(`${failed} failed`); process.exitCode = 1; }
