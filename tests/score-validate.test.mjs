// FL-16: hole stroke counts are checked, never quietly dropped.
// Run: node tests/score-validate.test.mjs
import assert from 'node:assert/strict';
import { parseStrokes, validateHoleScores } from '../functions/_score_validate.js';

const teams = [{ id: 'a', team_name: 'Alex' }, { id: 'b', team_name: 'Blair' }];
let n = 0;
const t = (name, fn) => { fn(); n++; };

t('parseStrokes good', () => {
  assert.equal(parseStrokes(4), 4);
  assert.equal(parseStrokes('4'), 4);
  assert.equal(parseStrokes(' 12 '), 12);
  assert.equal(parseStrokes(1), 1);
  assert.equal(parseStrokes(20), 20);
});
t('parseStrokes bad', () => {
  for (const v of [0, 21, '0', '21', '44', '4.5', 4.5, '', ' ', '4abc', 'abc', null, undefined, -3, '-3', '1e1', NaN, {}, [4]]) {
    assert.equal(parseStrokes(v), null, `expected null for ${JSON.stringify(v)}`);
  }
});
t('two good scores', () => {
  const r = validateHoleScores([{ team_id: 'a', strokes: '4' }, { team_id: 'b', strokes: 5 }], teams);
  assert.deepEqual(r, { ok: true, scores: [{ team_id: 'a', strokes: 4 }, { team_id: 'b', strokes: 5 }] });
});
t('one good score is fine (partial hole)', () => {
  assert.equal(validateHoleScores([{ team_id: 'b', strokes: 3 }], teams).ok, true);
});
t('0 names the player', () => {
  const r = validateHoleScores([{ team_id: 'a', strokes: 4 }, { team_id: 'b', strokes: 0 }], teams);
  assert.equal(r.ok, false);
  assert.match(r.error, /1 to 20/);
  assert.match(r.error, /Blair: 0/);
});
t('21 fails', () => assert.equal(validateHoleScores([{ team_id: 'a', strokes: 21 }], teams).ok, false));
t('junk fails', () => {
  for (const v of ['4.5', '', '4abc', null]) assert.equal(validateHoleScores([{ team_id: 'a', strokes: v }], teams).ok, false);
});
t('unknown player fails', () => assert.equal(validateHoleScores([{ team_id: 'z', strokes: 4 }], teams).ok, false));
t('duplicate player fails', () => {
  const r = validateHoleScores([{ team_id: 'a', strokes: 4 }, { team_id: 'a', strokes: 5 }], teams);
  assert.equal(r.ok, false);
  assert.match(r.error, /Alex has two scores/);
});
t('more scores than players fails', () => {
  assert.equal(validateHoleScores([{ team_id: 'a', strokes: 4 }, { team_id: 'b', strokes: 4 }, { team_id: 'a', strokes: 4 }], teams).ok, false);
});
t('empty or not a list fails', () => {
  assert.equal(validateHoleScores([], teams).ok, false);
  assert.equal(validateHoleScores(null, teams).ok, false);
  assert.equal(validateHoleScores(['x'], teams).ok, false);
});
console.log(`score-validate: ${n} checks passed`);
