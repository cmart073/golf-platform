// FAIR-79: 2 v 2 and 1 v 2 best ball matches, worked out from sides. The cards
// and the right answers are the worked examples in the plan, made by a scorer
// written from the rules (R&A 23 and 3.2) without this code.
// Run: node tests/partners.test.mjs
import assert from 'node:assert/strict';
import { roundResults } from '../functions/_round_results.js';
import { cleanPairing, copySides, dayText, dayWords, firstDone, isSwitching, pairings, readPartners, sameSides, samePairing, setSides, sidesFromNames, sidesStay, matchWords, sideWords } from '../functions/_partners.js';
import { blankWords } from '../src/lib/blankWords.js';
import { gameSections } from '../src/lib/gameView.js';
import { buildTally } from '../functions/_settle.js';

let passed = 0;
const t = (name, fn) => { try { fn(); passed += 1; console.log('PASS', name); } catch (e) { console.error(`FAIL ${name}`); throw e; } };

export const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];
export const SI = [7, 3, 15, 1, 11, 5, 17, 9, 13, 8, 4, 16, 2, 12, 6, 18, 10, 14];
export const CARDS = {
  Mike: [4, 5, 3, 5, 4, 4, 3, 5, 5, 4, 4, 4, 5, 4, 5, 3, 4, 5],
  Dave: [5, 5, 4, 6, 5, 5, 3, 4, 6, 5, 6, 3, 6, 5, 4, 4, 5, 6],
  Tom: [4, 4, 4, 6, 5, 4, 4, 4, 5, 5, 5, 3, 6, 4, 5, 3, 5, 5],
  Joe: [6, 5, 4, 7, 5, 6, 4, 5, 6, 5, 5, 5, 7, 5, 5, 4, 5, 7],
};
const STROKES = { Mike: 4, Dave: 12, Tom: 8, Joe: 18 };
const AB = [['Mike', 'Dave'], ['Tom', 'Joe']];
const AC = [['Mike', 'Tom'], ['Dave', 'Joe']];
const ALONE = [['Mike'], ['Dave', 'Tom']];

// cut: no scores after that hole. blank: { Mike: [7] } no score there. gone:
// { Joe: 10 } went home after 10. out: taken off the round, card kept.
function play({ sides = AB, cards = CARDS, strokes = STROKES, games = ['match_play'], holes = 18, done = true, cut = 18, blank = {}, gone = {}, out = [], presses = [], starts = null, extra = [], switching = false } = {}) {
  const names = [...sides.flat(), ...extra];
  const scores = names.flatMap((id) => cards[id].slice(0, holes).map((v, i) => ({ team_id: id, hole_number: i + 1, strokes: v })))
    .filter((s) => s.hole_number <= cut && !(blank[s.team_id] || []).includes(s.hole_number) && s.hole_number <= (gone[s.team_id] ?? 18));
  const kept = Object.fromEntries(out.map((id) => [id, { name: id, strokes: strokes[id] || 0, scores: Object.fromEntries(scores.filter((s) => s.team_id === id).map((s) => [s.hole_number, s.strokes])) }]));
  const round = roundResults({
    event: { holes, status: done ? 'completed' : 'live', use_handicaps: Object.values(strokes).some(Boolean) ? 1 : 0, shotgun_start: starts ? 1 : 0, enabled_games_json: JSON.stringify(games), bet_config_json: JSON.stringify({ partners: { sides: switching ? pairings(sides.flat()) : [sides], ...(out.length ? { out: kept } : {}) } }) },
    teams: names.filter((id) => !out.includes(id)).map((id) => ({ id, team_name: id, handicap_strokes: strokes[id] || 0, starting_hole: starts })),
    scores: scores.filter((s) => !out.includes(s.team_id)), presses,
    eventHoles: PARS.slice(0, holes).map((par, i) => ({ hole_number: i + 1, par, hcp_index: SI[i] })),
  });
  const p = round.results.partners;
  const m = (key) => p.matches.find((x) => x.key === key || (key === 'press' && x.press));
  return { ...round, p, m, say: (key = 'match') => matchWords(m(key), p.sides), open: (key = 'match') => m(key).open };
}

t('E1: Mike & Dave v Tom & Joe, strokes off the lowest, won 2 and 1', () => {
  const r = play();
  assert.equal(r.say(), 'Mike & Dave won 2 and 1');
  assert.deepEqual(r.m('match').points, [10, 8]); // 3 won, 1 lost, 14 halved
  assert.deepEqual(r.results.match_play.map((x) => [x.team_id, x.points, x.side]), [['Mike', 10, 0], ['Dave', 10, 0], ['Tom', 8, 1], ['Joe', 8, 1]]);
  const gets = Object.fromEntries(Object.entries(r.strokes[0].by).map(([k, v]) => [k, Object.values(v).reduce((a, b) => a + b, 0)]));
  assert.deepEqual(gets, { Mike: 0, Dave: 8, Tom: 4, Joe: 14 });
  assert.equal(sideWords(r.m('match'), 1), 'Lost 2 and 1');
});
t('E2, E21: a Nassau with a press on the overall from 14, pressed by both partners: one press', () => {
  const press = (team_id) => ({ team_id, game_type: 'nassau_overall', hole_number: 14 });
  const r = play({ games: ['nassau'], presses: [press('Tom'), press('Joe')] });
  assert.deepEqual(['front', 'back', 'overall', 'press'].map((k) => r.say(k)), ['Mike & Dave won 1 up', 'Mike & Dave won 1 up', 'Mike & Dave won 2 and 1', 'Mike & Dave won 1 up']);
  assert.equal(r.p.matches.filter((m) => m.press).length, 1);
  assert.deepEqual([r.m('press').from_hole, r.m('press').to_hole, r.m('press').pressed_by], [14, 18, 1]);
  assert.equal(play({ games: ['nassau'], presses: [press('Tom'), press('Mike')] }).p.matches.filter((m) => m.press).length, 2, 'the other side\'s own press is another one');
});
t('E3: nobody gets strokes, 6 and 5', () => assert.equal(play({ strokes: {} }).say(), 'Mike & Dave won 6 and 5'));
t('E4: picked up balls. The partner\'s score counts, and with neither the hole is lost at the finish', () => {
  const blank = { Mike: [3], Dave: [5], Tom: [7], Joe: [7] };
  assert.equal(play({ blank }).say(), 'Mike & Dave won 1 up');
  const on = play({ blank, done: false });
  assert.equal(on.say(), 'All square, hole 7 open');
  assert.deepEqual(blankWords(on), ['Hole 7 has no score for Tom and Joe. It counts as lost in the match when the round is finished.']);
});
t('E5: Joe goes home after 10, Tom plays on alone: 3 and 1', () => assert.equal(play({ gone: { Joe: 10 } }).say(), 'Mike & Dave won 3 and 1'));
t('E6: one against two', () => {
  const r = play({ sides: ALONE });
  assert.equal(r.p.kind, '1v2'); assert.equal(r.say(), 'Dave & Tom won 1 up'); assert.deepEqual(r.m('match').points, [8.5, 9.5]);
  const n = play({ sides: ALONE, games: ['nassau'] });
  assert.deepEqual(['front', 'back', 'overall'].map((k) => n.say(k)), ['Halved', 'Dave & Tom won 1 up', 'Dave & Tom won 1 up']);
});
t('E7: nine holes, one match', () => {
  const r = play({ holes: 9, strokes: { Mike: 2, Dave: 6, Tom: 4, Joe: 9 }, games: ['nassau'] });
  assert.deepEqual(r.p.matches.map((m) => m.key), ['overall']); assert.equal(r.say('overall'), 'Mike & Dave won 1 up');
});
t('E11: over early, and the back nine is still on', () => {
  const Mike = [3, 3, 2, 4, 3, 3, 3, 4, 5, 4, 5, 3, 5, 5, 4, 3, 4, 5], Tom = PARS, far = Array(18).fill(6);
  const now = play({ cards: { Mike, Dave: far, Tom, Joe: far }, strokes: {}, games: ['nassau'], cut: 15, done: false });
  assert.equal(now.say('overall'), 'Mike & Dave won 4 and 3'); assert.ok(!now.m('back').over);
});
t('E17: two up with hole 7 open is not "2 and 1" yet', () => {
  const o = { gone: { Joe: 10 }, blank: { Mike: [7], Dave: [7] } };
  assert.equal(play({ ...o, cut: 17, done: false }).say(), 'Mike & Dave 2 up, holes 7, 17 and 18 open');
  assert.equal(play({ ...o, done: false }).say(), 'Mike & Dave 2 up, holes 7 and 18 open');
  assert.equal(play(o).say(), 'Mike & Dave won 1 up');
});
t('E18: three up while Joe\'s score on 17 is still to come, not won until it\'s in', () => {
  assert.equal(play({ cut: 17, blank: { Joe: [17] }, done: false }).say(), 'Mike & Dave 3 up, holes 17 and 18 open');
  assert.equal(play({ cut: 17, done: false }).say(), 'Mike & Dave won 2 and 1');
});
t('E19: the lowest golfer is taken off after 9: strokes and holes played stay', () => {
  const r = play({ gone: { Mike: 9 }, out: ['Mike'] });
  assert.equal(r.say(), 'Tom & Joe won 2 and 1');
  assert.deepEqual(r.p.gone, [{ id: 'Mike', team_name: 'Mike' }]);
  assert.ok(!r.results.match_play.some((x) => x.team_id === 'Mike'));
  // Nobody waits for him: with his card gone a hole is settled by the three left.
  assert.equal(play({ gone: { Mike: 9 }, out: ['Mike'], cut: 12, done: false }).open().length, 6);
});
t('E20: other sides count from hole 1', () => assert.equal(play({ sides: AC }).say(), 'Mike & Tom won 2 and 1'));

t('E22 to E24: rain. Who is up on the holes played has won, level is halved', () => {
  assert.equal(play({ cut: 13 }).say(), 'Mike & Dave won 1 up after 13 holes');
  const n = play({ cut: 13, games: ['nassau'] });
  assert.deepEqual(['front', 'back', 'overall'].map((k) => n.say(k)), ['Mike & Dave won 1 up', 'Halved after 4 holes', 'Mike & Dave won 1 up after 13 holes']);
  // Dark on 14, only Mike holes out: it counts against Tom and Joe, and the finish question says so.
  const dark = { cut: 14, blank: { Dave: [14], Tom: [14], Joe: [14] } };
  assert.equal(play(dark).say(), 'Mike & Dave won 2 up after 14 holes');
  assert.deepEqual(blankWords(play({ ...dark, done: false }), { finished: true }), ['Hole 14 has no score for Tom and Joe. It counts as lost in the match.']);
  assert.equal(play({ cut: 9, games: ['nassau'] }).say('back'), 'Not played');
});
t('E26: a whole side goes home: the rest is lost. E27: a closed hole counts for nobody', () => {
  assert.equal(play({ gone: { Tom: 9, Joe: 9 } }).say(), 'Mike & Dave won 6 and 4');
  assert.equal(play({ blank: Object.fromEntries(AB.flat().map((x) => [x, [12]])) }).say(), 'Mike & Dave won 2 and 1');
});
t('before the first score nobody is ahead, and a side that never played is in no match', () => {
  const r = play({ cut: 0, done: false }); assert.equal(r.say(), ''); assert.equal(sideWords(r.m('match'), 0), 'No scores yet'); assert.deepEqual(r.blanks, []);
  assert.equal(play({ gone: { Tom: 0, Joe: 0 } }).say(), 'Not played');
  assert.equal(play({ cut: 5, done: false }).say(), 'All square, 13 to play');
});
t('a round that starts on 10: to play and "3 and 2" go by the holes as they play them', () => {
  const cards = Object.fromEntries(Object.entries(CARDS).map(([k, c]) => [k, c.map((v, i) => (i >= 9 || i < 4 ? v : null))]));
  const r = play({ cards: Object.fromEntries(Object.entries(cards).map(([k, c]) => [k, c.map((v) => v)])), starts: 10, done: false, blank: Object.fromEntries(AB.flat().map((x) => [x, [5, 6, 7, 8, 9]])) });
  assert.equal(r.say().replace(/^.*, /, ''), '5 to play'); assert.deepEqual([r.m('match').from_hole, r.m('match').to_hole], [10, 9]);
});
t('skins and nine points beside it stay each golfer for themselves', () => {
  const games = ['match_play', 'skins', 'net_skins', 'nine_points']; const r = play({ games });
  const alone = roundResults({ event: { holes: 18, status: 'completed', use_handicaps: 1, enabled_games_json: JSON.stringify(games) }, teams: AB.flat().map((id) => ({ id, team_name: id, handicap_strokes: STROKES[id] })), scores: AB.flat().flatMap((id) => CARDS[id].map((v, i) => ({ team_id: id, hole_number: i + 1, strokes: v }))), eventHoles: PARS.map((par, i) => ({ hole_number: i + 1, par, hcp_index: SI[i] })) });
  for (const g of ['skins', 'net_skins', 'nine_points', 'skins_detail']) assert.deepEqual(r.results[g], alone.results[g]);
  assert.equal(alone.results.partners, undefined);
});
// ── Partners who switch ──
const six = (o = {}) => { const r = play({ switching: true, ...o }); const names = ['Mike', 'Dave', 'Tom', 'Joe'];
  const tally = buildTally(r.results, { values: { match_play: 5 } }, names.filter((n) => !(o.out || []).includes(n)).map((id) => ({ id, team_name: id }))).balances;
  return { ...r, words: r.p.matches.filter((m) => !m.press).map((m) => matchWords(m, r.p.sides)), won: Object.fromEntries(r.p.day.map((d) => [d.team_id, d.points])), money: names.map((n) => (tally.find((b) => b.team_id === n)?.amount || 0) / 100) }; };
const birdies = (...at) => PARS.map((p, i) => p - (at.includes(i + 1) ? 1 : 0));
t('E8: switching every 6, full strokes: three halved matches, everybody level', () => {
  const r = six();
  assert.deepEqual(r.p.turns.map((x) => [x.holes[0], x.holes[5], x.sides.map((s) => s.name).join(' v ')]), [[1, 6, 'Mike & Dave v Tom & Joe'], [7, 12, 'Mike & Tom v Dave & Joe'], [13, 18, 'Mike & Joe v Dave & Tom']]);
  assert.deepEqual(r.words, ['Halved', 'Halved', 'Halved']); assert.deepEqual(r.won, { Mike: 1.5, Dave: 1.5, Tom: 1.5, Joe: 1.5 }); assert.deepEqual(r.money, [0, 0, 0, 0]);
  assert.equal(dayWords(r.p), 'All level, 1.5 of 3 matches each'); assert.deepEqual(r.p.turns.map((x) => x.strokes.Dave), [4, 2, 2], 'Dave\'s 8 strokes fall where the card puts them');
});
t('E9: nine holes, switching every 3', () => { const r = six({ holes: 9, strokes: { Mike: 2, Dave: 6, Tom: 4, Joe: 9 } }); assert.deepEqual(r.p.turns.map((x) => x.holes), [[1, 2, 3], [4, 5, 6], [7, 8, 9]]); assert.deepEqual(r.words, ['Halved', 'Halved', 'Halved']); });
t('E10: a round that starts on 10: the sixes go by the holes as they play them', () => {
  const r = six({ starts: 10 }); assert.deepEqual(r.p.turns.map((x) => x.holes), [[10, 11, 12, 13, 14, 15], [16, 17, 18, 1, 2, 3], [4, 5, 6, 7, 8, 9]]);
  assert.deepEqual(r.words, ['Mike & Dave won 1 up', 'Mike & Tom won 3 and 1', 'Mike & Joe won 1 up']); assert.equal(dayWords(r.p), 'Mike won 3 of 3 matches');
});
t('E12, E13: Mike wins all three', () => {
  const one = six({ strokes: {}, cards: { Mike: PARS.map((p) => p - 1), Dave: PARS, Tom: PARS, Joe: PARS } }); assert.deepEqual(one.words, ['Mike & Dave won 4 and 2', 'Mike & Tom won 4 and 2', 'Mike & Joe won 4 and 2']); assert.deepEqual(one.money, [15, -5, -5, -5]);
  const r = six({ strokes: {} }); assert.deepEqual(r.words, ['Mike & Dave won 2 and 1', 'Mike & Tom won 3 and 1', 'Mike & Joe won 1 up']); assert.deepEqual(r.money, [15, -5, -5, -5]);
  assert.deepEqual(r.p.day.map((d) => `${d.team_name} ${dayText(d)}`), ['Mike 3 won', 'Dave 1 won, 2 lost', 'Tom 1 won, 2 lost', 'Joe 1 won, 2 lost']); assert.deepEqual(r.results.match_play.map((x) => [x.team_id, x.points]), [['Mike', 3], ['Dave', 1], ['Tom', 1], ['Joe', 1]]);
});
t('E14: Golf Digest\'s own nine hole numbers', () => {
  const r = six({ holes: 9, strokes: {}, cards: { Mike: [4, 4, 3, 5, 4, 4, 3, 4, 5], Dave: [3, 4, 3, 5, 4, 4, 3, 4, 5], Tom: [4, 4, 3, 4, 4, 3, 3, 4, 5], Joe: [5, 5, 4, 6, 5, 5, 4, 3, 6] } });
  assert.deepEqual(r.words, ['Mike & Dave won 1 up', 'Mike & Tom won 2 up', 'Mike & Joe won 1 up']); assert.deepEqual(r.money, [15, -5, -5, -5]);
});
t('E15, E19b: Dave goes home after 12, or is taken off: the first two matches stand, and he loses the last with Tom', () => {
  for (const o of [{ gone: { Dave: 12 } }, { gone: { Dave: 12 }, out: ['Dave'] }]) { const r = six(o); assert.deepEqual(r.words, ['Halved', 'Halved', 'Mike & Joe won 2 and 1']); assert.deepEqual(r.money, [5, -5, -5, 5]); assert.equal(dayWords(r.p), 'Mike and Joe came first with 2 of 3 matches'); }
});
t('E16: three level on top, all named', () => {
  const r = six({ strokes: {}, cards: { Mike: birdies(1, 7), Dave: birdies(13), Tom: PARS, Joe: PARS.map((p) => p + 2) } });
  assert.deepEqual(r.won, { Mike: 2, Dave: 2, Tom: 2, Joe: 0 }); assert.deepEqual(r.money, [5, 5, 5, -15]); assert.equal(dayWords(r.p), 'Mike, Dave and Tom won 2 of 3 matches');
});
t('E25: stopped after 9: a match that began counts, one nobody began doesn\'t', () => {
  const r = six({ strokes: {}, cut: 9 }); assert.deepEqual(r.words, ['Mike & Dave won 2 and 1', 'Mike & Tom won 1 up after 3 holes', 'Not played']); assert.deepEqual(r.money, [10, 0, 0, -10]); assert.equal(dayWords(r.p), 'Mike won 2 of 2 matches');
});
t('switching while the round is on, and a press that ends with its own match', () => {
  const on = six({ strokes: {}, cut: 8, done: false }); assert.deepEqual(on.words, ['Mike & Dave won 2 and 1', 'All square, 4 to play', '']); assert.equal(on.p.counted, 1); assert.equal(dayWords(on.p), 'Mike and Dave won 1 of 1 match'); assert.equal(dayText(six({ done: false, cut: 2 }).p.day[0]), '0 won');
  const press = six({ strokes: {}, presses: [{ team_id: 'Joe', game_type: 'match_play', hole_number: 9 }, { team_id: 'Dave', game_type: 'match_play', hole_number: 9 }, { team_id: 'Mike', game_type: 'nassau_overall', hole_number: 9 }] }).p.matches.filter((m) => m.press);
  assert.equal(press.length, 1, 'Dave and Joe are one side on hole 9'); assert.deepEqual([press[0].from_hole, press[0].to_hole, press[0].sides[press[0].pressed_by].name], [9, 12, 'Dave & Joe']);
  const blank = six({ strokes: {}, blank: { Tom: [8], Joe: [2, 8], Dave: [2, 8] } }); assert.deepEqual(blankWords(blank), ['Hole 8 has no score for Dave and Joe. It counts as lost in the match when the round is finished.'], 'partners on 8, not on 2');
});
t('a Nassau added on the event page to a round with switching partners is each golfer for themselves', () => {
  const r = six({ strokes: {}, games: ['match_play', 'nassau'] }), alone = play({ strokes: {}, games: ['match_play', 'nassau'], sides: [['Mike', 'Dave'], ['Tom']], extra: ['Joe'] }); assert.equal(alone.p.kind, '1v2');
  const plain = roundResults({ event: { holes: 18, status: 'completed', enabled_games_json: '["match_play","nassau"]' }, teams: ['Mike', 'Dave', 'Tom', 'Joe'].map((id) => ({ id, team_name: id })), scores: ['Mike', 'Dave', 'Tom', 'Joe'].flatMap((id) => CARDS[id].map((v, i) => ({ team_id: id, hole_number: i + 1, strokes: v }))), eventHoles: PARS.map((par, i) => ({ hole_number: i + 1, par, hcp_index: SI[i] })) });
  assert.deepEqual(r.results.nassau, plain.results.nassau); const teams = ['Mike', 'Dave', 'Tom', 'Joe'].map((id) => ({ id, team_name: id })); const tally = (x) => buildTally(x.results, { values: { nassau: 5 } }, teams);
  assert.deepEqual(tally(r).balances, tally(plain).balances); assert.deepEqual(tally(r).rules, tally(plain).rules); assert.deepEqual(r.words, six({ strokes: {} }).words);
});
t('switching: what is stored, checked and refused', () => {
  const cfg = setSides('{"values":{"match_play":5}}', AB, true); assert.deepEqual(JSON.parse(cfg).partners.sides, pairings(['Mike', 'Dave', 'Tom', 'Joe'])); assert.equal(JSON.parse(cfg).values.match_play, 5); assert.equal(isSwitching({ bet_config_json: cfg }), true); assert.equal(isSwitching({ bet_config_json: setSides(null, AB) }), false); assert.equal(JSON.parse(setSides(null, ALONE, true)).partners.sides.length, 1);
  assert.deepEqual(JSON.parse(copySides(cfg, { Mike: 'a', Dave: 'b', Tom: 'c', Joe: 'd' })).partners.sides, pairings(['a', 'b', 'c', 'd'])); assert.equal(JSON.parse(copySides(cfg, { Mike: 'a' })).partners, undefined);
  const four = ['Mike', 'Dave', 'Tom', 'Joe'].map((id) => ({ id, team_name: id })); const all = pairings(['Mike', 'Dave', 'Tom', 'Joe']);
  for (const bad of [[all[0], all[0], all[1]], [all[0], all[2], all[1]], all.slice(0, 2), [...all, all[0]], [all[0], all[1], null]]) assert.equal(readPartners({ bet_config_json: { partners: { sides: bad } } }, four), null);
  const names = four.map((x) => x.id); const ask = (games, list = names, sides = AB) => sidesFromNames(sides, list, games, { switching: true });
  assert.deepEqual(ask(['match_play', 'skins']).sides, [[0, 1], [2, 3]]); assert.match(ask(['match_play', 'nassau']).error, /Take the Nassau off/); assert.match(ask(['nassau']).error, /match play/); assert.match(ask(['match_play'], names.slice(0, 3), [['Mike'], ['Dave', 'Tom']]).error, /four golfers/);
  const score = (team_id, hole_number) => ({ team_id, hole_number }); const first = names.flatMap((n) => [1, 2, 3, 4, 5, 6].map((h) => score(n, h)));
  assert.equal(firstDone(names, first.slice(1), 18), false); assert.equal(firstDone(names, first, 18), true); assert.equal(firstDone(names, [score('Joe', 7)], 18), true); assert.equal(firstDone(names, [score('x', 7)], 18), false); assert.equal(firstDone(names, [score('Joe', 10)], 18, [10, 11, 12, 13, 14, 15, 16, 17, 18, 1, 2, 3, 4, 5, 6, 7, 8, 9]), false);
  const ev = { status: 'live', holes: 18, bet_config_json: cfg }; assert.equal(sidesStay(ev, four, [], false), null); assert.equal(sidesStay(ev, four, [], true), 'The first six holes are done, so the partners stay as they are.'); assert.match(sidesStay({ ...ev, holes: 9 }, four, [], true), /three holes/); assert.equal(sidesStay({ ...ev, bet_config_json: setSides(null, AB) }, four, [], true), null);
  assert.equal(sameSides(AB, true, [['Joe', 'Tom'], ['Mike', 'Dave']], true), false, 'the second and third match trade places'); assert.equal(sameSides(AB, true, [['Mike', 'Dave'], ['Tom', 'Joe']], true), true); assert.equal(sameSides(AB, true, AB, false), false); assert.equal(sameSides(null, false, null, true), true);
  assert.equal(play({ switching: true, games: ['nassau'] }).p, undefined, 'no match play, no sides');
});
t('sides that don\'t fit the round are no sides: everyone for themselves, as before', () => {
  assert.equal(cleanPairing([['a', 'b'], ['c']]).map((s) => s.length).join(), '1,2', 'the one alone is first');
  for (const bad of [null, 'x', [['a', 'b']], [['a', 'b'], ['a', 'c']], [['a', 'b', 'c'], ['d']], [['a'], ['b']], [['a', 1], ['b', 'c']], [[], ['a', 'b']], { 0: ['a'], 1: ['b', 'c'] }]) assert.equal(cleanPairing(bad), null, JSON.stringify(bad));
  const teams = ['a', 'b', 'c', 'd'].map((id) => ({ id, team_name: id }));
  const read = (partners) => readPartners({ bet_config_json: JSON.stringify({ partners }) }, teams);
  assert.ok(read({ sides: [[['a', 'b'], ['c', 'd']]] }));
  for (const p of [{}, null, { sides: [] }, { sides: [[['a', 'b'], ['c', 'x']]] }, { sides: [[['a', 'b'], ['c', 'constructor']]], out: {} }, { sides: 'ab' }]) assert.equal(read(p), null, JSON.stringify(p));
  assert.equal(readPartners({ bet_config_json: '{broken' }, teams), null);
  assert.equal(play({ games: ['stroke_play'] }).p, undefined); assert.equal(play({ games: ['match_play', 'jeff_martin'] }).p, undefined);
  assert.deepEqual(pairings(['a', 'b', 'c', 'd']).length, 3); assert.deepEqual(pairings(['a', 'b', 'c'])[1], [['b'], ['a', 'c']]); assert.deepEqual(pairings(['a', 'b']), []);
  assert.ok(samePairing([['a', 'b'], ['c', 'd']], [['d', 'c'], ['b', 'a']])); assert.ok(!samePairing([['a', 'b'], ['c', 'd']], [['a', 'c'], ['b', 'd']]));
});

// The rules again, in other words than the code: hole by hole, straight from
// the cards. Returns what the finish says, and while the round is on whether
// anything still to be typed could change who wins.
const gets = (ids, strokes, holes) => { const low = Math.min(...ids.map((x) => strokes[x])); const rank = [...Array(holes).keys()].sort((a, b) => SI[a] - SI[b]); return Object.fromEntries(ids.map((x) => { const d = strokes[x] - low; return [x, Object.fromEntries(rank.map((h, i) => [h + 1, Math.floor(d / holes) + (i < d % holes ? 1 : 0)]))]; })); };
function judge(cards, given, [A, B], from, to) {
  let up = 0, last = 0, said = null; const n = to - from + 1;
  for (let h = from; h <= to; h++) {
    const best = (s) => Math.min(99, ...s.filter((x) => cards[x][h - 1] != null).map((x) => cards[x][h - 1] - given[x][h]));
    const a = best(A), b = best(B);
    if (a === 99 && b === 99) continue;
    last = h - from + 1; up += a < b ? 1 : a > b ? -1 : 0;
    if (!said && Math.abs(up) > to - h && to > h) said = `${Math.abs(up)} and ${to - h}`;
  }
  const tail = last < n ? ` after ${last} hole${last > 1 ? 's' : ''}` : '';
  return { up, said: !last ? 'not played' : said || `${up ? `${Math.abs(up)} up` : 'halved'}${tail}` };
}
let seed = 79;
const rnd = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
const ROUNDS = Number(process.env.ROUNDS) || 6000; // ROUNDS=20000 for a longer look
t(`${ROUNDS} random rounds: the finish agrees with the rules worked out again here, "won" never turns, both sides can be swapped`, () => {
  let early = 0, won = 0;
  for (let k = 0; k < ROUNDS; k++) {
    const sides = rnd() < 0.7 ? AB : ALONE; const ids = sides.flat(); const holes = rnd() < 0.7 ? 18 : 9; const gap = [0, 0.05, 0.2][Math.floor(rnd() * 3)];
    const strokes = Object.fromEntries(ids.map((x) => [x, Math.floor(rnd() * 30)])); const given = gets(ids, strokes, holes);
    const stop = rnd() < 0.5 ? holes : 1 + Math.floor(rnd() * holes); const home = Object.fromEntries(ids.map((x) => [x, rnd() < 0.1 ? Math.floor(rnd() * holes) : holes]));
    const cards = Object.fromEntries(ids.map((x) => [x, PARS.slice(0, holes).map((p, h) => (h < stop && h < home[x] && rnd() >= gap ? Math.max(1, p + Math.floor(rnd() * 4) - 1) : null))]));
    const go = (done, c = cards, s = sides) => roundResults({ event: { holes, status: done ? 'completed' : 'live', use_handicaps: 1, enabled_games_json: '["nassau"]', bet_config_json: JSON.stringify({ partners: { sides: [s] } }) }, teams: ids.map((id) => ({ id, team_name: id, handicap_strokes: strokes[id] })), scores: ids.flatMap((id) => c[id].map((v, i) => ({ team_id: id, hole_number: i + 1, strokes: v })).filter((x) => x.strokes != null)), eventHoles: PARS.slice(0, holes).map((par, i) => ({ hole_number: i + 1, par, hcp_index: SI[i] })) }).results.partners;
    const at = JSON.stringify({ sides, strokes, cards }); const end = go(true);
    if (!sides.every((s) => s.some((x) => cards[x].some((v) => v != null)))) { assert.ok(end.matches.every((m) => m.text === 'not played'), at); continue; }
    for (const m of end.matches) {
      const r = judge(cards, given, sides, m.from_hole, m.to_hole);
      assert.deepEqual([m.up, m.text, m.winner], [r.up, r.said, r.up > 0 ? 0 : r.up < 0 ? 1 : null], `${m.key} ${at}`);
      early += / after /.test(m.text);
    }
    const turned = go(true, cards, [sides[1], sides[0]]);
    if (sides === AB) assert.deepEqual(turned.matches.map((m) => [m.up || 0, m.text]), end.matches.map((m) => [-m.up || 0, m.text]), at);
    // On the way: whatever is typed on the open holes, a won match stays won.
    const now = go(false);
    for (const m of now.matches.filter((x) => x.over && x.winner != null)) {
      won += 1; const later = Object.fromEntries(ids.map((x) => [x, cards[x].map((v, h) => (v == null && m.open.includes(h + 1) && rnd() < 0.6 ? 1 + Math.floor(rnd() * 9) : v))]));
      const z = go(true, later).matches.find((x) => x.key === m.key); assert.equal(z.winner, m.winner, `${m.key} ${m.text} then ${z.text} ${at} ${JSON.stringify(later)}`);
    }
  }
  assert.ok(early > ROUNDS / 7 && won > ROUNDS / 4, `${early} ${won}`);
});
console.log(`${passed} passed`);
