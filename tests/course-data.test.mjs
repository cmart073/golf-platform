// Course data: name matching, GolfCourseAPI scorecards, OpenStreetMap holes,
// and the one-call lookup with a fake API and cache.
// Run with: node tests/course-data.test.mjs
import assert from 'node:assert/strict';
import {
  normName, nameScore, rankCandidates, gcaScorecard, defaultTee, osmHoles, findScorecard, displayName, gcaSearch, gcaDailyCap,
} from '../functions/_course_data.js';
import { courseMeta } from '../functions/manage/api/orgs/[orgId]/courses.js';

let failed = 0;
const queue = [];
function test(name, fn) { queue.push([name, fn]); }

// Shape of GET /v1/courses/{id}, from the GolfCourseAPI docs.
const holes18 = (pars, hcp, yds) => pars.map((p, i) => ({ par: p, handicap: hcp[i], yardage: yds[i] }));
const P = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5, 4, 4, 3, 4, 5];
const H = [7, 11, 17, 1, 13, 5, 15, 9, 3, 8, 16, 2, 6, 12, 10, 18, 14, 4];
const Y = P.map((p) => p * 90);
const KELLOGG = {
  id: 'abc12345', club_name: 'Kellogg Golf Course', course_name: 'Kellogg Golf Course',
  location: { city: 'Peoria', state: 'IL', country: 'United States', latitude: 40.756, longitude: -89.665 },
  tees: {
    male: [
      { tee_name: 'Blue', course_rating: 71.2, slope_rating: 125, total_yards: 6640, number_of_holes: 18, par_total: 72, holes: holes18(P, H, Y.map((y) => y + 40)) },
      { tee_name: 'White', course_rating: 69.5, slope_rating: 120, total_yards: 6290, number_of_holes: 18, par_total: 72, holes: holes18(P, H, Y) },
    ],
    female: [
      { tee_name: 'Red', course_rating: 71.0, slope_rating: 118, total_yards: 5300, number_of_holes: 18, par_total: 72, holes: holes18(P, H, Y.map((y) => y - 60)) },
    ],
  },
};

test('normName drops golf words and punctuation', () => {
  assert.equal(normName('Kellogg Golf Course - 18 Hole'), 'kellogg 18 hole');
  assert.equal(normName("St. Andrew's G.C."), normName('St Andrews GC'));
});

test('nameScore prefers the right course', () => {
  assert.ok(nameScore('Kellogg Golf Course', 'Kellogg GC') > nameScore('Kellogg Creek Country Club', 'Kellogg GC') - 0.01);
  assert.ok(nameScore('Weaver Ridge', 'WeaverRidge Golf Club') >= 0.75 || nameScore('Weaver Ridge Golf Club', 'Weaver Ridge') >= 0.75);
  assert.ok(nameScore('Pebble Beach', 'Kellogg') < 0.5);
});

test('rankCandidates puts the nearby same-name course first', () => {
  const hits = [
    { source_id: 'far00001', club_name: 'Kellogg Golf Course', course_name: 'Kellogg Golf Course', city: 'Kellogg', state: 'ID', lat: 47.53, lng: -116.13 },
    { source_id: 'near0001', club_name: 'Kellogg Golf Course', course_name: 'Kellogg Golf Course', city: 'Peoria', state: 'IL', lat: 40.756, lng: -89.665 },
  ];
  const r = rankCandidates(hits, { name: 'Kellogg Golf Course', lat: 40.75, lng: -89.66, state: 'IL' });
  assert.equal(r[0].source_id, 'near0001');
  assert.ok(r[0].score - r[1].score >= 0.15);
  assert.ok(r[0].distance_km < 3);
});

test('displayName does not repeat the club name', () => {
  assert.equal(displayName('Kellogg Golf Course', 'Kellogg Golf Course'), 'Kellogg Golf Course');
  assert.equal(displayName('Pinehurst Resort', 'No. 2'), 'Pinehurst Resort – No. 2');
});

test('gcaScorecard reads pars, hole handicaps, yards and ratings', () => {
  const card = gcaScorecard(KELLOGG);
  assert.equal(card.tees.length, 3);
  const white = card.tees.find((t) => t.tee_name === 'White');
  assert.equal(white.pars[4], 5);
  assert.equal(white.hcp[4], 1);
  assert.equal(white.yards[3], 270);
  assert.equal(white.slope_rating, 120);
  assert.equal(card.lat, 40.756);
});

test('defaultTee picks the men’s tee nearest 6,300 yards', () => {
  assert.equal(defaultTee(gcaScorecard(KELLOGG).tees).tee_name, 'White');
  assert.equal(defaultTee([]), null);
});

test('osmHoles needs 9 holes and a clean handicap set', () => {
  const els = Array.from({ length: 9 }, (_, i) => ({ type: 'way', tags: { golf: 'hole', ref: String(i + 1), par: String(P[i]), handicap: '3' } }));
  const r = osmHoles(els);
  assert.equal(r.holes, 9);
  assert.equal(r.pars[4], 5);
  assert.deepEqual(r.hcp, {}); // all "3", so dropped
  assert.equal(osmHoles(els.slice(0, 5)), null);
});

test('courseMeta keeps only sane values', () => {
  assert.deepEqual(courseMeta({ source: 'gca', source_id: 'ABC12345', tee_name: 'White', course_rating: 69.5, slope_rating: 120, lat: 40.7, lng: -89.6 }),
    { source: 'gca', source_id: 'abc12345', tee_name: 'White', course_rating: 69.5, slope_rating: 120, lat: 40.7, lng: -89.6 });
  assert.deepEqual(courseMeta({ source: 'evil', source_id: '../x', slope_rating: 400, course_rating: 5 }), {});
});

// A fake D1 that is enough for the cache and settings table.
function fakeDb(settings = {}) {
  const cache = new Map();
  return {
    cache,
    prepare(sql) {
      const st = { args: [] };
      st.bind = (...a) => { st.args = a; return st; };
      st.first = async () => {
        if (/FROM app_settings/.test(sql)) { const v = settings.golfcourseapi_key; return v ? { value: v } : null; }
        if (/FROM course_data_cache/.test(sql)) { const r = cache.get(st.args[0]); return r || null; }
        return null;
      };
      st.run = async () => {
        if (/course_data_cache/.test(sql) && /INSERT/.test(sql)) cache.set(st.args[0], { key: st.args[0], body: st.args[1], fetched_at: st.args[2], expires_at: st.args[3] });
        return { success: true };
      };
      st.all = async () => ({ results: [] });
      return st;
    },
  };
}

test('findScorecard fills the card from the course database, then from cache', async () => {
  const calls = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (String(url).includes('/search')) return new Response(JSON.stringify({ courses: [KELLOGG] }), { status: 200 });
    if (String(url).includes('/courses/abc12345')) return new Response(JSON.stringify({ course: KELLOGG }), { status: 200 });
    return new Response('nope', { status: 500 });
  };
  try {
    const env = { DB: fakeDb({ golfcourseapi_key: 'test_key_123456' }) };
    const r = await findScorecard(env, { name: 'Kellogg Golf Course', lat: 40.75, lng: -89.66 });
    assert.equal(r.found, true);
    assert.equal(r.source, 'gca');
    assert.equal(r.default_tee, 'male:White');
    const n = calls.length;
    const again = await findScorecard(env, { name: 'Kellogg Golf Course', lat: 40.75, lng: -89.66 });
    assert.equal(again.found, true);
    assert.equal(calls.length, n, 'second lookup must come from the cache');
  } finally { globalThis.fetch = real; }
});

test('findScorecard without a key says so and does not call the course database', async () => {
  const real = globalThis.fetch;
  let gca = 0;
  globalThis.fetch = async (url) => { if (String(url).includes('golfcourseapi')) gca++; return new Response('{"elements":[]}', { status: 200 }); };
  try {
    const r = await findScorecard({ DB: fakeDb() }, { name: 'Kellogg Golf Course' });
    assert.equal(r.found, false);
    assert.equal(r.configured, false);
    assert.equal(gca, 0);
  } finally { globalThis.fetch = real; }
});

test('GolfCourseAPI calls stop at the daily cap and fall back to the map', async () => {
  const real = globalThis.fetch;
  let gca = 0;
  globalThis.fetch = async (url) => {
    if (String(url).includes('golfcourseapi')) { gca++; return new Response(JSON.stringify({ courses: [] }), { status: 200 }); }
    return new Response('{"elements":[]}', { status: 200 });
  };
  try {
    const env = { DB: fakeDb({ golfcourseapi_key: 'test_key_123456' }), GCA_DAILY_CAP: '2' };
    await gcaSearch(env, 'first course');
    await gcaSearch(env, 'second course');
    await assert.rejects(() => gcaSearch(env, 'third course'), (e) => e.code === 'rate_limited');
    assert.equal(gca, 2, 'no call past the cap');
    const r = await findScorecard(env, { name: 'Another Course' });
    assert.equal(r.gca_error, 'rate_limited');
    assert.equal(gca, 2);
  } finally { globalThis.fetch = real; }
});

test('a 429 from GolfCourseAPI stops calls for the rest of the day', async () => {
  const real = globalThis.fetch;
  let gca = 0;
  globalThis.fetch = async (url) => {
    if (String(url).includes('golfcourseapi')) { gca++; return new Response('slow down', { status: 429 }); }
    return new Response('{"elements":[]}', { status: 200 });
  };
  try {
    const env = { DB: fakeDb({ golfcourseapi_key: 'test_key_123456' }) };
    await assert.rejects(() => gcaSearch(env, 'first course'), (e) => e.code === 'rate_limited');
    await assert.rejects(() => gcaSearch(env, 'second course'), (e) => e.code === 'rate_limited');
    assert.equal(gca, 1);
    assert.equal(gcaDailyCap({}), 30);
  } finally { globalThis.fetch = real; }
});

for (const [name, fn] of queue) {
  try { await fn(); console.log('PASS', name); }
  catch (e) { failed++; console.log('FAIL', name, '\n  ', e.message); }
}
if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nAll course data tests passed');
