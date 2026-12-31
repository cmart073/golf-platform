// FL-98: the sample rounds on the group, trip and game pages, run through the
// app's own scoring. A sample may not show what a real round wouldn't.
import assert from 'node:assert/strict';
import { computeGameResults } from '../functions/_game_scoring.js';
import { GAMES, OUTING, POSTS, SEASON, STEPS, TRIP, outingAfter, tripBoard } from '../src/lib/samples.js';
import { pickPlan, planList } from '../src/lib/planList.js';
import { BOOKABLE, planOf } from '../src/lib/booking.js';
import { FREE_ROUND_GAMES } from '../functions/_seo_pages.js';
import { GROUP_PLANS } from '../functions/_season.js';

const t = (name, fn) => { fn(); console.log('ok', name); };
function play(game, cards, thru, extra = {}) {
  const names = Object.keys(cards);
  return computeGameResults({
    event: { holes: 18, enabled_games_json: JSON.stringify([game]) }, manualPoints: [],
    teams: names.map((n) => ({ id: n, team_name: n, handicap_strokes: 0 })),
    scores: names.flatMap((n) => cards[n].slice(0, thru).map((strokes, i) => ({ team_id: n, hole_number: i + 1, strokes }))),
    ...extra,
  });
}
const pts = (rows) => Object.fromEntries(rows.map((r) => [r.team_id, r.points ?? r.skins_won]));
const lead = (rows, a = 'Mike', b = 'Dave') => { const p = pts(rows); return p[a] - p[b]; };
const stands = (n) => (n === 0 ? 'Square' : `${Math.abs(n)} UP`);
const game = (id) => GAMES.find((g) => g.id === id);

t('match play: 2 up thru 11', () => {
  const g = game('match_play');
  assert.equal(g.cards.Mike.length, 11);
  assert.equal(g.big, `Mike ${stands(lead(play('match_play', g.cards, 11).match_play))} thru 11`);
  assert.equal(g.sub[0], `Hole 11: Mike ${g.cards.Mike[10]}, Dave ${g.cards.Dave[10]}`);
});

t('skins: three on hole 8, Dave has two', () => {
  const g = game('skins'); const r = play('skins', g.cards, 7);
  assert.equal(r.skins_unresolved_carry + 1, 3);
  assert.deepEqual([6, 7].map((h) => r.skins_detail[h - 1].status), ['tied', 'tied']);
  const won = pts(r.skins);
  assert.equal(won.Dave, 2);
  assert.ok(Object.entries(won).every(([n, v]) => n === 'Dave' || v < 2));
});

t('nassau: the front, the overall and the press', () => {
  const g = game('nassau');
  const r = play('nassau', g.cards, 9, { presses: [{ game_type: 'nassau_front', team_id: g.press.by, hole_number: g.press.from }] }).nassau;
  assert.equal(lead(r.front), -1); assert.equal(lead(r.overall), -1); assert.equal(lead(r.presses[0].results), 0);
});

t('wolf: eleven holes in order, and the points add up as written', () => {
  const g = game('wolf'); const order = ['Mike', 'Dave', 'Joe', 'Tom'];
  const cards = Object.fromEntries(order.map((n) => [n, []]));
  g.wolf.forEach(([w, p, o], i) => {
    assert.equal(w, order[i % 4]);
    const opp = order.find((n) => n !== w && n !== p);
    order.forEach((n) => cards[n].push(o === 0 ? 4 : (o > 0 ? n === w : n === opp) ? 3 : 4));
  });
  assert.equal(order[11 % 4], 'Tom');
  const r = play('wolf', cards, 11, { wolfPicks: g.wolf.map(([w, p], i) => ({ hole_number: i + 1, wolf_team_id: w, partner_team_id: p })) });
  const p = pts(r.wolf.standings);
  assert.equal(g.sub[1], `Points: ${['Tom', 'Mike', 'Joe', 'Dave'].map((n) => `${n} ${String(p[n]).replace('-', '\u2212')}`).join(', ')}`);
});

t('skins, hole by hole', () => {
  const g = STEPS['/skins'];
  g.holes.forEach(([who, state], i) => {
    const r = play('skins', g.cards, i + 1); const d = r.skins_detail[i];
    if (d.status === 'won') { assert.equal(who, d.winner_team_name); assert.equal(state, `${d.carry_pot} skin${d.carry_pot > 1 ? 's' : ''}`); }
    else { assert.equal(who, 'Tie'); assert.match(state, new RegExp(`^${r.skins_unresolved_carry} rides?$`)); }
    if (i === 1) assert.deepEqual(d.tied_teams.map((x) => x.team_name).sort(), ['Mike', 'Tom']);
  });
});

for (const [path, first] of [['/match-play', 1], ['/nassau', 4]]) {
  t(`${path}, hole by hole`, () => {
    const g = STEPS[path]; assert.equal(g.first, first);
    g.holes.forEach(([who, state], i) => {
      const hole = i + first; const a = g.cards.Mike[hole - 1]; const b = g.cards.Dave[hole - 1];
      assert.equal(who, a === b ? 'Halved' : a < b ? 'Mike' : 'Dave', `hole ${hole}`);
      const now = lead(play('match_play', g.cards, hole).match_play);
      // A square names nobody; a lead always says whose it is.
      assert.equal(state, now ? `${now > 0 ? 'Mike' : 'Dave'} ${stands(now)}` : stands(now), `after ${hole}`);
    });
    if (first > 1) {
      assert.equal(lead(play('match_play', g.cards, 3).match_play), 0);
      const press = (thru) => lead(play('nassau', g.cards, thru, { presses: [{ game_type: 'nassau_front', team_id: 'Mike', hole_number: g.press.from }] }).nassau.presses[0].results);
      assert.deepEqual([6, 7, 8, 9].map(press), [0, 1, 1, 0]);
    }
  });
}

t('season table: nine rounds of 3, 2, 1, 0 that can really add up', () => {
  const sum = (k) => SEASON.rows.reduce((a, r) => a + r[k], 0);
  assert.equal(sum(1), SEASON.rounds * 6); assert.equal(sum(2), SEASON.rounds);
  for (const [n, p, wins] of SEASON.rows) assert.ok(p >= wins * 3 && p <= wins * 3 + (SEASON.rounds - wins) * 2, n);
  const [, won, lost] = SEASON.rivals.match(/(\d) won, (\d) lost/).map(Number);
  assert.equal(won + lost, SEASON.rounds);
  assert.ok(won >= 3 && lost >= 4); // a winner beat everyone that day
});

t('trip board: the total is the two days added', () => {
  assert.deepEqual(tripBoard('Total').map((r) => [r.pos, r.name, r.toPar]), [['1', 'Mike and Dave', -5], ['2', 'Tom and Joe', -2], ['3', 'Al and Pete', 1]]);
  assert.equal(tripBoard('Day 1')[0].name, 'Tom and Joe');
  assert.ok(TRIP.days.length <= GROUP_PLANS.trip.trip_days);
});

t('plan lines: the booking page\u2019s prices, a button each', () => {
  for (const now of [new Date('2027-01-15T18:00:00Z'), new Date('2027-03-05T18:00:00Z')]) {
    for (const p of planList(now)) {
      if (p.id === 'free') { assert.equal(p.href, '/start'); continue; }
      assert.equal(p.price, planOf(p.id, now).price, p.id);
      assert.equal(p.name, BOOKABLE[p.id].name);
      assert.equal(p.href, `/book?plan=${p.id}`);
      assert.ok(p.items.length >= 3 && p.who && p.plus && p.go);
    }
  }
  assert.doesNotMatch(JSON.stringify(planList(new Date('2027-03-05T18:00:00Z'))), /995|March/);
  for (const g of GAMES.slice(0, 2)) assert.ok(FREE_ROUND_GAMES.includes(g.id));
  for (const g of GAMES.slice(2)) assert.ok(!FREE_ROUND_GAMES.includes(g.id));
});

t('sample outing: every post moves one team by one hole, in order, and says so', () => {
  assert.equal(outingAfter(0).rows.length, OUTING.teams.length);
  for (let n = 1; n <= POSTS.length; n++) {
    const was = outingAfter(n - 1); const is = outingAfter(n); const [who, by] = POSTS[n - 1];
    for (const r of is.rows) {
      const old = was.rows.find((x) => x.name === r.name);
      assert.deepEqual([r.toPar - old.toPar, r.thru - old.thru], r.name === who ? [by, 1] : [0, 0]);
      assert.ok(r.thru <= 18);
    }
    is.rows.forEach((r, i) => { if (i) assert.ok(r.toPar >= is.rows[i - 1].toPar); });
    const me = is.rows.find((r) => r.name === who);
    assert.ok(is.said.startsWith(`${who} makes `) && is.said.includes(`through ${me.thru}`), is.said);
    assert.equal(/lead/.test(is.said), me.toPar === is.rows[0].toPar, is.said);
    console.log('   ', is.said);
  }
  // The lead changes at least once, or there's nothing to watch.
  assert.ok(new Set(POSTS.map((_, i) => outingAfter(i + 1).rows[0].name)).size > 1);
});

t('two taps to a plan: every answer has one', () => {
  const got = new Set();
  for (const what of ['group', 'trip', 'event', 'course']) for (const many of ['few', 'crew', 'more']) for (const keep of ['round', 'year']) for (const there of ['no', 'yes']) {
    const id = pickPlan({ what, many, keep, there });
    assert.ok(planList().some((p) => p.id === id)); got.add(id);
    if (what === 'group' && many === 'few') assert.equal(id, keep === 'year' ? 'foursome' : 'free');
  }
  assert.deepEqual([...got].sort(), planList().map((p) => p.id).sort());
});

console.log('samples tests passed');
