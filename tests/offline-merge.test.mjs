// FL-83: a second offline save of the same group-card hole adds to the
// queued one instead of replacing it (since FL-81 only changed boxes are sent).
// Run: node tests/offline-merge.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mergeMatchScores, mergeMatchPayload } from '../src/offline/merge.js';

const A = 'tm_a', B = 'tm_b', C = 'tm_c';

// Two partial saves of one hole: both teams survive, newest value wins.
let m = mergeMatchScores([{ team_id: A, strokes: 4 }, { team_id: B, strokes: 5 }], [{ team_id: B, strokes: 6 }]);
assert.deepEqual(m, [{ team_id: A, strokes: 4 }, { team_id: B, strokes: 6 }]);

// A team new in the second save is added after the queued ones.
m = mergeMatchScores([{ team_id: A, strokes: 4 }], [{ team_id: C, strokes: 3 }, { team_id: A, strokes: 5 }]);
assert.deepEqual(m, [{ team_id: A, strokes: 5 }, { team_id: C, strokes: 3 }]);

assert.deepEqual(mergeMatchScores([], [{ team_id: A, strokes: 4 }]), [{ team_id: A, strokes: 4 }]);
assert.deepEqual(mergeMatchScores(undefined, [{ team_id: A, strokes: 4 }]), [{ team_id: A, strokes: 4 }]);
assert.deepEqual(mergeMatchScores([{ team_id: A, strokes: 4 }], []), [{ team_id: A, strokes: 4 }]);
assert.deepEqual(mergeMatchScores([{ strokes: 4 }, null], [{ team_id: B, strokes: 2 }]), [{ team_id: B, strokes: 2 }]);
// One item per team: never a duplicate-team 400 from the server.
m = mergeMatchScores([{ team_id: A, strokes: 4 }, { team_id: A, strokes: 7 }], [{ team_id: A, strokes: 5 }]);
assert.equal(m.length, 1);

const p = mergeMatchPayload(
  { scorerToken: 'old', hole_number: 3, scores: [{ team_id: A, strokes: 4 }, { team_id: B, strokes: 5 }] },
  { scorerToken: 'tok', hole_number: 3, scores: [{ team_id: B, strokes: 6 }] },
);
assert.equal(p.scorerToken, 'tok');
assert.equal(p.hole_number, 3);
assert.deepEqual(p.scores, [{ team_id: A, strokes: 4 }, { team_id: B, strokes: 6 }]);

// Source guards.
const scorer = readFileSync(new URL('../src/offline/scorer.js', import.meta.url), 'utf8');
const mh = scorer.slice(scorer.indexOf('export async function submitMatchHole'), scorer.indexOf('export async function submitPlayersHole'));
assert.equal((mh.match(/merge: mergeMatchPayload/g) || []).length, 2, 'both match_hole enqueues merge');
assert.ok(mh.indexOf('findPending(') > 0 && mh.indexOf('findPending(') < mh.indexOf('api.submitMatchHole'), 'checks the queue before the live call');
const th = scorer.slice(scorer.indexOf('export async function submitTeamHole'), scorer.indexOf('export async function submitMatchHole'));
const ph = scorer.slice(scorer.indexOf('export async function submitPlayersHole'));
assert.doesNotMatch(th, /merge:/, 'team_hole sends its one value: replace');
assert.doesNotMatch(ph, /merge:/, 'players_hole sends every player: replace');

const queue = readFileSync(new URL('../src/offline/queue.js', import.meta.url), 'utf8');
const enq = queue.slice(queue.indexOf('export async function enqueue'), queue.indexOf('export async function findPending'));
assert.match(enq, /entry\.merge/, 'enqueue uses the merge function');
const seed = enq.slice(enq.indexOf('const seed'), enq.indexOf('};', enq.indexOf('const seed')));
assert.doesNotMatch(seed, /merge/, 'merge function is never stored in IndexedDB');
const sync = readFileSync(new URL('../src/offline/sync.js', import.meta.url), 'utf8');
assert.match(sync, /const fresh = await markStatus\(entry\.id, 'syncing'\)/, 'drain re-reads the row when it marks it syncing');
assert.match(sync, /handler\(fresh\.payload\)/, 'drain sends the fresh payload, not the stale snapshot');
console.log('PASS offline queue merges partial group-card saves');
