// Results recap helpers (FL-5).
// Run: node tests/recap.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { standings, podium, gameWinners, shareText, resultsPath } from '../src/lib/recap.js';
import { fmtToPar } from '../src/lib/format.js';

const t = (name, fn) => { fn(); console.log('PASS', name); };
const team = (id, to_par, extra = {}) => ({ id, team_name: `T${id}`, to_par, holes_completed: 18, card_off_tied: false, ...extra });

t('fmtToPar shows E, +n, -n and a dash for missing', () => {
  assert.equal(fmtToPar(0), 'E');
  assert.equal(fmtToPar(3), '+3');
  assert.equal(fmtToPar(-2), '-2');
  assert.equal(fmtToPar(null), '—');
  assert.equal(fmtToPar(undefined), '—');
});

t('podium keeps ties: T2 pair both show, 4th left off', () => {
  const rows = standings([team(1, -5), team(2, -3, { card_off_tied: true }), team(3, -3, { card_off_tied: true }), team(4, 1)], { holes: 18, rankBy: 'gross' });
  assert.deepEqual(rows.map((r) => r.label), ['1', 'T2', 'T2', '4']);
  assert.deepEqual(podium(rows).map((r) => r.team.id), [1, 2, 3]);
});

t('podium with fewer than 3 teams and an empty board', () => {
  const rows = standings([team(1, 0), team(2, 2)], { holes: 18, rankBy: 'gross' });
  assert.equal(podium(rows).length, 2);
  assert.deepEqual(podium(standings([], { holes: 18, rankBy: 'gross' })), []);
  assert.deepEqual(podium(null), []);
  assert.deepEqual(standings(null, { holes: 18 }), []);
});

t('podium leaves off teams with no holes in', () => {
  const rows = standings([team(1, -1), team(2, 0, { holes_completed: 0 })], { holes: 18, rankBy: 'gross' });
  assert.deepEqual(podium(rows).map((r) => r.team.id), [1]);
});

t('standings rank by points for stableford', () => {
  const rows = standings([team(1, 0, { sf_points: 40 }), team(2, 0, { sf_points: 40 }), team(3, 0, { sf_points: 30 })], { holes: 18, rankBy: 'stableford' });
  assert.deepEqual(rows.map((r) => r.label), ['T1', 'T1', '3']);
});

t('gameWinners hides everything when side games are off', () => {
  const gr = { skins: [{ team_id: 'a', team_name: 'A', skins_won: 3 }] };
  assert.deepEqual(gameWinners(gr, { showSideGames: false }), []);
  assert.deepEqual(gameWinners(null), []);
});

t('gameWinners lists leaders, shares ties, skips stroke play and zero', () => {
  const gr = {
    stroke_play: [{ team_id: 'a', team_name: 'A', holes_scored: 18, net_to_par: -2 }],
    skins: [{ team_id: 'a', team_name: 'A', skins_won: 3 }, { team_id: 'b', team_name: 'B', skins_won: 3 }, { team_id: 'c', team_name: 'C', skins_won: 1 }],
    match_play: [{ team_id: 'a', team_name: 'A', points: 0 }],
    wolf: { standings: [{ team_id: 'w', team_name: 'W', points: 9 }] },
  };
  const w = gameWinners(gr, { showSideGames: true, rankBy: 'gross' });
  assert.deepEqual(w, [
    { game: 'skins', winners: ['A', 'B'], score: 3, text: '3 skins' },
    { game: 'wolf', winners: ['W'], score: 9, text: '9 pts' },
  ]);
});

t('gameWinners skips the game the main board already ranks by', () => {
  const gr = { stableford: [{ team_id: 'a', team_name: 'A', points: 40 }] };
  assert.deepEqual(gameWinners(gr, { rankBy: 'stableford' }), []);
  assert.equal(gameWinners(gr, { rankBy: 'gross' }).length, 1);
});

t('share text and results path', () => {
  assert.equal(shareText('Spring Scramble'), 'Final results for Spring Scramble');
  assert.equal(shareText(''), 'Final results for the event');
  assert.equal(resultsPath('weaverridge', 'spring-26'), '/o/weaverridge/e/spring-26/results');
  assert.equal(resultsPath('a b', 'c/d'), '/o/a%20b/e/c%2Fd/results');
});

t('results route sits before the event route and the page renders no raw HTML', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const r = app.indexOf('/o/:orgSlug/e/:eventSlug/results');
  const e = app.indexOf('path="/o/:orgSlug/e/:eventSlug"');
  assert.ok(r > 0 && e > 0 && r < e);
  for (const f of ['../src/pages/ResultsRecap.jsx', '../src/components/ShareResults.jsx']) {
    const src = readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.ok(!src.includes('dangerouslySetInnerHTML'), f);
    assert.ok(!/access_token|scorer_token/.test(src), `${f} touches no team tokens`);
  }
});

// FL-31: the results page tells organizers how to have an event taken down.
{
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/pages/ResultsRecap.jsx', import.meta.url), 'utf8');
  if (!/want this event taken down\? Email/.test(src) || !src.includes('CONTACT_MAILTO')) {
    console.log('FAIL results page takedown line'); process.exitCode = 1;
  } else console.log('PASS results page takedown line');
}
