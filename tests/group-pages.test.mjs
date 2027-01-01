// FL-101: what the group's page works out for itself. Pure rules.
// Run: node tests/group-pages.test.mjs
import assert from 'node:assert/strict';
import { toggleGame, holesIn, leaderLine, wonLine, fours, sideNote, splitTitle, canSplit, isEmpty, isLate } from '../src/group/helpers.js';
import { FIELD_GAMES, autoGroups } from '../functions/_play_groups.js';
let n = 0; const t = (name, f) => { f(); n += 1; console.log('PASS', name); };

t('one main game at a time, side games on top, Bingo as three', () => {
  assert.deepEqual(toggleGame(['stroke_play', 'skins'], 'match_play'), ['skins', 'match_play']);
  assert.deepEqual(toggleGame(['match_play'], 'match_play'), []);
  assert.deepEqual(toggleGame(['stroke_play'], 'bingo'), ['stroke_play', 'bingo', 'bango', 'bongo']);
  assert.deepEqual(toggleGame(['stroke_play', 'bingo', 'bango', 'bongo'], 'bingo'), ['stroke_play']);
});
const now = (over = {}) => ({ holes: 9, games: ['stroke_play'], pars: { 1: 4, 2: 3, 3: 5 }, teams: [{ name: 'Mike', strokes: 0, scores: { 1: 5, 2: 3 } }, { name: 'Dave', strokes: 0, scores: { 1: 6 } }], ...over });
t('holes in counts holes everyone has; the leader only when strokes decide it and nobody gets any', () => {
  assert.equal(holesIn(now()), 1); assert.equal(holesIn(now({ teams: [] })), 0);
  assert.equal(leaderLine(now()), 'Mike leads at +1');
  assert.equal(leaderLine(now({ teams: [{ name: 'Mike', strokes: 0, scores: { 1: 4 } }, { name: 'Dave', strokes: 0, scores: { 2: 3 } }] })), 'Mike and Dave are level at even');
  assert.equal(leaderLine(now({ games: ['match_play'] })), ''); assert.equal(leaderLine(now({ teams: [{ name: 'Mike', strokes: 3, scores: { 1: 4 } }, { name: 'Dave', strokes: 0, scores: { 1: 4 } }] })), '');
  assert.equal(leaderLine(now({ teams: [{ name: 'Mike', strokes: 0, scores: { 1: 4 } }, { name: 'Dave', strokes: 0, scores: {} }] })), '');
});
t('nobody scored on it, and its day has passed', () => {
  const r = (scores, more) => ({ status: 'live', date: '2026-12-24', teams: [{ scores: {} }, { scores }], ...more });
  assert.ok(isEmpty(r({}))); assert.ok(!isEmpty(r({ 4: 5 }))); assert.ok(!isEmpty(r({}, { status: 'draft' })));
  assert.ok(isLate(r({}), '2026-12-25')); assert.ok(!isLate(r({}), '2026-12-24')); assert.ok(!isLate(r({}), undefined)); assert.ok(!isLate(r({}, { date: null }), '2026-12-25')); assert.ok(!isLate(r({}, { status: 'draft' }), '2026-12-25'));
});
t('who won', () => { assert.equal(wonLine({ winners: ['Mike', 'Dave'], matches: true, field: 4 }), 'Mike and Dave won'); assert.equal(wonLine({ winners: ['Mike', 'Dave', 'Tom', 'Joe'], matches: true, field: 4 }), wonLine({ winners: ['Mike', 'Dave', 'Tom', 'Joe'], field: 4 })); assert.equal(wonLine({ winners: ['Mike'] }), 'Mike won'); assert.equal(wonLine({ winners: ['Mike', 'Dave'] }), 'Mike and Dave tied'); assert.equal(wonLine({ winners: [] }), 'No winner'); });
t('the split shown is the split made', () => {
  for (let k = 5; k <= 21; k++) {
    const names = Array.from({ length: k }, (_, i) => `P${i}`);
    const made = autoGroups(names.map((x, i) => ({ id: x, team_name: x, created_at: String(i).padStart(4, '0') })), 4, 'entry').map((g) => g.team_ids);
    assert.deepEqual(fours(names), made, `${k} players`);
  }
  assert.equal(splitTitle([[1, 2, 3, 4], [5, 6, 7, 8]]), 'Two groups of four'); assert.equal(splitTitle([[1, 2, 3, 4], [5, 6]]), 'Two groups');
  assert.deepEqual(['stroke_play', 'stableford', 'skins', 'net_skins', 'nine_points'].filter((g) => canSplit([g])), FIELD_GAMES); assert.ok(!canSplit(['skins', 'wolf']));
});
t('side games beside a main game: a line says which one decides', () => {
  assert.equal(sideNote(['stroke_play', 'nassau']), 'Stroke play decides who won. Nassau is on the side.');
  assert.equal(sideNote(['skins', 'match_play']), 'Match play decides who won. Skins are on the side.');
  assert.equal(sideNote(['stroke_play', 'nassau', 'skins', 'bingo', 'bango', 'bongo']), 'Stroke play decides who won. Skins, Nassau and Bingo Bango Bongo are on the side.');
  for (const one of [['stroke_play'], ['nassau'], ['nassau', 'skins'], []]) assert.equal(sideNote(one), '');
});
console.log(`${n} checks`);
