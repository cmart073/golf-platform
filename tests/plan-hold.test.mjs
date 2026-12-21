// FL-70: paid groups play now, invoice after. Run: node tests/plan-hold.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { holdState, holdUntilIso, STARTABLE, HOLD_DAYS, SITE_DAILY_CAP, PER_DAYS } from '../functions/_plan_hold.js';
import { isFreeOrg, FREE_PLAN } from '../functions/_free_retention.js';

const t = (name, fn) => { fn(); console.log('PASS', name); };
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

t('Foursome and Crew start on the spot; League and outings do not', () => {
  assert.deepEqual(Object.values(STARTABLE).sort(), ['crew', 'foursome', 'trip']);
  assert.ok(!('Group: League' in STARTABLE));
  assert.equal(HOLD_DAYS, 14);
  assert.equal(SITE_DAILY_CAP, 20);
  assert.equal(PER_DAYS, 30);
});

t('hold state: held, then locked after the date; none without a pending plan', () => {
  const now = Date.parse('2026-12-21T06:00:00Z');
  const until = holdUntilIso(now);
  assert.equal(Date.parse(until) - now, 14 * 86400000);
  assert.deepEqual(holdState({ plan_pending: 'foursome', plan_hold_until: until }, now), { held: true, locked: false, until, plan: 'foursome' });
  assert.equal(holdState({ plan_pending: 'foursome', plan_hold_until: until }, Date.parse(until)).locked, true);
  assert.equal(holdState({ plan_pending: null, plan_hold_until: until }, now), null);
  assert.equal(holdState(null, now), null);
});

t('a held group is never a Free group, so the 72-hour sweep skips it', () => {
  const fs = read('functions/_free_start.js');
  assert.match(fs, /plan_pending, plan_hold_until\) VALUES \(\?, \?, \?, \?, \?, \?, \?, \?\)'\n\s+\)\.bind\(orgId, slug, start\.group, now\(\), held\.plan, held\.plan === 'trip' \? 0 : 1, held\.plan, held\.until\)/);
  for (const p of Object.values(STARTABLE)) assert.equal(isFreeOrg({ group_plan: p }), false);
  // Every delete in the sweep re-checks the Free plan in SQL.
  const sweep = read('functions/_free_retention.js');
  assert.ok(sweep.includes(`group_plan = '\${FREE_PLAN}'`) && FREE_PLAN === 'group_free');
});

t('nothing in the hold code deletes', () => {
  const src = read('functions/_plan_hold.js') + read('migrations/0038_held_groups.sql');
  assert.doesNotMatch(src, /\bDELETE\b|\bDROP\b/i);
  assert.match(read('migrations/0038_held_groups.sql'), /ADD COLUMN plan_pending TEXT/);
});

t('every score and round write checks the lock', () => {
  for (const f of ['[accessToken]/hole.js', '[accessToken]/submit.js', '[accessToken]/players-hole.js', '[accessToken]/your-hole.js', '[accessToken]/mulligan.js',
    'match/[scorerToken]/hole.js', 'match/[scorerToken]/round.js', 'match/[scorerToken]/press.js', 'match/[scorerToken]/wolf.js', 'match/[scorerToken]/bbb.js',
    'match/[scorerToken]/mulligan.js', 'match/[scorerToken]/your-hole.js', 'match/[scorerToken]/stakes.js']) {
    assert.match(read(`functions/api/score/${f}`), /lockedWriteReply\(db, event\)/, f);
  }
});

t('the start link hash never goes to the admin page', () => {
  assert.match(read('functions/api/admin/leads.js'), /const \{ start_token_hash, \.\.\.l \} = row;/);
});
