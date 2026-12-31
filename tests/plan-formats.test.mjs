// FL-57: outing formats (charity/Texas scramble, shamble, teams of 3+,
// shotgun) only on outing plans; Free has no multi-day rounds.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  formatCheck, formatReasons, checkFormat, teamCapFor, outingNote, eventFormat, largestTeam,
  planInfo, OUTING_PRESETS, checkRoster,
} from '../functions/_plan_limits.js';
import { GROUP_PLANS } from '../functions/_season.js';

const GROUP = ['group_free', 'foursome', 'crew', 'league'];
const OUTING = ['full', 'outing', 'outing_onsite', 'course_season'];
const org = { data: { access: { owner: false } } };
const owner = { data: { access: { owner: true } } };

// Presets: locked on the 4 group plans, open on the 4 outing plans.
for (const preset of OUTING_PRESETS) {
  for (const id of GROUP) assert.equal(formatCheck(id, { format_preset: preset, team_size: 2 }), 'outing_preset', `${id} ${preset}`);
  for (const id of OUTING) assert.equal(formatCheck(id, { format_preset: preset, team_size: 4, start_type: 'shotgun', multi_day: true }), null, `${id} ${preset}`);
}
// Pairs, individual and friends formats stay on every group plan.
for (const preset of ['best_ball', 'alternate_shot', 'chapman', 'individual_stroke', 'stableford', 'friends_match', 'wolf', 'custom']) {
  for (const id of GROUP) assert.equal(formatCheck(id, { format_preset: preset, team_size: preset === 'custom' ? 2 : 1, start_type: 'standard' }), null, `${id} ${preset}`);
}
// Team size: 3+ refused, 2 fine; Jeff Martin keeps 4 on paid groups, not Free.
for (const id of GROUP) {
  assert.equal(formatCheck(id, { team_size: 3 }), 'team_size');
  assert.equal(formatCheck(id, { team_size: 2 }), null);
}
for (const id of ['foursome', 'crew', 'league']) {
  assert.equal(formatCheck(id, { format_preset: 'jeff_martin', team_size: 4 }), null, id);
  assert.equal(formatCheck(id, { games: ['jeff_martin'], team_size: 4 }), null, id);
  assert.equal(formatCheck(id, { format_preset: 'jeff_martin', team_size: 5 }), 'team_size', id);
  assert.equal(teamCapFor(id, { format_preset: 'jeff_martin' }), 4);
}
assert.equal(formatCheck('group_free', { format_preset: 'jeff_martin', team_size: 4 }), 'team_size');
assert.equal(teamCapFor('full', {}), null);
assert.equal(teamCapFor('league', {}), 2);
// Shotgun refused on group plans (start_type or the old flag).
for (const id of GROUP) {
  assert.equal(formatCheck(id, { start_type: 'shotgun' }), 'shotgun');
  assert.equal(formatCheck(id, { shotgun_start: 1 }), 'shotgun');
}
// Multi-day: only Free loses it.
assert.equal(formatCheck('group_free', { multi_day: true }), 'multi_day');
for (const id of ['foursome', 'crew', 'league', ...OUTING]) assert.equal(formatCheck(id, { multi_day: true }), null);

// checkFormat: owner never blocked; only a change counts.
const league = planInfo('league');
const scramble = { format_preset: 'charity_scramble', team_size: 4, start_type: 'shotgun' };
const res = checkFormat(org, league, scramble);
assert.equal(res.status, 403);
const body = await res.json();
assert.equal(body.plan_limit, true);
assert.equal(body.book_plan, 'outing');
assert.equal(body.group_plan, true);
assert.match(body.error, /Outing plan, \$299 for one event/);
assert.match(body.error, /Your League plan/);
assert.equal(checkFormat(owner, league, scramble), null);
assert.equal(checkFormat(org, league, scramble, scramble), null, 'a saved outing event keeps working');
assert.equal(checkFormat(org, league, { start_type: 'shotgun' }, { start_type: 'shotgun' }), null);
assert.equal(checkFormat(org, league, { team_size: 4, start_type: 'shotgun' }, { team_size: 4 })?.status, 403, 'adding shotgun is a change');
const free = await checkFormat(org, planInfo('group_free'), { multi_day: true }).json();
assert.equal(free.upgrade, 'foursome');
assert.equal(free.book_plan, undefined);
// The price in the note is the Outing plan's price.
assert.ok(outingNote('Crew').includes(`$${GROUP_PLANS.outing.price}`));

// Helpers on saved rows.
assert.deepEqual(eventFormat({ format_preset: 'shamble', team_size: 4, start_type: 'shotgun', shotgun_start: 1, enabled_games_json: '["stroke_play"]' }).games, ['stroke_play']);
assert.equal(eventFormat({ enabled_games_json: 'junk' }).games.length, 0);
assert.deepEqual(formatReasons('crew', eventFormat({ format_preset: 'shamble', team_size: 4, start_type: 'shotgun' })), ['outing_preset', 'team_size', 'shotgun']);
assert.equal(largestTeam([{ team_name: 'A', players_json: '["a","b","c"]' }, { team_name: 'B', players_json: null }]), 3);

// The note's link: group plans book an Outing, an Outing books another.
const note = readFileSync(new URL('../src/components/PlanLimitNote.jsx', import.meta.url), 'utf8');
assert.match(note, /err\.groupPlan \? 'Book an Outing' : 'Book another outing'/);
assert.match(readFileSync(new URL('../src/api.js', import.meta.url), 'utf8'), /data\.group_plan\) e\.groupPlan = true/);

// checkRoster: per-team cap on group plans, growth only.
function fakeDb({ plan, preset = null, games = '["stroke_play"]', teams }) {
  return {
    prepare(sql) {
      return {
        bind() { return this; },
        async first() {
          if (/group_plan/.test(sql)) return { group_plan: plan };
          if (/format_preset/.test(sql)) return { format_preset: preset, enabled_games_json: games };
          return null;
        },
        async all() { return { results: teams }; },
      };
    },
  };
}
const ctx = (db, isOwner = false) => ({ env: { DB: db }, data: { access: { owner: isOwner } } });
const pairs = [{ id: 't1', team_name: 'A', players_json: '["a","b"]' }];
const addThird = (ts) => ts.map((t) => (t.id === 't1' ? { ...t, players_json: '["a","b","c"]' } : t));
assert.equal((await checkRoster(ctx(fakeDb({ plan: 'league', teams: pairs })), 'e', addThird))?.status, 403);
assert.equal(await checkRoster(ctx(fakeDb({ plan: 'league', teams: pairs }), true), 'e', addThird), null, 'owner');
assert.equal(await checkRoster(ctx(fakeDb({ plan: 'outing', teams: pairs })), 'e', addThird), null, 'outing plan');
assert.equal(await checkRoster(ctx(fakeDb({ plan: 'crew', preset: 'jeff_martin', teams: pairs })), 'e', addThird), null, 'Jeff Martin 4');
const four = [{ id: 't1', team_name: 'A', players_json: '["a","b","c","d"]' }];
assert.equal(await checkRoster(ctx(fakeDb({ plan: 'league', teams: four })), 'e',
  (ts) => ts.map((t) => ({ ...t, players_json: '["a","b","c","e"]' }))), null, 'grandfathered team renames a player');
assert.equal((await checkRoster(ctx(fakeDb({ plan: 'league', teams: four })), 'e',
  (ts) => [...ts, { team_name: 'New', players_json: '["x","y","z"]' }]))?.status, 403, 'new team of 3');
assert.equal(await checkRoster(ctx(fakeDb({ plan: 'league', teams: four })), 'e',
  (ts) => [...ts, { team_name: 'New', players_json: '["x","y"]' }]), null, 'new pair');

// Guards: the routes that make events check the format; event edit and
// game settings still can't change preset, team size or start type.
const read = (p) => readFileSync(new URL(`../functions/${p}`, import.meta.url), 'utf8');
assert.match(read('manage/api/orgs/[orgId]/events.js'), /checkFormat\(/);
assert.match(read('manage/api/events/[eventId]/clone.js'), /checkFormat\(/);
assert.match(read('api/score/match/[scorerToken]/round.js'), /checkFormat\(/);
assert.match(read('manage/api/events/[eventId]/rounds.js'), /multi_day: true/);
for (const p of ['manage/api/events/[eventId]/index.js', 'manage/api/events/[eventId]/game-settings.js']) {
  const src = read(p);
  for (const f of ['format_preset', 'team_size', 'start_type']) {
    assert.ok(!new RegExp(`SET[^;]*\\b${f}\\b`).test(src), `${p} must not update ${f}`);
  }
}

console.log('plan-formats tests passed');
