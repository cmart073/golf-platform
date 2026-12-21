// FL-69: the Trip pass ($99, up to 24 players, up to 4 days within one
// week, team formats allowed, no sponsors). Run: node tests/trip-pass.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GROUP_PLANS, GROUP_PLAN_IDS } from '../functions/_season.js';
import { formatReasons, teamCapFor, planInfo, featureDenyBody, tripDatesProblem, GROUP_LADDER, TRIP_TEAM_CAP } from '../functions/_plan_limits.js';
import { packageInfo, invoiceAmount, APPROVE_PLANS } from '../functions/_welcome.js';
import { NONPROFIT_PACKAGES } from '../functions/_pricing.js';
import { STARTABLE, tripOverAt } from '../functions/_plan_hold.js';
import { settleDefault } from '../functions/_settle_policy.js';

const t = (name, fn) => { fn(); console.log('PASS', name); };
const trip = planInfo('trip');

t('price and caps as Chris approved: $99, 24 players, 4 days, one week, 30 days kept', () => {
  assert.equal(GROUP_PLANS.trip.price, 99);
  assert.equal(GROUP_PLANS.trip.players, 24);
  assert.equal(GROUP_PLANS.trip.trip_days, 4);
  assert.equal(GROUP_PLANS.trip.trip_window_days, 7);
  assert.equal(GROUP_PLANS.trip.keep_days, 30);
  assert.equal(GROUP_PLANS.trip.event_limit, 1);
  assert.ok(GROUP_PLAN_IDS.includes('trip'));
  assert.ok(!GROUP_LADDER.includes('trip'));
});

t('team formats, 4-man scramble, shotgun and multi-day are allowed; 5-man teams are not', () => {
  assert.deepEqual(formatReasons(trip, { format_preset: 'charity_scramble', team_size: 4, start_type: 'shotgun', multi_day: true }), []);
  assert.deepEqual(formatReasons(trip, { format_preset: 'texas_scramble', team_size: 3 }), []);
  assert.deepEqual(formatReasons(trip, { team_size: 5 }), ['team_size']);
  assert.equal(teamCapFor(trip), TRIP_TEAM_CAP);
  // Crew still refuses them (unchanged).
  assert.ok(formatReasons(planInfo('crew'), { format_preset: 'charity_scramble' }).includes('outing_preset'));
});

t('no sponsors, logos or season extras; sponsors point at the Outing', () => {
  assert.equal(trip.features.sponsors, false);
  assert.equal(trip.features.branding, false);
  assert.equal(GROUP_PLANS.trip.extras, false);
  assert.equal(featureDenyBody(trip, 'sponsors').book_plan, 'outing');
  assert.equal(settleDefault('trip'), false);
});

t('days within one week, at most 4', () => {
  assert.equal(tripDatesProblem(trip, ['2027-06-10', '2027-06-12', '2027-06-16'], 3), null);
  assert.equal(tripDatesProblem(trip, ['2027-06-10', '2027-06-17'], 2), 'window');
  assert.equal(tripDatesProblem(trip, ['2027-06-10', null, null, null, null], 5), 'days');
  assert.equal(tripDatesProblem(planInfo('crew'), ['2027-06-10', '2027-09-17'], 2), null);
});

t('booked like the group plans: booking label, invoice, approve, play-now; no nonprofit price', () => {
  assert.equal(packageInfo('Trip pass').plan, 'trip');
  assert.equal(invoiceAmount('Trip pass', { nonprofit: true }), 99);
  assert.ok(!NONPROFIT_PACKAGES.includes('Trip pass'));
  assert.ok(APPROVE_PLANS.includes('trip'));
  assert.equal(STARTABLE['Trip pass'], 'trip');
  const landing = readFileSync(new URL('../src/pages/Landing.jsx', import.meta.url), 'utf8');
  assert.match(landing, /\{ id: 'trip', label: 'Trip pass'/);
  assert.match(landing, /Bachelor party, buddies trip, member-guest weekend: one leaderboard for the whole trip\./);
  assert.doesNotMatch(landing, /Peoria/);
});

t('kept 30 days after the last day, then read-only', () => {
  const last = '2027-06-12';
  assert.equal(tripOverAt(last, Date.parse('2027-07-01T12:00:00Z')), false);
  assert.equal(tripOverAt(last, Date.parse('2027-07-14T12:00:00Z')), true);
});
