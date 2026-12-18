// How the course played (FL-33).
// Run: node tests/hole-stats.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  holeStats, hardestEasiest, boardHoleStats, seasonHoleStats, vsParText, SEASON_COURSE_MAX,
} from '../functions/_hole_stats.js';

const t = (name, fn) => { fn(); console.log('PASS', name); };
const par = { 1: 4, 2: 5, 3: 3, 4: 4 };
const r = (team_id, hole_number, strokes) => ({ team_id, hole_number, strokes });

const field = [
  // hole 1 (par 4): 5, 5, 4 -> avg 4.7, +0.7
  r('a', 1, 5), r('b', 1, 5), r('c', 1, 4),
  // hole 2 (par 5): 4, 4, 5 -> avg 4.3, -0.7, 2 birdies
  r('a', 2, 4), r('b', 2, 4), r('c', 2, 5),
  // hole 3 (par 3): 5, 3, 3 -> avg 3.7, +0.7, 1 double
  r('a', 3, 5), r('b', 3, 3), r('c', 3, 3),
  // hole 4: only 2 teams -> left out
  r('a', 4, 4), r('b', 4, 4),
];

t('averages, vs par, birdie and double counts, rounded to 1 decimal', () => {
  const s = holeStats(field, par);
  assert.deepEqual(s.map(h => h.hole), [1, 2, 3]);
  assert.deepEqual(s[0], { hole: 1, par: 4, teams: 3, avg: 4.7, vs_par: 0.7, birdies: 0, doubles: 0 });
  assert.deepEqual(s[1], { hole: 2, par: 5, teams: 3, avg: 4.3, vs_par: -0.7, birdies: 2, doubles: 0 });
  assert.equal(s[2].doubles, 1);
});

t('holes with fewer than 3 teams are skipped; minTeams can change', () => {
  assert.ok(!holeStats(field, par).some(h => h.hole === 4));
  assert.ok(holeStats(field, par, { minTeams: 2 }).some(h => h.hole === 4));
});

t('missing par, bad strokes and repeat rows are ignored', () => {
  const s = holeStats([r('a', 9, 4), r('b', 9, 4), r('c', 9, 4), r('a', 1, 0), r('a', 1, 'x'), ...field, r('a', 1, 9)], par);
  assert.ok(!s.some(h => h.hole === 9));
  assert.equal(s[0].teams, 3);
  assert.equal(s[0].avg, 4.7);
});

t('hardest and easiest; ties go to the lower hole', () => {
  const he = hardestEasiest(holeStats(field, par));
  assert.deepEqual(he.hardest, { hole: 1, par: 4, vs_par: 0.7 });
  assert.deepEqual(he.easiest, { hole: 2, par: 5, vs_par: -0.7 });
});

t('fewer than 2 qualifying holes or all equal -> no hardest/easiest', () => {
  assert.deepEqual(hardestEasiest([]), { hardest: null, easiest: null });
  assert.deepEqual(hardestEasiest(holeStats(field.slice(0, 3), par)), { hardest: null, easiest: null });
  const flat = holeStats([r('a', 1, 4), r('b', 1, 4), r('c', 1, 4), r('a', 2, 5), r('b', 2, 5), r('c', 2, 5)], par);
  assert.deepEqual(hardestEasiest(flat), { hardest: null, easiest: null });
});

t('board block: null with no qualifying hole; never carries team names', () => {
  assert.equal(boardHoleStats([r('a', 1, 4)], par), null);
  const b = boardHoleStats(field, par);
  assert.equal(b.holes.length, 3);
  assert.equal(b.hardest.hole, 1);
  assert.ok(!/team_id|team_name/.test(JSON.stringify(b)));
});

t('season: grouped by course, rounds counted, unnamed courses skipped, capped', () => {
  const bundle = (id, course_id, scores) => ({ event: { id, course_id }, scores, parByHole: par });
  const s = seasonHoleStats([
    bundle('e1', 'c1', [r('a', 1, 5), r('b', 1, 5)]),
    bundle('e2', 'c1', [r('a', 1, 4), r('c', 1, 5)]),
    bundle('e3', 'c2', field),
    bundle('e4', null, field),
    bundle('e5', 'c9', field),
  ], { c1: 'Weaver Ridge', c2: 'Kellogg' });
  assert.equal(s.length, 2);
  const wr = s.find(c => c.course === 'Weaver Ridge');
  assert.equal(wr.rounds, 2);
  // Same team id in two rounds counts twice (different rounds).
  assert.equal(wr.holes[0].teams, 4);
  assert.equal(wr.holes[0].avg, 4.8);
  const many = Array.from({ length: 15 }, (_, i) => bundle(`x${i}`, `k${i}`, field));
  const names = Object.fromEntries(many.map((b, i) => [`k${i}`, `Course ${i}`]));
  assert.equal(seasonHoleStats(many, names).length, SEASON_COURSE_MAX);
});

t('vs par words', () => {
  assert.equal(vsParText(0.8), '+0.8');
  assert.equal(vsParText(-0.4), '-0.4');
  assert.equal(vsParText(0), 'even');
});

t('wiring: leaderboard sends hole_stats only from the visible board; season gates by plan', () => {
  const lb = readFileSync(new URL('../functions/api/public/org/[orgSlug]/event/[eventSlug]/leaderboard.js', import.meta.url), 'utf8');
  assert.match(lb, /boardHoleStats\(allScores, parMap\)/);
  // The hidden reply is built before any stats and must not mention them.
  const hiddenReply = lb.slice(lb.indexOf('if (board.hidden)'), lb.indexOf('const multi ='));
  assert.ok(!hiddenReply.includes('hole_stats'));
  const season = readFileSync(new URL('../functions/api/public/org/[orgSlug]/season.js', import.meta.url), 'utf8');
  assert.match(season, /plan\.extras \? \{ course_stats: course_stats \|\| \[\] \} : \{ course_stats_locked: true \}/);
});
