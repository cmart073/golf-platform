// Shared scorer link (Crew, Trip): a phone sends only the boxes it changed,
// so a stale phone can't undo another cart's newer correction on a hole.
// Run: node tests/scorer-changed-only.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/pages/MatchScorer.jsx', import.meta.url), 'utf8');
const start = src.indexOf('const handleSaveHole');
assert.ok(start > 0, 'handleSaveHole found');
const body = src.slice(start, src.indexOf('submitMatchHoleQueued', start));

assert.match(body, /const loaded = t\.scores\[selectedHole\]/, 'compares each box to the loaded score');
assert.match(body, /raw === String\(loaded\)\) continue/, 'skips boxes the phone did not change');
assert.match(body, /has no changes/, 'nothing changed: no save, moves on');
const queued = src.slice(src.indexOf('outcome.queued', start), src.indexOf('await load()', src.indexOf('outcome.queued', start)));
assert.match(queued, /setCtx\(/, 'offline save updates the loaded baseline');
console.log('PASS scorer sends only changed boxes');
