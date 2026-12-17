// QR signs page helpers (FL-2).
// Run: node tests/qr-signs.test.mjs
import assert from 'node:assert/strict';
import { parsePlayers, sortTeamsForSigns, leaderboardUrl, eventWideSponsors } from '../src/lib/qrSigns.js';

const t = (name, fn) => { fn(); console.log('PASS', name); };

t('parsePlayers handles strings, objects, bad and empty input', () => {
  assert.deepEqual(parsePlayers('["Mike"," Dave ",""]'), ['Mike', 'Dave']);
  assert.deepEqual(parsePlayers('[{"name":"Ann"},{"x":1},null,7]'), ['Ann']);
  assert.deepEqual(parsePlayers('not json{'), []);
  assert.deepEqual(parsePlayers('{"name":"Ann"}'), []);
  assert.deepEqual(parsePlayers(null), []);
  assert.deepEqual(parsePlayers(''), []);
  assert.deepEqual(parsePlayers(['Zed']), ['Zed']);
});

t('sortTeamsForSigns puts teams in cart order, null holes last', () => {
  const teams = [
    { team_name: 'bravo', starting_hole: null },
    { team_name: 'Charlie', starting_hole: 3 },
    { team_name: 'alpha', starting_hole: 3 },
    { team_name: 'Delta', starting_hole: 1 },
    { team_name: 'Echo' },
  ];
  const sorted = sortTeamsForSigns(teams).map((x) => x.team_name);
  assert.deepEqual(sorted, ['Delta', 'alpha', 'Charlie', 'bravo', 'Echo']);
  assert.equal(teams[0].team_name, 'bravo', 'input not changed');
  assert.deepEqual(sortTeamsForSigns(null), []);
});

t('leaderboardUrl builds the public address or null', () => {
  assert.equal(
    leaderboardUrl('https://fairwayslive.com', { slug: 'acme' }, { slug: 'spring-open' }),
    'https://fairwayslive.com/o/acme/e/spring-open/leaderboard'
  );
  assert.equal(leaderboardUrl('https://x', null, { slug: 'e' }), null);
  assert.equal(leaderboardUrl('https://x', { slug: 'o' }, { slug: '' }), null);
  assert.equal(leaderboardUrl('', { slug: 'a b' }, { slug: 'c' }), '/o/a%20b/e/c/leaderboard');
});

t('eventWideSponsors keeps https, event-wide logos only', () => {
  const s = eventWideSponsors([
    { logo_url: 'https://a/logo.png' },
    { logo_url: 'https://b/logo.png', hole_number: null },
    { logo_url: 'https://c/logo.png', hole_number: 7 },
    { logo_url: 'http://d/logo.png' },
    { logo_url: 'javascript:alert(1)' },
    null,
  ]);
  assert.deepEqual(s.map((x) => x.logo_url), ['https://a/logo.png', 'https://b/logo.png']);
  assert.deepEqual(eventWideSponsors(undefined), []);
});
