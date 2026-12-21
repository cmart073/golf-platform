// FL-72: strokes for net, saved-course cards, per-player prices, the
// last-day keep line, and the public course search staying off the
// course data services. Run: node tests/free-round-extras.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanStart, applySavedCourse, cleanCourseQuery, MAX_STROKES } from '../functions/_free_start.js';
import { strokesOnHole, rankStrokeIndex } from '../functions/_game_scoring.js';
import { perPlayerLine, UPGRADE_OPTIONS } from '../src/lib/plans.js';
import { hoursLeft, keepLine } from '../src/lib/freeKeep.js';
import { GROUP_PLANS } from '../functions/_season.js';

const t = (name, fn) => { fn(); console.log('PASS', name); };

t('strokes go to one player, 0 to 36', () => {
  assert.deepEqual(cleanStart({ player1: 'A', player2: 'B' }).handicaps, [0, 0]);
  assert.deepEqual(cleanStart({ player1: 'A', player2: 'B', strokes_to: 2, strokes_count: 6 }).handicaps, [0, 6]);
  assert.deepEqual(cleanStart({ player1: 'A', player2: 'B', player3: 'C', strokes_to: 3, strokes_count: 36 }).handicaps, [0, 0, 36]);
  assert.ok(cleanStart({ player1: 'A', player2: 'B', strokes_to: 3, strokes_count: 6 }).error);
  assert.ok(cleanStart({ player1: 'A', player2: 'B', strokes_to: 1, strokes_count: MAX_STROKES + 1 }).error);
  assert.ok(cleanStart({ player1: 'A', player2: 'B', strokes_to: 1, strokes_count: 2.5 }).error);
  assert.deepEqual(cleanStart({ player1: 'A', player2: 'B', strokes_to: 9, strokes_count: 0 }).handicaps, [0, 0]);
});

t('strokes land on the hardest holes when the card has hole handicaps', () => {
  const hcp = { 1: 7, 2: 1, 3: 9, 4: 3, 5: 5, 6: 2, 7: 8, 8: 4, 9: 6 };
  const rank = rankStrokeIndex(hcp, 9);
  const got = Array.from({ length: 9 }, (_, i) => strokesOnHole(3, rank[i + 1], 9));
  // 3 strokes: the three hardest holes (index 1, 2, 3 = holes 2, 6, 4).
  assert.deepEqual(got, [0, 1, 0, 1, 0, 1, 0, 0, 0]);
});

t('saved course card sets pars and hole handicaps; 9 of 18 holes', () => {
  const start = cleanStart({ player1: 'A', player2: 'B', holes: 9, course_id: 'crs_abc123', pars: [3, 3, 3, 3, 3, 3, 3, 3, 3] });
  assert.equal(start.courseId, 'crs_abc123');
  const card = { name: 'Pine Hills', pars: [4, 5, 3, 4, 4, 5, 3, 4, 4, 4, 5, 3, 4, 4, 5, 3, 4, 4], hcp: [5, 1, 17, 9, 3, 11, 15, 7, 13, 6, 2, 18, 10, 4, 12, 16, 8, 14] };
  const out = applySavedCourse(start, card);
  assert.deepEqual(out.pars, card.pars.slice(0, 9));
  assert.deepEqual(out.hcpIndex, card.hcp.slice(0, 9));
  assert.equal(out.course, 'Pine Hills');
  assert.ok(applySavedCourse(start, null).error);
  // A bad course id is ignored, never sent to the database.
  assert.equal(cleanStart({ player1: 'A', player2: 'B', course_id: "x' OR 1=1" }).courseId, null);
});

t('course search query: 3+ letters, wildcards stripped', () => {
  assert.equal(cleanCourseQuery('ab'), null);
  assert.equal(cleanCourseQuery('  Pine%_ '), 'Pine');
  assert.equal(cleanCourseQuery(null), null);
});

t('per-player price is rounded down and comes from the plan list', () => {
  assert.equal(perPlayerLine('foursome'), `about $${Math.floor(GROUP_PLANS.foursome.price / 4)} each for four`);
  assert.equal(perPlayerLine('foursome'), 'about $7 each for four');
  assert.equal(perPlayerLine('crew'), 'about $4 each for 16');
  assert.equal(perPlayerLine('league'), '');
  assert.ok(UPGRADE_OPTIONS.every((o) => o.adds.length === 3));
});

t('last-day keep line', () => {
  const now = Date.parse('2026-12-21T00:00:00Z');
  assert.equal(hoursLeft('2026-12-21T05:10:00Z', now), 6);
  assert.equal(hoursLeft('2026-12-23T00:00:00Z', now), null);
  assert.equal(hoursLeft('2026-12-20T00:00:00Z', now), null);
  assert.equal(keepLine(1), 'Clears in 1 hour. Keep your rounds for $29 a season.');
});

t('the public course route never touches the course data services or their key', () => {
  const src = readFileSync(new URL('../functions/api/public/courses.js', import.meta.url), 'utf8')
    + readFileSync(new URL('../functions/_free_start.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /app_settings|golfcourseapi|_course_data|GOLF_COURSE_API_KEY|overpass/i);
  assert.match(readFileSync(new URL('../functions/api/public/courses.js', import.meta.url), 'utf8'), /hit\(env\.DB/);
});

t('web manifest is linked and complete', () => {
  const m = JSON.parse(readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8'));
  assert.equal(m.short_name, 'Fairways Live');
  assert.equal(m.start_url, '/');
  assert.equal(m.display, 'standalone');
  assert.ok(m.icons.some((i) => i.sizes === '512x512'));
  assert.match(readFileSync(new URL('../index.html', import.meta.url), 'utf8'), /<link rel="manifest" href="\/manifest\.webmanifest" \/>/);
});

// Review (Dec 21): the public course search leaves out every group plan's
// typed courses (Free, Foursome, Crew, League, Trip, held starts included).
{
  const { GROUP_PLAN_IDS } = await import('../functions/_season.js');
  const src = readFileSync(new URL('../functions/_free_start.js', import.meta.url), 'utf8');
  const line = src.split('\n').find((l) => l.includes('COALESCE(o.group_plan') && l.includes('NOT IN'));
  assert.ok(line, 'saved course SQL filters group plans');
  for (const id of GROUP_PLAN_IDS) assert.ok(line.includes(`'${id}'`), `course search leaves out ${id}`);
  console.log('PASS public course search leaves out every group plan');
}
