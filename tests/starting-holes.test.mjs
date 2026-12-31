// FL-60: a team's own starting hole is a shotgun start, which comes with the
// Outing plans. Group plans may set hole 1 or clear it, keep a saved hole,
// or use holes when the event is a shotgun or the round has play groups.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  startingHoleAllowed, checkStartingHoles, cloneStartingHole, shotgunHoleBody, shotgunHoleNote, planInfo,
} from '../functions/_plan_limits.js';
import { showStartingHoles } from '../src/lib/startingHoles.js';

const OUTING = ['full', 'outing', 'outing_onsite', 'course_season'];
const standard = { start_type: 'standard', shotgun_start: 0 };
const shotgun = { start_type: 'shotgun', shotgun_start: 1 };

// Outing plans: any hole.
for (const id of OUTING) for (const h of [1, 7, 18]) assert.equal(startingHoleAllowed(planInfo(id), standard, false, h), true, `${id} ${h}`);
// Group plans, no groups, standard start: 7 refused, 1 and clear fine.
for (const id of ['group_free', 'foursome', 'crew', 'league']) {
  assert.equal(startingHoleAllowed(planInfo(id), standard, false, 7), false, `${id} 7`);
  assert.equal(startingHoleAllowed(planInfo(id), standard, false, 1), true, `${id} 1`);
  assert.equal(startingHoleAllowed(planInfo(id), standard, false, null), true, `${id} clear`);
  // Same as saved: kept.
  assert.equal(startingHoleAllowed(planInfo(id), standard, false, 7, 7), true, `${id} saved`);
  assert.equal(startingHoleAllowed(planInfo(id), standard, false, 9, 7), false, `${id} change`);
  // Grandfathered shotgun event.
  assert.equal(startingHoleAllowed(planInfo(id), shotgun, false, 7), true, `${id} shotgun`);
  assert.equal(startingHoleAllowed(planInfo(id), { shotgun_start: 1 }, false, 7), true, `${id} shotgun flag`);
}
// Play groups: Crew and League yes, Foursome/Free no (no feature).
assert.equal(startingHoleAllowed(planInfo('league'), standard, true, 10), true);
assert.equal(startingHoleAllowed(planInfo('crew'), standard, true, 10), true);
assert.equal(startingHoleAllowed(planInfo('foursome'), standard, true, 10), false);
assert.equal(startingHoleAllowed(planInfo('group_free'), standard, true, 10), false);

// Refusal wording and upgrade fields.
assert.match(shotgunHoleNote(planInfo('league')), /Split the round into groups/);
assert.doesNotMatch(shotgunHoleNote(planInfo('foursome')), /Split the round/);
const fb = shotgunHoleBody(planInfo('foursome'));
assert.equal(fb.plan_limit, true); assert.equal(fb.book_plan, 'outing'); assert.equal(fb.group_plan, true);
assert.equal(fb.upgrade, 'crew'); assert.equal(fb.current_plan, 'foursome');
assert.equal(shotgunHoleBody(planInfo('group_free')).upgrade, 'crew');
assert.equal(shotgunHoleBody(planInfo('league')).upgrade, undefined);
assert.match(shotgunHoleBody(planInfo('league'), 'Remove the hole numbers at the end of each line.').error, /Remove the hole numbers/);

// checkStartingHoles with a fake D1.
function fakeDb({ plan, event = standard, groups = false, noTable = false }) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      return {
        bind() { return this; },
        async first() {
          calls.push(sql);
          if (/group_plan/.test(sql)) return { group_plan: plan };
          if (/start_type/.test(sql)) return event;
          if (/play_groups/.test(sql)) { if (noTable) throw new Error('no such table: play_groups'); return groups ? { x: 1 } : null; }
          return null;
        },
      };
    },
  };
}
const ctx = (db, owner = false) => ({ env: { DB: db }, data: { access: { owner } } });
async function status(res) { return res ? res.status : null; }

assert.equal(await status(await checkStartingHoles(ctx(fakeDb({ plan: 'league' })), 'e', [{ hole: 7 }])), 403);
assert.equal(await status(await checkStartingHoles(ctx(fakeDb({ plan: 'league' })), 'e', [{ hole: 1 }, { hole: null }])), null);
assert.equal(await status(await checkStartingHoles(ctx(fakeDb({ plan: 'league', groups: true })), 'e', [{ hole: 10 }])), null);
assert.equal(await status(await checkStartingHoles(ctx(fakeDb({ plan: 'league', noTable: true })), 'e', [{ hole: 10 }])), 403);
assert.equal(await status(await checkStartingHoles(ctx(fakeDb({ plan: 'outing' })), 'e', [{ hole: 7 }])), null);
assert.equal(await status(await checkStartingHoles(ctx(fakeDb({ plan: 'league', event: shotgun })), 'e', [{ hole: 7 }])), null);
assert.equal(await status(await checkStartingHoles(ctx(fakeDb({ plan: 'league' }), true), 'e', [{ hole: 7 }])), null);
assert.equal(await status(await checkStartingHoles(ctx(fakeDb({ plan: 'foursome', groups: true })), 'e', [{ hole: 4 }])), 403);
// Same as saved: no DB read at all.
const quiet = fakeDb({ plan: 'league' });
assert.equal(await status(await checkStartingHoles(ctx(quiet), 'e', [{ hole: 7, saved: 7 }])), null);
assert.equal(quiet.calls.length, 0);
const body = await (await checkStartingHoles(ctx(fakeDb({ plan: 'foursome' })), 'e', [{ hole: 3 }])).json();
assert.equal(body.book_plan, 'outing'); assert.equal(body.upgrade, 'crew');

// Clone / rematch mapper: drops holes a group plan wouldn't allow.
assert.equal(cloneStartingHole(planInfo('league'), false, null, false, 7), null);
assert.equal(cloneStartingHole(planInfo('league'), false, null, true, 7), 7);
assert.equal(cloneStartingHole(planInfo('league'), false, null, false, 1), 1);
assert.equal(cloneStartingHole(planInfo('league'), true, null, false, 7), 7);
assert.equal(cloneStartingHole(planInfo('outing'), false, null, false, 7), 7);
assert.equal(cloneStartingHole(planInfo('foursome'), false, null, true, 7), null);
assert.equal(cloneStartingHole(planInfo('league'), false, null, false, null), null);

// Teams card shows the Starting hole box only when it can be used.
const lg = planInfo('league');
assert.equal(showStartingHoles({ plan: lg, owner: false, event: standard, teams: [{}] }), false);
assert.equal(showStartingHoles({ plan: lg, owner: true, event: standard, teams: [{}] }), true);
assert.equal(showStartingHoles({ plan: planInfo('outing'), owner: false, event: standard, teams: [] }), true);
assert.equal(showStartingHoles({ plan: lg, owner: false, event: shotgun, teams: [] }), true);
assert.equal(showStartingHoles({ plan: lg, owner: false, event: standard, teams: [{ play_group_id: 'pg_1' }] }), true);
assert.equal(showStartingHoles({ plan: planInfo('foursome'), owner: false, event: standard, teams: [{ play_group_id: 'pg_1' }] }), false);
assert.equal(showStartingHoles({ plan: lg, owner: false, event: standard, teams: [{ starting_hole: 5 }] }), true);
assert.equal(showStartingHoles({ plan: lg, owner: false, event: standard, teams: [{ starting_hole: 1 }] }), false);

// Guard: every route that saves a starting hole checks it first.
const E = 'functions/manage/api/events/[eventId]';
for (const f of ['teams/index.js', 'teams/bulk.js', 'teams/import.js', 'teams/[teamId]/starting-hole.js']) {
  const src = readFileSync(`${E}/${f}`, 'utf8');
  assert.match(src, /checkStartingHoles\(/, `${f} checks starting holes`);
  const check = src.indexOf('checkStartingHoles(context');
  const writes = ['await db.batch(', '.run()'].map((w) => src.indexOf(w)).filter((i) => i > 0);
  assert.ok(check > 0 && check < Math.min(...writes), `${f} checks before writing`);
}
const clone = readFileSync(`${E}/clone.js`, 'utf8');
assert.match(clone, /cloneStartingHole\(/, 'clone maps starting holes');

console.log('starting-holes tests passed');
