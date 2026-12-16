// Plan limits: what each plan lets an organizer do.
import assert from 'node:assert/strict';
import { PLAN_FEATURES, planInfo, countPlayers, seasonPlanCheck, featureNote } from '../functions/_plan_limits.js';
import { GROUP_PLANS } from '../functions/_season.js';

// Every plan has a feature list, and nothing else does.
assert.deepEqual(Object.keys(PLAN_FEATURES).sort(), Object.keys(GROUP_PLANS).sort());

// Unknown or old values are full access (the column default is 'free').
assert.equal(planInfo('free').id, 'full');
assert.equal(planInfo(undefined).features.sponsors, true);

// Each step up keeps what the plan below it had.
const ladder = ['group_free', 'foursome', 'crew', 'league', 'full'];
for (let i = 1; i < ladder.length; i++) {
  for (const [k, v] of Object.entries(PLAN_FEATURES[ladder[i - 1]])) {
    if (v) assert.ok(PLAN_FEATURES[ladder[i]][k], `${ladder[i]} lost ${k}`);
  }
}
assert.equal(planInfo('crew').features.branding, true);
assert.equal(planInfo('foursome').features.branding, false);
assert.equal(planInfo('league').features.custom_points, true);
assert.equal(planInfo('league').features.sponsors, false);

// Players: names across teams, once each; a team without names is one player.
assert.equal(countPlayers([
  { team_name: 'A', players_json: '["Ann","Bo"]' },
  { team_name: 'B', players_json: '["ann ","Cy"]' },
  { team_name: 'Solo', players_json: null },
]), 4);
assert.equal(countPlayers([]), 0);

// Season checks: only a change counts, owner is never blocked.
const org = { data: { access: { owner: false } } };
const owner = { data: { access: { owner: true } } };
const free = planInfo('group_free');
const placeNew = { points_mode: 'place_table', points_table_json: '[5,3,1]', best_rounds: 0 };
assert.equal((await seasonPlanCheck(org, free, placeNew, null))?.status, 403);
assert.equal(await seasonPlanCheck(owner, free, placeNew, null), null);
assert.equal(await seasonPlanCheck(org, free, placeNew, placeNew), null, 'renaming a season set up by the owner');
assert.equal((await seasonPlanCheck(org, free, { ...placeNew, points_mode: 'beat_field', best_rounds: 2 }, null))?.status, 403);
assert.equal(await seasonPlanCheck(org, planInfo('crew'), { points_mode: 'beat_field', best_rounds: 2 }, null), null);
assert.match(featureNote('Foursome', 'branding'), /Crew plan/);

console.log('All plan limit tests passed');
