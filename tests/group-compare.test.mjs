// FL-65: buddy section order, the group compare table and its source.
// Run: node tests/group-compare.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compareRows, compareColumns, COMPARE_PLANS } from '../src/lib/groupCompare.js';
import { GROUP_PLANS } from '../functions/_season.js';
import { PLAN_FEATURES } from '../functions/_plan_limits.js';
import { settleDefault } from '../functions/_settle_policy.js';

const t = (name, fn) => { fn(); console.log('PASS', name); };
const landing = readFileSync(new URL('../src/pages/Landing.jsx', import.meta.url), 'utf8');
const row = (label) => compareRows().find((r) => r.label === label).cells;

t('Free first, then the paid group plans', () => {
  assert.deepEqual(compareColumns().map((c) => c.name), ['Free', 'Foursome', 'Crew', 'League']);
});

t('rows come from the plan list and feature flags', () => {
  assert.deepEqual(row('Players'), COMPARE_PLANS.map((id) => (GROUP_PLANS[id].players ? `Up to ${GROUP_PLANS[id].players}` : 'No limit')));
  assert.deepEqual(row('Rematch').map((c) => c === 'Yes'), COMPARE_PLANS.map((id) => PLAN_FEATURES[id].rematch));
  assert.deepEqual(row('Logo and colors').map((c) => c === 'Yes'), COMPARE_PLANS.map((id) => PLAN_FEATURES[id].branding));
  assert.deepEqual(row('Points tally').map((c) => c === 'Yes'), COMPARE_PLANS.map((id) => settleDefault(id)));
  assert.deepEqual(row('Rounds kept'), ['72 hours', 'All season', 'All season', 'All season']);
  assert.deepEqual(row('Per player'), ['$0', 'about $7 each for four', 'about $4 each for 16', '\u2014']);
});

t('groups section sits above outing pricing, and the season line is there', () => {
  assert.ok(landing.indexOf('id="groups"') > 0 && landing.indexOf('id="groups"') < landing.indexOf('id="pricing"'));
  assert.match(landing, /A season runs Jan 1 to Dec 31\. Start in December and the rest of December is free\./);
});
