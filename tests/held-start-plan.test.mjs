// FL-76: a held paid group's start takes its plan's player cap (Foursome 4,
// Crew 16, Trip pass 24 with scramble teams). Free stays at 4.
// Run: node tests/held-start-plan.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanStart, MAX_START_PLAYERS } from '../functions/_free_start.js';
import { GROUP_PLANS } from '../functions/_season.js';

const t = (name, fn) => { fn(); console.log('PASS', name); };
const names = (n, p = 'P') => Array.from({ length: n }, (_, i) => `${p}${i + 1}`);
const crew = { maxPlayers: GROUP_PLANS.crew.players, planName: GROUP_PLANS.crew.name };
const trip = { maxPlayers: GROUP_PLANS.trip.players, planName: GROUP_PLANS.trip.name, allowTeams: true };

t('players[] list at each plan cap', () => {
  assert.equal(cleanStart({ players: names(4) }).players.length, 4);
  assert.equal(cleanStart({ players: names(16) }, crew).players.length, 16);
  assert.equal(cleanStart({ players: names(24) }, trip).players.length, 24);
  assert.equal(MAX_START_PLAYERS, 24);
});

t('over the cap is refused with the plan in the words', () => {
  assert.equal(cleanStart({ players: names(17) }, crew).error, 'Your Crew covers up to 16 players');
  assert.equal(cleanStart({ players: names(25) }, trip).error, 'Your Trip pass covers up to 24 players');
  assert.equal(cleanStart({ players: names(5) }).error, 'Free covers up to 4 players');
  assert.equal(cleanStart({ players: names(5) }, { maxPlayers: 4, planName: 'Foursome' }).error, 'Your Foursome covers up to 4 players');
  // Legacy boxes: a fifth name on Free is still refused.
  assert.equal(cleanStart({ player1: 'A', player2: 'B', player3: 'C', player4: 'D', player5: 'E' }).error, 'Free covers up to 4 players');
});

t('blank rows are skipped; old player1..4 pages still work', () => {
  assert.deepEqual(cleanStart({ players: ['A', 'B', '', ' ', 'C'] }).players, ['A', 'B', 'C']);
  assert.deepEqual(cleanStart({ player1: 'A', player2: 'B', player4: 'D' }).players, ['A', 'B', 'D']);
  assert.ok(cleanStart({ players: ['A', '', 'C'] }).error);
});

t('duplicate names across a long list are refused', () => {
  const list = names(10);
  list[9] = ' p3 ';
  assert.equal(cleanStart({ players: list }, crew).error, 'Each player needs a different name');
});

t('more than 4 entries play stroke play; a big group gets a short default name', () => {
  const s = cleanStart({ players: names(12), game: 'match_play' }, crew);
  assert.deepEqual(s.games, ['stroke_play']);
  assert.equal(s.group, 'P1\u2019s group');
  assert.deepEqual(cleanStart({ players: names(4), game: 'match_play' }, crew).games, ['match_play']);
});

t('Trip pass teams: made in the order typed, sizes 2 to 4', () => {
  const s = cleanStart({ players: names(9), team_size: 3, skins: true }, trip);
  assert.equal(s.teamSize, 3);
  assert.equal(s.entries.length, 3);
  assert.deepEqual(s.entries[0], { team_name: 'Team 1', players: ['P1', 'P2', 'P3'], handicap_strokes: 0 });
  assert.deepEqual(s.games, ['stroke_play', 'skins']);
  const pairs = cleanStart({ players: names(8), team_size: 2 }, trip);
  assert.equal(pairs.entries.length, 4);
  assert.ok(cleanStart({ players: names(10), team_size: 5 }, trip).error);
  assert.ok(cleanStart({ players: names(7), team_size: 3 }, trip).error, 'a team of one is refused');
  assert.ok(cleanStart({ players: names(3), team_size: 2 }, trip).error, 'teams need two teams at least');
  assert.ok(cleanStart({ players: names(8), team_size: 2, strokes_count: 4, strokes_to: 1 }, trip).error, 'no strokes for teams');
  // Teams only where the server allows them (never from the request alone).
  const crewTeams = cleanStart({ players: names(8), team_size: 2 }, crew);
  assert.equal(crewTeams.entries, null);
  assert.equal(crewTeams.teamSize, 1);
});

t('start-round takes the cap from the held lead, not the request', () => {
  const src = readFileSync(new URL('../functions/api/public/start-round.js', import.meta.url), 'utf8');
  assert.match(src, /planFor\(heldLead\.plan\)/);
  assert.match(src, /maxPlayers: plan\.players/);
  assert.match(src, /allowTeams: !!plan\.trip/);
  assert.match(src, /readJson\(request, 8000\)/);
  // The lead is found before the form is checked; the link is claimed after.
  assert.ok(src.indexOf('leadForToken') < src.indexOf('cleanStart(body'));
  assert.ok(src.indexOf('cleanStart(body') < src.indexOf('SET start_token_hash = NULL'));
  const lead = readFileSync(new URL('../functions/api/public/lead.js', import.meta.url), 'utf8');
  assert.match(lead, /plan: STARTABLE\[lead\.package\]/);
});

t('start form: Add a player up to the plan cap; Trip pass teams', () => {
  const src = readFileSync(new URL('../src/components/FreeStart.jsx', import.meta.url), 'utf8');
  assert.match(src, /Add a player/);
  assert.match(src, /GROUP_PLANS\[heldPlan\]\?\.players/);
  assert.match(src, /Play as teams/);
  assert.match(src, /players: form\.players/);
  const landing = readFileSync(new URL('../src/pages/Landing.jsx', import.meta.url), 'utf8');
  assert.match(landing, /heldPlan=\{heldPlan\}/);
});
