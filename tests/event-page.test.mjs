// FL-100: what the event page works out about teams, and what it warns about.
// Run: node tests/event-page.test.mjs
import assert from 'node:assert/strict';
import { progress, needs, openHoles, readList, scoringLinks, parText, listNames, count, isShotgun } from '../src/eventpage/helpers.js';

let passed = 0;
const t = (name, fn) => { try { fn(); passed += 1; } catch (e) { console.error(`FAIL ${name}`); throw e; } };
const holes = [4, 3, 5].map((par, i) => ({ hole_number: i + 1, par }));
const team = (x) => ({ id: x.team_name, players: [], scores: {}, starting_hole: null, ...x });

t('progress counts holes and strokes to par, on the holes played only', () => {
  assert.deepEqual(progress(team({ scores: { 1: { strokes: 5 }, 2: { strokes: 3 } } }), holes), { entered: 2, done: false, submitted: false, toPar: 1 });
  assert.deepEqual(progress(team({}), holes), { entered: 0, done: false, submitted: false, toPar: null });
  assert.equal(progress(team({ scores: { 1: 4, 2: 3, 3: 5 }, locked_at: 'x' }), holes).done, true);
  assert.deepEqual([null, 0, 2, -3].map(parText), ['', 'E', '+2', '-3']);
});
t('a starting hole is only missing in a shotgun, names only before scoring', () => {
  const shot = { status: 'draft', shotgun_start: 1, team_size: 4 };
  assert.deepEqual(needs(shot, team({ players: ['a', 'b'] })), ['hole', 'names']);
  assert.deepEqual(needs(shot, team({ players: ['a', 'b', 'c', 'd'], starting_hole: 1 })), []);
  assert.deepEqual(needs({ ...shot, shotgun_start: 0 }, team({ players: ['a', 'b', 'c', 'd'] })), []);
  assert.deepEqual(needs(shot, team({ starting_hole: 2, scores: { 1: { strokes: 4 } } })), []);
  assert.deepEqual(needs({ ...shot, status: 'completed' }, team({})), []);
  assert.equal(isShotgun({ start_type: 'shotgun' }), true);
});
t('open holes: free ones first, teams with a hole keep it, then two on a hole', () => {
  const list = [team({ team_name: 'A', starting_hole: 1 }), team({ team_name: 'B' }), team({ team_name: 'C' }), team({ team_name: 'D' }), team({ team_name: 'E' })];
  assert.deepEqual(openHoles(list, 3).map((x) => [x.team.team_name, x.hole]), [['B', 2], ['C', 3], ['D', 1], ['E', 2]]);
  assert.deepEqual(openHoles([], 18), []);
});
t('a pasted list: the bad line is named and the good ones are kept', () => {
  const r = readList('Magnolia, Mike, Dave\n\n, Ann, Ben\nHickory\n');
  assert.deepEqual(r.good, ['Magnolia, Mike, Dave', 'Hickory']);
  assert.deepEqual(r.bad, [{ line: 3, text: ', Ann, Ben', why: 'Line 3 has players but no team name.' }]);
  assert.deepEqual(readList('').good, []);
  assert.deepEqual(readList('Oak\tMike\tDave, Jr\t7').good, ['Oak, Mike, Dave  Jr, 7'], 'a copy from a spreadsheet');
  assert.equal(readList('\tAnn\tBen').bad.length, 1);
});
t('links and lists in words', () => {
  assert.equal(scoringLinks([{ team_name: 'Oak', access_token: 'k1' }, { team_name: 'Elm', access_token: 'k2' }], 'https://x.test'), 'Oak: https://x.test/score/k1\nElm: https://x.test/score/k2');
  assert.equal(listNames(['a']), 'a'); assert.equal(listNames(['a', 'b', 'c']), 'a, b and c'); assert.equal(listNames(['a', 'b', 'c', 'd', 'e', 'f']), 'a, b, c, d and 2 more');
  assert.deepEqual([count(1, 'team'), count(2, 'team'), count(2, 'team has', 'teams have')], ['1 team', '2 teams', '2 teams have']);
});
console.log(`event-page: ${passed} passed`);
