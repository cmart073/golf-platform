// Setup wizard checks, roster parsing, start assignment, course matching
// and the Simplified Technical English rules text.
// Run with: node tests/setup.test.mjs
import assert from 'node:assert/strict';
import {
  validateSetup, parseRoster, assignShotgun, assignTeeTimes, formatTeeTime,
  normalizeCourseName, findMatchingCourse, allParsDefault, strokeIndexProblems,
  teamScoreFromPlayers,
} from '../functions/_setup_checks.js';
import { GAME_GUIDE, PRESETS, GAME_SIDES, guideKeyForGame, getPreset } from '../functions/_game_guide.js';
import { FORMATS } from '../functions/_format_registry.js';

let failed = 0;
function test(name, fn) {
  try { fn(); console.log('PASS', name); }
  catch (e) { failed++; console.log('FAIL', name, '\n  ', e.message); }
}

const pars18 = Object.fromEntries(Array.from({ length: 18 }, (_, i) => [i + 1, [4, 5, 3, 4, 4, 3, 5, 4, 4][i % 9]]));
const all4 = Object.fromEntries(Array.from({ length: 18 }, (_, i) => [i + 1, 4]));
const base = {
  name: 'Spring Scramble', slug: 'spring-scramble', date: '2027-04-10', today: '2027-01-01',
  holes: 18, courseId: 'c1', pars: pars18, parsConfirmed: false, hcpIndex: {},
  games: ['stroke_play'], scoringMode: 'distributed', teamSize: 4, useHandicaps: false,
  startType: 'standard', firstTeeTime: '08:00', roster: [],
};
const team = (n, hcp = 0) => ({ team_name: n, players: ['a', 'b'], handicap_strokes: hcp });
const steps = (list) => list.map((e) => e.step);
const msgs = (list) => list.map((e) => e.message).join(' | ');

// ── validateSetup ──────────────────────────────────────────
test('a complete setup has no errors', () => {
  const r = validateSetup({ ...base, roster: [team('A'), team('B')] });
  assert.deepEqual(r.errors, []);
});

test('missing name, bad slug and no course block the basics step', () => {
  const r = validateSetup({ ...base, name: ' ', slug: 'Bad Slug', courseId: '' });
  assert.equal(r.errors.length, 3);
  assert.ok(steps(r.errors).every((s) => s === 'basics'));
});

test('all par 4 is an error until confirmed', () => {
  assert.match(msgs(validateSetup({ ...base, pars: all4 }).errors), /par 4/);
  assert.doesNotMatch(msgs(validateSetup({ ...base, pars: all4, parsConfirmed: true }).errors), /par 4/);
});

test('repeated hole handicaps are an error', () => {
  const r = validateSetup({ ...base, hcpIndex: { 1: 1, 2: 1 } });
  assert.ok(r.errors.some((e) => e.step === 'basics'));
});

test('no games and stroke + match together are errors', () => {
  assert.ok(validateSetup({ ...base, games: [] }).errors.some((e) => e.step === 'games'));
  assert.match(msgs(validateSetup({ ...base, games: ['stroke_play', 'match_play'] }).errors), /not both/);
});

test('wolf with team links is blocked; with one scorer it is fine', () => {
  const four = ['A', 'B', 'C', 'D'].map((n) => team(n));
  assert.match(msgs(validateSetup({ ...base, games: ['stroke_play', 'wolf'], roster: four }).errors), /one scorer/);
  assert.deepEqual(validateSetup({ ...base, games: ['stroke_play', 'wolf'], scoringMode: 'single', roster: four, teamSize: 1 }).errors, []);
});

test('wolf needs 3 to score; other counts only get a heads-up', () => {
  const mk = (n) => Array.from({ length: n }, (_, i) => team(`T${i}`));
  const run = (n) => validateSetup({ ...base, games: ['stroke_play', 'wolf'], scoringMode: 'single', roster: mk(n) });
  assert.match(msgs(run(2).errors), /at least 3/);
  assert.deepEqual(run(3).errors, []);
  assert.deepEqual(run(6).errors, []);
  assert.match(msgs(run(3).warnings), /usually played with 4/);
  assert.match(msgs(run(6).warnings), /still scores/);
  assert.doesNotMatch(msgs(run(4).warnings), /Wolf/);
});

test('nine points, match play and nassau allow any count of 2 or more', () => {
  const mk = (n) => Array.from({ length: n }, (_, i) => team(`T${i}`));
  for (const g of ['nine_points', 'match_play', 'nassau']) {
    const games = g === 'match_play' ? ['match_play'] : ['stroke_play', g];
    assert.match(msgs(validateSetup({ ...base, games, scoringMode: 'single', roster: mk(1) }).errors), /at least 2/, g);
    for (const n of [2, 3, 4, 6]) assert.deepEqual(validateSetup({ ...base, games, scoringMode: 'single', roster: mk(n) }).errors, [], `${g} with ${n}`);
  }
});

test('empty roster only warns', () => {
  const r = validateSetup({ ...base, games: ['match_play'], scoringMode: 'single' });
  assert.deepEqual(r.errors, []);
  assert.ok(r.warnings.some((w) => w.step === 'roster'));
});

test('duplicate names and wild handicaps are errors', () => {
  const r = validateSetup({ ...base, roster: [team('A'), team('a'), team('B', 80)] });
  assert.match(msgs(r.errors), /share a name/);
  assert.match(msgs(r.errors), /handicap 80/);
});

test('shotgun over 36 groups on 18 holes is an error, over 18 warns', () => {
  const mk = (n) => Array.from({ length: n }, (_, i) => team(`T${i}`));
  assert.ok(validateSetup({ ...base, startType: 'shotgun', roster: mk(37) }).errors.some((e) => e.step === 'start'));
  const r = validateSetup({ ...base, startType: 'shotgun', roster: mk(20) });
  assert.ok(!r.errors.some((e) => e.step === 'start'));
  assert.match(msgs(r.warnings), /2 holes will have two groups/);
});

test('tee times need a first tee time', () => {
  assert.ok(validateSetup({ ...base, startType: 'tee_times', firstTeeTime: '' }).errors.some((e) => e.step === 'start'));
});

// ── parseRoster ────────────────────────────────────────────
test('team rows without header; trailing number is a starting hole', () => {
  const { rows, hasHeader } = parseRoster('Eagles, Ann, Bo, Cy, Di, 7\nHawks, Ed, Flo', { teamSize: 4 });
  assert.equal(hasHeader, false);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].starting_hole, 7);
  assert.deepEqual(rows[0].players, ['Ann', 'Bo', 'Cy', 'Di']);
  assert.equal(rows[1].starting_hole, null);
});

test('trailing number is a handicap when handicaps are on', () => {
  const { rows } = parseRoster('Eagles, Ann, Bo, 7', { teamSize: 2, useHandicaps: true });
  assert.equal(rows[0].handicap_strokes, 7);
  assert.equal(rows[0].starting_hole, null);
});

test('a team or player called by a number is not a row of headings', () => {
  for (const [word, size] of [['Team', 4], ['Group', 4], ['Player', 1], ['Team', 1], ['Division', 4], ['Flight', 2]]) {
    for (const rest of [', Ann, Ben', '', '\tAnn\tBen', ', Ann, Ben, 7']) {
      const raw = [1, 2, 3].map((n) => `${word} ${n}${rest}`).join('\n'); const { rows, hasHeader } = parseRoster(raw, { teamSize: size });
      assert.equal(hasHeader, false, raw); assert.deepEqual(rows.map((r) => r.team_name), [1, 2, 3].map((n) => `${word} ${n}`), raw);
    }
  }
  assert.equal(parseRoster('Team1, Ann\nTeam2, Ben').rows.length, 2); assert.equal(parseRoster('Team #1, Ann\nTeam #2, Ben').rows.length, 2);
  assert.equal(parseRoster('Team 1, Player 1, Player 2\nTeam 2, Player 3, Player 4').rows.length, 2, 'names still to come');
  assert.equal(parseRoster('Player 1, Player 2\nPlayer 3, Player 4', { teamSize: 2 }).rows.length, 2);
});

test('headings with numbered player columns are still headings', () => {
  for (const [head, line] of [['Team, Player 1, Player 2', 'Oak, Ann, Ben'], ['Player 1, Player 2', 'Ann, Ben'], ['Team name\tP1\tP2\tHcp', 'Oak\tAnn\tBen\t3'], ['Player 1, Player 2, Handicap', 'Ann, Ben, 4']]) {
    const { rows, hasHeader } = parseRoster(`${head}\n${line}`, { teamSize: 2 }); assert.equal(hasHeader, true, head); assert.equal(rows.length, 1); assert.deepEqual(rows[0].players, ['Ann', 'Ben'], head);
  }
});

// Sheets people really paste (Test Guy's find): a number in a heading says which
// player it's about, never that the line is a team.
test('every kind of numbered heading keeps its column, whatever the first one is', () => {
  const cols = [['Player 1', 'Player 2'], ['Player 1', 'HCP 1', 'Player 2', 'HCP 2'], ['Name 1', 'Hdcp 1', 'Name 2', 'Hdcp 2'], ['Golfer 1', 'Golfer 2'], ['P1', 'HCP1', 'P2', 'HCP2'], ['Player #1', 'Player #2'],
    ['Player1', 'Player2'], ['Name', 'Handicap', 'Name', 'Handicap'], ['Player 1 Name', 'Player 2 Name'], ['Player 1', 'Player 2', 'Hole #1'], ['Player 1', 'Player 2', 'Tee time 1'], ['Player 1', 'Player 2', 'Flight 1'], ['Player 1', 'Index 1', 'Player 2', 'Index 2', 'Tee time']];
  const value = (h, who) => (/hc|hdcp|handi|index/i.test(h) ? '12' : /hole/i.test(h) ? '4' : /time/i.test(h) ? '8:10 AM' : /flight/i.test(h) ? 'A' : /team|group/i.test(h) ? 'Oak' : who.shift());
  let n = 0;
  for (const first of ['Team', 'Team Name', 'Group', 'Team 1', 'Team #1', null]) for (const c of cols) for (const sep of [',', '\t', ', ']) for (const useHandicaps of [true, false]) {
    const head = first ? [first, ...c] : c; const lines = [['Ann', 'Ben'], ['Cal', 'Dee']].map((who) => { const w = [...who]; return head.map((h) => value(h, w)); });
    const raw = [head, ...lines].map((l) => l.join(sep)).join('\n'); const { rows } = parseRoster(raw, { teamSize: 2, useHandicaps });
    assert.deepEqual(rows.map((r) => r.players), [['Ann', 'Ben'], ['Cal', 'Dee']], raw); assert.equal(rows[0].team_name, first ? 'Oak' : 'Ann', raw);
    if (head.some((h) => /hole/i.test(h))) assert.equal(rows[0].starting_hole, 4); if (head.some((h) => /time/i.test(h))) assert.equal(rows[0].tee_time, '08:10'); if (head.some((h) => /hc|hdcp|handi|index/i.test(h))) assert.equal(rows[0].handicap_strokes, 12); n += 1;
  }
  assert.equal(n, 468);
  for (const x of ['Phone', 'Email', 'Entry fee', 'Notes']) assert.deepEqual(parseRoster(`Player 1, Player 2, ${x}\nAnn, Ben, x`, { teamSize: 2 }).rows.map((r) => r.team_name), ['Ann'], x); // read as before: what the column is isn't known
});

test('a first line that is a team is never lost, with names or without', () => {
  for (const [raw, first, n = 2] of [['Team 1, Ann, Ben\nOak, Cal, Dee', 'Team 1'], ['Hole 1, Ann, Ben\nHole 2, Cal, Dee', 'Hole 1'], ['Team 1, Player 1, Player 2\nTeam 2, Player 1, Player 2', 'Team 1'], ['Team 1, Player 1, Player 2', 'Team 1', 1], ['Player 1, A\nPlayer 2, B', 'Player 1'], ['Name 1\nName 2', 'Name 1'], ['Golfer 1, Golfer 2\nGolfer 3, Golfer 4', 'Golfer 1'], ['Team 1\nTeam 2', 'Team 1']]) {
    const { rows } = parseRoster(raw, { teamSize: 2 }); assert.equal(rows.length, n, raw); assert.equal(rows[0].team_name, first, raw);
  }
});

test('header row maps columns, tabs work, tee time parsed', () => {
  const raw = 'Team\tPlayer 1\tPlayer 2\tHandicap\tFlight\tTee time\nEagles\tAnn\tBo\t6\tA\t8:10';
  const { rows, hasHeader } = parseRoster(raw, { teamSize: 2 });
  assert.equal(hasHeader, true);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].handicap_strokes, 6);
  assert.equal(rows[0].flight, 'A');
  assert.equal(rows[0].tee_time, '08:10');
});

test('individual rows: name, handicap, flight', () => {
  const { rows } = parseRoster('Name, Handicap, Flight\nAna Ruiz, 12, A\nBen Cole, 18, B', { teamSize: 1 });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].team_name, 'Ana Ruiz');
  assert.deepEqual(rows[0].players, ['Ana Ruiz']);
  assert.equal(rows[1].handicap_strokes, 18);
  assert.equal(rows[1].flight, 'B');
});

test('individual rows without header', () => {
  const { rows } = parseRoster('Ana Ruiz, 12\nBen Cole', { teamSize: 1 });
  assert.equal(rows[0].handicap_strokes, 12);
  assert.deepEqual(rows[1].players, ['Ben Cole']);
});

test('blank input gives no rows', () => {
  assert.deepEqual(parseRoster('   \n\n').rows, []);
});

// ── start assignment ───────────────────────────────────────
test('shotgun spreads groups and doubles up on long holes', () => {
  const nine = assignShotgun(9, 18, pars18);
  assert.equal(new Set(nine.map((s) => s.hole)).size, 9);
  const twenty = assignShotgun(20, 18, pars18);
  assert.equal(twenty.length, 20);
  const b = twenty.filter((s) => s.group === 'B');
  assert.equal(b.length, 2);
  assert.ok(b.every((s) => pars18[s.hole] === 5));
});

test('tee times step by the interval and wrap midnight', () => {
  assert.deepEqual(assignTeeTimes(3, '8:00', 10), ['08:00', '08:10', '08:20']);
  assert.deepEqual(assignTeeTimes(2, '23:55', 10), ['23:55', '00:05']);
  assert.equal(formatTeeTime('13:05'), '1:05 PM');
});

// ── courses ────────────────────────────────────────────────
test('course names match despite suffixes, case and spaces', () => {
  assert.equal(normalizeCourseName('WeaverRidge Golf Club'), normalizeCourseName('weaverridge '));
  const list = [
    { id: 'a', name: 'WeaverRidge ', city: null, pars_checked: 0, event_count: 1 },
    { id: 'b', name: 'WeaverRidge', city: null, pars_checked: 1, event_count: 10 },
  ];
  assert.equal(findMatchingCourse(list, { name: 'WeaverRidge Golf Club' }).id, 'b');
  assert.equal(findMatchingCourse(list, { name: 'Pine Valley' }), null);
});

test('par and hole handicap helpers', () => {
  assert.equal(allParsDefault(all4, 18), true);
  assert.equal(allParsDefault(pars18, 18), false);
  assert.deepEqual(strokeIndexProblems({}, 18), []);
  const full = Object.fromEntries(Array.from({ length: 18 }, (_, i) => [i + 1, i + 1]));
  assert.deepEqual(strokeIndexProblems(full, 18), []);
  assert.ok(strokeIndexProblems({ ...full, 2: 1 }, 18).length > 0);
});

// ── presets and rules text ─────────────────────────────────
test('every preset uses known games and has rules', () => {
  const known = new Set(FORMATS.map((f) => f.id));
  for (const p of PRESETS) {
    for (const g of p.games) assert.ok(known.has(g), `${p.id}: unknown game ${g}`);
    assert.ok(GAME_GUIDE[p.rules_key], `${p.id}: no rules for ${p.rules_key}`);
    assert.ok(!(p.games.includes('stroke_play') && p.games.includes('match_play')), `${p.id}: stroke + match`);
    assert.equal(getPreset(p.id), p);
  }
});

test('every game in the registry has rules and a player count', () => {
  for (const f of FORMATS) {
    assert.ok(GAME_GUIDE[guideKeyForGame(f.id)], `no rules for ${f.id}`);
    assert.ok(GAME_SIDES[f.id], `no player count for ${f.id}`);
  }
});

test('preset defaults pass the checks with a matching roster', () => {
  for (const p of PRESETS) {
    const n = GAME_SIDES[p.games.find((g) => GAME_SIDES[g]?.ideal)]?.ideal || 4;
    const roster = Array.from({ length: n }, (_, i) => team(`T${i}`, p.use_handicaps ? 5 : 0));
    const r = validateSetup({ ...base, games: p.games, scoringMode: p.scoring_mode, teamSize: p.team_size, useHandicaps: p.use_handicaps, startType: p.start_type, roster });
    assert.deepEqual(r.errors, [], `${p.id}: ${msgs(r.errors)}`);
  }
});

// ASD-STE100: procedural sentences up to 20 words, descriptive up to 25.
// Steps are instructions; summary, scoring and notes are descriptions.
const words = (s) => s.split(/\s+/).filter(Boolean).length;
const sentences = (text) => text.split(/(?<=[.!?:])\s+/).filter(Boolean);
test('rules text keeps STE sentence lengths', () => {
  for (const [key, g] of Object.entries(GAME_GUIDE)) {
    for (const step of g.steps) for (const s of sentences(step)) assert.ok(words(s) <= 20, `${key} step too long (${words(s)}): ${s}`);
    for (const t of [g.summary, g.players, ...g.scoring, ...(g.notes || [])]) {
      for (const s of sentences(t)) assert.ok(words(s) <= 25, `${key} text too long (${words(s)}): ${s}`);
    }
  }
});

test('rules steps are instructions (start with a verb, not "you")', () => {
  for (const [key, g] of Object.entries(GAME_GUIDE)) {
    for (const step of g.steps) assert.doesNotMatch(step, /^(You|The player should)\b/i, `${key}: ${step}`);
  }
});

// ── Best ball / shamble ───────────────────────────────────
test('teamScoreFromPlayers adds the lowest scores', () => {
  assert.equal(teamScoreFromPlayers([5, 4, 6, 7], 1), 4);
  assert.equal(teamScoreFromPlayers([5, 4, 6, 7], 2), 9);
  assert.equal(teamScoreFromPlayers([5, null, 3], 2), 8);
  assert.equal(teamScoreFromPlayers(['', 4], 1), 4);
});
test('teamScoreFromPlayers waits for enough scores', () => {
  assert.equal(teamScoreFromPlayers([5, null, null, null], 2), null);
  assert.equal(teamScoreFromPlayers([], 1), null);
  assert.equal(teamScoreFromPlayers([4, 5], 0), null);
});
test('best ball: count must be less than team size', () => {
  const r = validateSetup({ ...base, teamSize: 2, ballsCounted: 2 });
  assert.match(msgs(r.errors), /at most 1 score/);
  const ok = validateSetup({ ...base, teamSize: 2, ballsCounted: 1 });
  assert.doesNotMatch(msgs(ok.errors), /at most/);
});
test('best ball: teams need enough named players', () => {
  const r = validateSetup({ ...base, teamSize: 4, ballsCounted: 2, roster: [{ team_name: 'A', players: ['x'] }, team('B')] });
  assert.match(msgs(r.errors), /player names for best ball/);
});
test('best ball and shamble presets', () => {
  for (const k of ['best_ball', 'shamble']) {
    const p = getPreset(k);
    assert.ok(p, k);
    assert.ok(p.balls_counted >= 1 && p.balls_counted < p.team_size, k);
    assert.ok(GAME_GUIDE[k], `${k} has rules`);
  }
});

if (failed) { console.log(`\n${failed} test(s) failed`); process.exit(1); }
console.log('\nAll setup tests passed');
