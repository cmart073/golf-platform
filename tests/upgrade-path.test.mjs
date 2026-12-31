// FL-58: every plan gate offers the plan that unlocks it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  featureNote, playersNote, featureUpgrade, playersUpgrade, featureDenyBody, playersDenyBody,
  nextGroupPlan, GROUP_LADDER, planInfo, requireFeature,
} from '../functions/_plan_limits.js';
import { canMoveUp } from '../functions/_upgrade_request.js';
import { optionsAbove, UPGRADE_OPTIONS } from '../src/lib/plans.js';

const org = { data: { access: { owner: false } } };

// Notes no longer end with a dead-end "ask us" line.
assert.equal(featureNote('League', 'sponsors'), "Sponsor logos come with the Outing plan. You're on League.");
assert.equal(playersNote(planInfo('crew')), 'Your Crew plan covers up to 16 players in an event.');

// Ladder.
assert.deepEqual(GROUP_LADDER, ['group_free', 'foursome', 'crew', 'league']);
assert.equal(nextGroupPlan('group_free'), 'foursome');
assert.equal(nextGroupPlan('crew'), 'league');
assert.equal(nextGroupPlan('league'), null);
assert.equal(nextGroupPlan('full'), null);

// Sponsors always point at booking an Outing.
assert.deepEqual(featureUpgrade('league', 'sponsors'), { book_plan: 'outing', group_plan: true });
assert.deepEqual(featureUpgrade('crew', 'sponsors'), { book_plan: 'outing', group_plan: true });
// Other features: the first ladder plan that has it.
assert.deepEqual(featureUpgrade('foursome', 'branding'), { upgrade: 'crew', current_plan: 'foursome' });
assert.deepEqual(featureUpgrade('group_free', 'rematch'), { upgrade: 'foursome', current_plan: 'group_free' });
assert.deepEqual(featureUpgrade('crew', 'custom_points'), { upgrade: 'league', current_plan: 'crew' });
assert.deepEqual(featureUpgrade('crew', 'leagues'), { upgrade: 'league', current_plan: 'crew' });
assert.deepEqual(featureUpgrade('full', 'branding'), {});
// Player caps: the first plan with room.
// FL-68: Free takes 4, so a 5th player needs Crew.
assert.deepEqual(playersUpgrade(planInfo('group_free')), { upgrade: 'crew', current_plan: 'group_free' });
assert.deepEqual(playersUpgrade(planInfo('foursome')), { upgrade: 'crew', current_plan: 'foursome' });
assert.deepEqual(playersUpgrade(planInfo('crew')), { upgrade: 'league', current_plan: 'crew' });
assert.deepEqual(playersUpgrade(planInfo('league')), {});

// 403 bodies.
const b = featureDenyBody(planInfo('crew'), 'custom_points');
assert.equal(b.plan_limit, true);
assert.equal(b.upgrade, 'league');
assert.match(b.error, /League plan/);
assert.equal(playersDenyBody(planInfo('crew')).upgrade, 'league');
const res = await requireFeature(org, planInfo('league'), 'sponsors');
const body = await res.json();
assert.equal(res.status, 403);
assert.equal(body.book_plan, 'outing');
assert.equal(body.group_plan, true);

// Who can ask to move up, and what they see.
for (const id of ['group_free', 'foursome', 'crew']) assert.equal(canMoveUp(id), true, id);
for (const id of ['league', 'full', 'outing', 'course_season', 'nope']) assert.equal(canMoveUp(id), false, id);
assert.deepEqual(optionsAbove('group_free').map((o) => o.id), ['foursome', 'crew', 'league']);
assert.deepEqual(optionsAbove('foursome').map((o) => o.id), ['crew', 'league']);
assert.deepEqual(optionsAbove('crew').map((o) => o.id), ['league']);
assert.deepEqual(optionsAbove('league'), []);
assert.ok(UPGRADE_OPTIONS.some((o) => o.id === 'league' && o.price === '$149'));

// Outing at its limit carries the Course Season line.
const lim = readFileSync(new URL('../functions/_plan_limits.js', import.meta.url), 'utf8');
assert.match(lim, /book_plan: plan\.id, season_link: true/);

// Client: the note shows the button, the email fallback and the season line.
const note = readFileSync(new URL('../src/components/PlanLimitNote.jsx', import.meta.url), 'utf8');
assert.match(note, /Ask to move up/);
assert.match(note, /requestAdminUpgrade|orgId=\{orgId\}/);
assert.match(note, /Course Season covers every event at your course/);
const api = readFileSync(new URL('../src/api.js', import.meta.url), 'utf8');
assert.match(api, /e\.upgradePlan = data\.upgrade/);
assert.match(api, /e\.seasonLink = true/);
// A new existing-group request never goes to the new-customer booking form.
assert.ok(!/plan=\$\{encodeURIComponent\(err\.upgradePlan/.test(note));

// Home page: group plan cards never sell scrambles or shotgun outings, and
// the groups section says where those live.
const landing = readFileSync(new URL('../src/pages/Landing.jsx', import.meta.url), 'utf8');
const groupBlock = landing.slice(landing.indexOf('const GROUP_PLANS'), landing.indexOf('const PLAN_OPTIONS'));
assert.ok(groupBlock.length > 100, 'found the group plan cards');
assert.ok(!/shotgun/i.test(groupBlock), 'group cards name no shotgun');
assert.ok(!/(?<!2-person )scramble/i.test(groupBlock), 'group cards name no scramble');
assert.match(landing, /Charity scrambles and shotgun outings are on the Outing plan\./);

// Sponsor lock names the Outing plan, not Full access.
const sp = readFileSync(new URL('../src/components/event/SponsorSection.jsx', import.meta.url), 'utf8');
assert.ok(!/Full access plan/.test(sp));
assert.match(sp, /Sponsor logos come with the Outing plan/);

console.log('upgrade-path tests passed');
