// FL-62: a Free group held by an open upgrade request plays its next round
// inside the same group; everyone else keeps the FL-18 rule.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { planInfo, rematchAllowed } from '../functions/_plan_limits.js';
import { defaultSeason } from '../functions/_season.js';

const free = planInfo('group_free');
const held = '2027-01-01T00:00:00.000Z';

// Gate table.
assert.equal(rematchAllowed(free, null), false, 'Free, no request: rematch stays paid');
assert.equal(rematchAllowed(free, undefined), false);
assert.equal(rematchAllowed(free, ''), false);
assert.equal(rematchAllowed(free, held), true, 'Free, held: next round allowed');
for (const id of ['foursome', 'crew', 'league']) {
  assert.equal(rematchAllowed(planInfo(id), null), true, `${id} rematch as before`);
  assert.equal(rematchAllowed(planInfo(id), held), true);
}
assert.equal(rematchAllowed(null, held), false);

// Server wiring: round.js asks holdUntil only for Free, refuses another
// round's source_slug for a held Free group, and keeps the player cap.
const round = fs.readFileSync(new URL('../functions/api/score/match/[scorerToken]/round.js', import.meta.url), 'utf8');
assert.match(round, /rematchAllowed\(plan, held\)/);
assert.match(round, /plan\.id === 'group_free' \? await holdUntil\(db, event\.org_id\)/);
assert.match(round, /body\.source_slug != null && body\.source_slug !== event\.slug\) return upgradeNeeded/);
assert.match(round, /plan\.players != null && countPlayers/);
const ctx = fs.readFileSync(new URL('../functions/api/score/match/[scorerToken]/context.js', import.meta.url), 'utf8');
assert.match(ctx, /can_play_next: !!\(free\.free && free\.held && event\.status === 'completed' && !group\)/);

// Scorer screen: held copy and button, and the new-free-round link hidden then.
const ui = fs.readFileSync(new URL('../src/pages/MatchScorer.jsx', import.meta.url), 'utf8');
assert.match(ui, /Play the next round/);
assert.match(ui, /canPlayNext = !canRematch && !!ctx\.can_play_next/);
assert.match(ui, /!canRematch && !canPlayNext && \(/);

// December season name.
assert.deepEqual(defaultSeason(new Date('2026-12-05T15:00:00Z')), { name: '2026-27 Season', starts_on: '2026-12-01', ends_on: '2027-12-31' });
assert.deepEqual(defaultSeason(new Date('2027-12-31T20:00:00Z')), { name: '2027-28 Season', starts_on: '2027-12-01', ends_on: '2028-12-31' });
assert.equal(defaultSeason(new Date('2026-06-10T15:00:00Z')).name, '2026 Season');
assert.equal(defaultSeason(new Date('2027-01-01T03:00:00Z')).name, '2026-27 Season', 'Dec 31 evening CT is still December');

console.log('free-held-rematch tests passed');
