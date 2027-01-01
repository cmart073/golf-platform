// FL-95: the practice hole's sums. Run: node tests/practice.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PRACTICE_HOLES, freshPractice, matchText, numbers, saveHole, skinsText, tapScore, thru, toParText } from '../src/lib/practice.js';

const t = (name, fn) => { fn(); console.log('PASS', name); };
const N = ['Mike', 'Dave'];
const play = (...holes) => holes.reduce((p, s) => saveHole({ ...p, scores: s }, N), freshPractice());

t('every way three holes can go: match, skins and to par add up', () => {
  const S = [1, 3, 4, 5, 12];
  for (const a of S) for (const b of S) for (const c of S) for (const d of S) for (const e of S) for (const f of S) {
    const p = play([a, b], [c, d], [e, f]);
    const w = [[a, b], [c, d], [e, f]].map(([x, y]) => Math.sign(y - x));
    assert.equal(p.up, 1 + w[0] + w[1] + w[2]);
    assert.equal(p.skins[0] + p.skins[1] + p.carry, 5 + 1 + 3, 'no skin lost or made up');
    assert.deepEqual(p.toPar, [2 + a + c + e - 12, 3 + b + d + f - 12]);
    assert.equal(p.done, true);
    assert.equal(thru(p), 9);
  }
});

t('words', () => {
  assert.equal(play([3, 4]).said, 'Mike takes hole 7 and 2 skins.');
  assert.equal(play([4, 4]).said, 'Hole 7 is halved. 2 skins ride on the next one.');
  assert.equal(play([3, 4], [3, 3]).said, 'Hole 8 is halved. The skin rides on the next one.');
  assert.equal(play([3, 4], [3, 4]).said, 'Mike takes hole 8 and a skin.');
  assert.equal(matchText(play([4, 3]), N), 'All square thru 7');
  assert.equal(matchText(play([4, 3], [4, 3]), N), 'Dave 1 UP thru 8');
  assert.equal(skinsText(freshPractice(), N), 'Mike 3, Dave 2, 1 riding');
  assert.deepEqual([-2, 0, 3].map(toParText), ['\u22122', 'E', '+3']);
});

t('a tap is a score; the second one finishes the hole and brings the next', () => {
  let p = freshPractice(); assert.deepEqual(numbers(p), [3, 4, 5, 6]);
  p = tapScore(p, 1, 5, N); assert.deepEqual(p.scores, [null, 5]); assert.equal(p.said, 'Dave, hole 7: 5. Now Mike.'); assert.equal(p.at, 0);
  p = tapScore(p, 1, 4, N); assert.deepEqual(p.scores, [null, 4], 'put right'); assert.deepEqual(p.toPar, [2, 3], 'nothing counted yet');
  p = tapScore(p, 0, 3, N); assert.equal(p.said, 'Mike takes hole 7 and 2 skins.'); assert.equal(p.at, 1); assert.deepEqual(p.scores, [null, null]); assert.deepEqual(numbers(p), [2, 3, 4, 5]);
  assert.equal(tapScore(p, 0, 9, N), p, 'not on the pad');
  for (const [i, v] of [[0, 3], [1, 3], [0, 5], [1, 4]]) p = tapScore(p, i, v, N);
  assert.equal(p.done, true); assert.equal(tapScore(p, 0, 5, N), p); assert.equal(PRACTICE_HOLES.length, 3);
});

t('it never touches the network or the phone\u2019s storage', () => {
  for (const f of ['src/lib/practice.js', 'src/lib/startDraft.js', 'src/components/PracticeHole.jsx']) {
    assert.doesNotMatch(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), /fetch\(|api\.|Storage\./, f);
  }
});
