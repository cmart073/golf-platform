// Free group self-serve start: input checks and season dates.
// Run: node tests/free-start.test.mjs
import assert from 'node:assert/strict';
import { cleanStart, cleanText, STANDARD_PARS, todayCT, groupSlug, FREE_MAX_PLAYERS } from '../functions/_free_start.js';
import { defaultSeason, inSeason } from '../functions/_season.js';

const t = (name, fn) => { fn(); console.log('PASS', name); };

t('two different names are required', () => {
  assert.ok(cleanStart({ player1: 'Mike' }).error);
  assert.ok(cleanStart({ player1: 'Mike', player2: '  mike ' }).error);
  assert.ok(cleanStart(null).error);
  assert.ok(cleanStart([]).error);
  const s = cleanStart({ player1: ' Mike ', player2: 'Dave' });
  assert.deepEqual(s.players, ['Mike', 'Dave']);
  assert.equal(s.group, 'Mike & Dave');
  assert.equal(s.course, 'Our course');
});

t('FL-68: Free takes 3 or 4 players, refuses a 5th and duplicate names', () => {
  const three = cleanStart({ player1: 'Mike', player2: 'Dave', player3: 'Tom' });
  assert.deepEqual(three.players, ['Mike', 'Dave', 'Tom']);
  assert.equal(three.group, 'Mike, Dave & Tom');
  const four = cleanStart({ player1: 'Mike', player2: 'Dave', player3: 'Tom', player4: 'Joe' });
  assert.deepEqual(four.players, ['Mike', 'Dave', 'Tom', 'Joe']);
  assert.equal(FREE_MAX_PLAYERS, 4);
  assert.ok(cleanStart({ player1: 'Mike', player2: 'Dave', player3: 'Tom', player4: 'Joe', player5: 'Al' }).error);
  assert.ok(cleanStart({ player1: 'Mike', player2: 'Dave', player3: ' dave ' }).error);
  assert.ok(cleanStart({ player1: 'Mike', player2: 'Dave', player3: 'Tom', player4: 'TOM' }).error);
  // Blank optional boxes are ignored; player 4 without 3 still counts.
  assert.deepEqual(cleanStart({ player1: 'Mike', player2: 'Dave', player3: '  ', player4: 'Joe' }).players, ['Mike', 'Dave', 'Joe']);
  // The two-player start is unchanged.
  assert.deepEqual(cleanStart({ player1: 'Mike', player2: 'Dave', player3: '', player4: '' }).players, ['Mike', 'Dave']);
});

t('defaults: 18 holes, match play, standard par 72', () => {
  const s = cleanStart({ player1: 'A', player2: 'B' });
  assert.equal(s.holes, 18);
  assert.deepEqual(s.games, ['match_play']);
  assert.equal(s.pars.reduce((a, b) => a + b, 0), 72);
  assert.equal(STANDARD_PARS.length, 18);
});

t('9 holes, stroke play, skins, own pars', () => {
  const s = cleanStart({ player1: 'A', player2: 'B', holes: 9, game: 'stroke_play', skins: true, pars: [3, 4, 5, 4, 4, 3, 5, 4, 4] });
  assert.equal(s.holes, 9);
  assert.deepEqual(s.games, ['stroke_play', 'skins']);
  assert.equal(s.pars.length, 9);
});

t('bad pars and unknown games are refused or ignored', () => {
  assert.ok(cleanStart({ player1: 'A', player2: 'B', pars: [4, 4] }).error);
  assert.ok(cleanStart({ player1: 'A', player2: 'B', holes: 9, pars: [4, 4, 4, 4, 4, 4, 4, 4, 9] }).error);
  assert.ok(cleanStart({ player1: 'A', player2: 'B', holes: 9, pars: 'x' }).error);
  assert.deepEqual(cleanStart({ player1: 'A', player2: 'B', game: 'wolf' }).games, ['match_play']);
});

t('names are plain text and capped', () => {
  assert.equal(cleanText('<script>x</script>', 40), 'script x /script');
  assert.equal(cleanText('a\u0000\nb', 40), 'a b');
  assert.equal(cleanText('x'.repeat(100), 40).length, 40);
  const s = cleanStart({ player1: 'y'.repeat(99), player2: 'B', group: 'g'.repeat(99), course: 'c'.repeat(200) });
  assert.equal(s.players[0].length, 40);
  assert.equal(s.group.length, 60);
  assert.equal(s.course.length, 80);
});

t('group slugs are random and url safe', () => {
  const a = groupSlug(), b = groupSlug();
  assert.match(a, /^g-[a-z0-9]{10}$/);
  assert.notEqual(a, b);
});

t('a season made in December counts December rounds', () => {
  const dec = defaultSeason(new Date('2026-12-17T15:00:00Z'));
  assert.deepEqual(dec, { name: '2026-27 Season', starts_on: '2026-12-01', ends_on: '2027-12-31' });
  assert.equal(inSeason('2026-12-22', dec), true);
  assert.equal(inSeason('2027-06-01', dec), true);
  const jun = defaultSeason(new Date('2027-06-10T15:00:00Z'));
  assert.deepEqual(jun, { name: '2027 Season', starts_on: '2027-01-01', ends_on: '2027-12-31' });
  // Early on Jan 1 UTC is still Dec 31 in Central time.
  assert.equal(defaultSeason(new Date('2027-01-01T03:00:00Z')).starts_on, '2026-12-01');
});

t('round date is the Central date', () => {
  assert.equal(todayCT(new Date('2026-12-18T03:00:00Z')), '2026-12-17');
  assert.equal(todayCT(new Date('2026-12-18T07:00:00Z')), '2026-12-18');
});

console.log('All free start tests passed');
