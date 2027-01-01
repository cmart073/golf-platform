import assert from 'node:assert/strict';
import { combineDays, combineRounds, eventRowForRound, teamRowForRound, roundSlug, roundName, insertSql, nextRoundName, redatedName } from '../functions/_multiday.js';

const t = (name, to_par, holes = 18, extra = {}) => ({ team_name: name, to_par, holes_completed: holes, ...extra });

// Gross: lower total wins; names match across rounds without case or extra spaces.
let rows = combineRounds([
  { round_number: 1, teams: [t('Smith', -3), t('Jones', 1), t('Lee', 0)] },
  { round_number: 2, teams: [t('smith ', 2), t('Jones', -4), t('Lee', 0, 0)] },
]);
assert.deepEqual(rows.map((r) => [r.team_name, r.total, r.position]), [['Jones', -3, 1], ['Smith', -1, 2], ['Lee', 0, null]]);
assert.equal(rows[2].missed, 1); // no place: total strokes need every round
assert.equal(rows[0].by_round[2], -4);
assert.equal(rows[2].rounds_played, 1);

// Ties share a position.
rows = combineRounds([{ round_number: 1, teams: [t('A', -2), t('B', -2), t('C', 1)] }]);
assert.deepEqual(rows.map((r) => r.position), [1, 1, 3]);

// A team with no score is last and has no position.
rows = combineRounds([{ round_number: 1, teams: [t('A', 0, 0), t('B', 3)] }]);
assert.deepEqual(rows.map((r) => [r.team_name, r.position]), [['B', 1], ['A', null]]);

// Stableford: more points wins.
rows = combineRounds([
  { round_number: 1, teams: [t('A', 0, 18, { sf_points: 30 }), t('B', 0, 18, { sf_points: 36 })] },
  { round_number: 2, teams: [t('A', 0, 18, { sf_points: 40 }), t('B', 0, 18, { sf_points: 30 })] },
], 'stableford');
assert.deepEqual(rows.map((r) => [r.team_name, r.total]), [['A', 70], ['B', 66]]);

// Day 1 is a match and day 2 was changed to stroke play: both days count, in
// strokes, like a day 1 of stroke play. Before it is played it changes nothing.
const day1 = { round_number: 1, rankBy: 'match_play', teams: [t('A', 5, 18, { mp_points: 10 }), t('B', 2, 18, { mp_points: 8 })] };
const day2 = (teams) => ({ round_number: 2, rankBy: 'gross', teams });
let both = combineDays([day1, day2([t('A', 4), t('B', 1)])], 'match_play');
assert.equal(both.rank_by, 'gross'); assert.deepEqual(both.rows.map((r) => [r.team_name, r.total, r.position]), [['B', 3, 1], ['A', 9, 2]]);
both = combineDays([day1, day2([t('A', 0, 0), t('B', 0, 0)])], 'match_play');
assert.equal(both.rank_by, 'match_play'); assert.deepEqual(both.rows.map((r) => [r.team_name, r.total]), [['A', 10], ['B', 8]]);
both = combineDays([day1, { ...day1, round_number: 2 }], 'match_play'); assert.deepEqual([both.rank_by, both.rows[0].total], ['match_play', 20]);
both = combineDays([{ ...day1, rankBy: 'stableford' }, { ...day2([t('A', 4, 18, { net_to_par: -6 }), t('B', 1, 18, { net_to_par: 1 })]), rankBy: 'net', useNet: true }], 'stableford'); assert.equal(both.rank_by, 'net');
both = combineDays([{ ...day1, rankBy: 'nassau' }, { ...day1, round_number: 2, rankBy: 'skins' }], 'nassau'); assert.equal(both.rank_by, 'gross');
assert.equal(combineDays([{ ...day1, rankBy: 'jeff_martin' }, day2([t('A', 4)])], 'jeff_martin').rank_by, 'jeff_martin', 'the family game stays as it was');

// Net uses net_to_par.
rows = combineRounds([{ round_number: 1, teams: [t('A', 5, 18, { net_to_par: -1 }), t('B', 2, 18, { net_to_par: 2 })] }], 'net');
assert.equal(rows[0].team_name, 'A');

// Round rows copy setup and new columns, never identity or state.
const root = { id: 'evt_1', org_id: 'o', slug: 'club-champ', name: 'Club Champ', date: '2027-06-01', status: 'live', locked_at: 'x',
  scorer_token: 'old', enabled_games_json: '["stableford"]', use_handicaps: 1, future_col: 7, parent_event_id: null, round_number: null };
const ev = eventRowForRound(root, { id: 'evt_2', slug: 'club-champ-r2', name: roundName(root.name, 2), date: '2027-06-02', round: 2, scorerToken: 'new', createdAt: 'now' });
assert.equal(ev.parent_event_id, 'evt_1'); assert.equal(ev.round_number, 2); assert.equal(ev.status, 'draft');
assert.equal(ev.scorer_token, 'new'); assert.equal(ev.locked_at, undefined); assert.equal(ev.future_col, 7);
assert.equal(ev.enabled_games_json, '["stableford"]'); assert.equal(ev.name, 'Club Champ - Round 2');
assert.equal(roundName('Club Champ - Round 2', 3), 'Club Champ - Round 3');
assert.equal(eventRowForRound({ ...root, scorer_token: null }, { id: 'x', slug: 's', name: 'n', round: 2, scorerToken: 'new' }).scorer_token, undefined);

const tm = teamRowForRound({ id: 'tm_1', event_id: 'evt_1', team_name: 'A', access_token: 'secret', locked_at: 'x', handicap_strokes: 4, flight: 'B' },
  { id: 'tm_2', eventId: 'evt_2', token: 'tok', createdAt: 'now' });
assert.deepEqual(tm, { team_name: 'A', handicap_strokes: 4, flight: 'B', id: 'tm_2', event_id: 'evt_2', access_token: 'tok', created_at: 'now' });

// FL-86: links and groups that belong to one round never copy.
assert.deepEqual(teamRowForRound({ team_name: 'A', roster_token: 'r', play_group_id: 'pg_1' }, { id: 'x', eventId: 'e', token: 't', createdAt: 'n' }),
  { team_name: 'A', id: 'x', event_id: 'e', access_token: 't', created_at: 'n' });
// A round named for its day: the next one gets its own day.
assert.equal(nextRoundName('Round on Dec 28', 2, '2026-12-29'), 'Round 2 on Dec 29');
assert.equal(nextRoundName('Round on Dec 28', 3, null), 'Round 3');
assert.equal(nextRoundName('Club Champ', 2, '2027-06-02'), 'Club Champ - Round 2');
assert.equal(nextRoundName('Round on Us', 2, '2027-06-02'), 'Round on Us - Round 2');
assert.equal(redatedName('Round on Dec 28', '2027-01-09'), 'Round on Jan 9');
assert.equal(redatedName('Round 2 on Dec 28', '2027-01-09'), 'Round 2 on Jan 9');
for (const n of ['Club Champ', 'Round on Us', 'Fun on Dec 28', '']) assert.equal(redatedName(n, '2027-01-09'), n);
assert.equal(redatedName('Round on Dec 28', null), 'Round on Dec 28');

assert.equal(roundSlug('club-champ', 2), 'club-champ-r2');
assert.equal(roundSlug('club-champ-r2', 3), 'club-champ-r3');
assert.equal(roundSlug('club-champ', 2, new Set(['club-champ-r2'])), 'club-champ-r2-2');

const q = insertSql('teams', { id: 'a', 'bad col': 1, name: undefined });
assert.equal(q.sql, 'INSERT INTO teams (id, name) VALUES (?, ?)');
assert.deepEqual(q.values, ['a', null]);

console.log('All multi-day tests passed');
