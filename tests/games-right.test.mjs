// FL-107 and FL-108: every golf game scored by its published rules, not by our
// own older numbers. Rules of Golf 3.2 (match play and handicap strokes), 21
// (Stableford, best ball), GolfNewsNet (Nassau presses, skins, Wolf) and Golf
// Compendium (Nines). Made-up players only.
// Run: node tests/games-right.test.mjs
import assert from 'node:assert/strict';
import { roundResults } from '../functions/_round_results.js';
import { defaultStrokeOrder, strokeSentence } from '../functions/_strokes.js';
import { pressesOn, pressProblem } from '../functions/_game_scoring.js';
import * as onCard from '../src/lib/cardRound.js';
import { gameSections } from '../src/lib/gameView.js';
import { scoreRound, buildStandings } from '../functions/_season.js';
import { resultLine } from '../src/lib/shareResult.js';
import { noPlaceNote } from '../src/lib/recap.js';
import { combineDays, combineRounds } from '../functions/_multiday.js';
import { moneyByGame } from '../functions/_settle.js';

const { cardRound, skinsRiding } = onCard;
const { blankWords, finishWords } = await import('../src/lib/blankWords.js').catch(() => ({}));

let failed = 0; let n = 0;
const t = (name, fn) => { n += 1; try { fn(); console.log('PASS', name); } catch (e) { failed += 1; console.log('FAIL', name, '\n  ', e.message.split('\n').slice(0, 12).join('\n   ')); } };

const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];
const SI = [7, 3, 15, 1, 11, 5, 17, 9, 13, 8, 4, 16, 2, 12, 6, 18, 10, 14];
// cards: { Ann: [scores, null = blank] }, strokes: { Ben: 2 }
function play(games, cards, { strokes = {}, hcp = false, on, holes, status = 'live', presses = [], wolfPicks = [], groups = {}, starts = null, bet = {}, mode = 'single', size = 1 } = {}) {
  const names = Object.keys(cards);
  const count = holes || (Math.max(...names.map((x) => cards[x].length)) <= 9 ? 9 : 18);
  const teams = names.map((x, i) => ({ id: x, team_name: x, handicap_strokes: strokes[x] || 0, players_json: JSON.stringify(Array.from({ length: size }, (_, k) => `${x} ${k + 1}`)), play_group_id: groups[x] || null, starting_hole: starts?.[i] ?? null }));
  return roundResults({
    event: { holes: count, status, scoring_mode: mode, enabled_games_json: JSON.stringify(games), use_handicaps: (on ?? Object.keys(strokes).length > 0) ? 1 : 0, shotgun_start: starts ? 1 : 0, bet_config_json: JSON.stringify(bet) },
    teams, presses, wolfPicks,
    scores: names.flatMap((x) => cards[x].map((v, i) => ({ team_id: x, hole_number: i + 1, strokes: v })).filter((s) => s.strokes != null)),
    eventHoles: PARS.slice(0, count).map((par, i) => ({ hole_number: i + 1, par, hcp_index: hcp ? SI[i] : null })),
  });
}
const pts = (rows, f = 'points') => Object.fromEntries((rows || []).map((r) => [r.team_id, r[f]]));
const less = (card, ...holes) => card.map((v, i) => v - (holes.includes(i + 1) ? 1 : 0));
const more = (card, ...holes) => card.map((v, i) => v + (holes.includes(i + 1) ? 1 : 0));
const all = (v, k = 18) => Array(k).fill(v);

// ── Strokes (FL-107) ─────────────────────────────────────────
t('one stroke, no hole handicaps, all pars: one hole won, seventeen halved', () => {
  const r = play(['match_play', 'skins'], { Mike: PARS, Dave: PARS }, { strokes: { Dave: 1 } });
  assert.deepEqual(pts(r.results.match_play), { Dave: 9.5, Mike: 8.5 });
  assert.deepEqual(pts(r.results.skins, 'skins_won'), { Mike: 0, Dave: 0 }, 'plain skins is gross');
});
t('two strokes with hole handicaps: they fall on the two hardest holes', () => {
  const r = play(['match_play'], { Mike: more(PARS, 3, 11, 17), Dave: more(PARS, 1, 5, 8, 10, 14) }, { strokes: { Dave: 2 }, hcp: true });
  assert.deepEqual(r.strokes[0].by.Dave, { 4: 1, 13: 1 });
  assert.deepEqual(pts(r.results.match_play), { Mike: 9, Dave: 9 });
});
t('a default order on a card with no hole handicaps: par 5s first, par 3s last, front then back', () => {
  const o = defaultStrokeOrder(Object.fromEntries(PARS.map((p, i) => [i + 1, p])), 18);
  const holes = Object.entries(o).sort((a, b) => a[1] - b[1]).map(([h]) => Number(h));
  assert.deepEqual(holes, [4, 13, 9, 18, 5, 14, 6, 15, 2, 11, 8, 17, 1, 10, 3, 12, 7, 16]);
  assert.deepEqual([...holes].sort((a, b) => a - b), PARS.map((_, i) => i + 1), 'every hole once');
  for (const k of [1, 2, 3, 9, 12, 18]) assert.equal(Object.keys(defaultStrokeOrder({}, k)).length, k);
});
t('half a set of hole handicaps, or the same number twice, uses the default order', () => {
  const base = { event: { holes: 9, enabled_games_json: '["match_play"]', use_handicaps: 1 }, scores: [], teams: [{ id: 'a', handicap_strokes: 0 }, { id: 'b', handicap_strokes: 1 }] };
  const card = (f) => PARS.slice(0, 9).map((par, i) => ({ hole_number: i + 1, par, hcp_index: f(i) }));
  for (const f of [(i) => (i < 5 ? i + 1 : null), () => 3]) assert.deepEqual(roundResults({ ...base, eventHoles: card(f) }).strokes[0].by.b, { 4: 1 });
  assert.deepEqual(roundResults({ ...base, eventHoles: card((i) => 9 - i) }).strokes[0].by.b, { 9: 1 });
});
t('net Stableford and net skins give whole strokes: 9 strokes and all pars is 45, 10 is 46', () => {
  for (const [s, want] of [[9, 45], [10, 46], [18, 54], [20, 56]]) assert.equal(pts(play(['stableford'], { Ann: PARS, Ben: PARS }, { strokes: { Ben: s } }).results.stableford).Ben, want);
  const r = play(['net_skins'], { Ann: PARS, Ben: PARS }, { strokes: { Ben: 1 } });
  assert.deepEqual(pts(r.results.net_skins, 'skins_won'), { Ben: 4, Ann: 0 }, 'hole 4 pays 4, the rest stay tied');
});
t('Nassau and nines: strokes on real holes too', () => {
  const r = play(['nassau', 'nine_points'], { Ann: PARS, Ben: PARS, Cat: PARS }, { strokes: { Cat: 1 } });
  assert.deepEqual(pts(r.results.nassau.back), { Ann: 3, Ben: 3, Cat: 3 });
  assert.equal(pts(r.results.nassau.front).Cat, 3.67);
  assert.deepEqual(pts(r.results.nine_points), { Cat: 56, Ann: 53, Ben: 53 }); // 17 x 3 plus 5, 2, 2
});
t('Wolf counts strokes', () => {
  const r = play(['wolf'], { Ann: all(4), Ben: all(4), Cat: all(4) }, { strokes: { Ann: 1 }, wolfPicks: [{ hole_number: 4, wolf_team_id: 'Ann', partner_team_id: null }] });
  const p = pts(r.results.wolf.standings);
  assert.ok(p.Ann > p.Ben && p.Ann > p.Cat, 'Ann wins hole 4 alone with her stroke');
});
t('stroke play part way: only the strokes used so far', () => {
  const r = play(['stroke_play'], { Ann: PARS.slice(0, 3), Ben: PARS.slice(0, 4) }, { strokes: { Ben: 2 }, hcp: true, holes: 18 });
  const row = (id) => r.results.stroke_play.find((x) => x.team_id === id);
  assert.equal(row('Ben').net_to_par, -1, 'hole 4 is the hardest, 13 is still to come');
  assert.equal(row('Ann').net_to_par, 0);
  const done = play(['stroke_play'], { Ann: PARS, Ben: PARS }, { strokes: { Ben: 2 } }).results.stroke_play.find((x) => x.team_id === 'Ben');
  assert.equal(done.net_strokes, 70, 'a finished card has used them all');
});
t('the switch off means no strokes in any game', () => {
  const games = ['stroke_play', 'match_play', 'nassau', 'net_skins', 'wolf', 'nine_points'];
  const picks = [{ hole_number: 4, wolf_team_id: 'Ben', partner_team_id: null }];
  const cards = { Ann: PARS, Ben: PARS, Cat: PARS };
  const off = play(games, cards, { strokes: { Ben: 9 }, on: false, wolfPicks: picks });
  const none = play(games, cards, { wolfPicks: picks });
  for (const g of games.slice(1)) assert.deepEqual(off.results[g], none.results[g], g);
  assert.ok(off.results.stroke_play.every((r) => r.net_to_par === 0));
  assert.deepEqual(off.strokes, []);
});
t('a plus handicap gives strokes back; in a match the others get the difference', () => {
  const r = play(['match_play', 'stroke_play'], { Ann: PARS, Ben: PARS }, { strokes: { Ann: -2 } });
  assert.equal(r.strokes.length, 2);
  assert.deepEqual(Object.keys(r.strokes[0].by.Ben), ['4', '13'], 'Ben gets 2 in the match');
  assert.deepEqual(r.strokes[1].by.Ann, { 7: -1, 16: -1 }, 'Ann gives back on the two easiest');
  assert.equal(pts(r.results.match_play).Ben, 10);
});
t('the card says which holes, in words', () => {
  const r = play(['match_play'], { Mike: PARS, Dave: PARS }, { strokes: { Dave: 2 }, hcp: true });
  assert.equal(strokeSentence('Dave', r.strokes[0].by.Dave, 18), 'Dave gets a stroke on 4 and 13.');
  assert.equal(strokeSentence('Dave', {}, 18), '');
  const by = (s) => play(['stroke_play'], { Mike: PARS, Dave: PARS }, { strokes: { Dave: s }, hcp: true }).strokes[0].by.Dave;
  assert.equal(strokeSentence('Dave', by(18), 18), 'Dave gets a stroke on every hole.');
  assert.equal(strokeSentence('Dave', by(20), 18), 'Dave gets a stroke on every hole, and one more on 4 and 13.');
  assert.equal(strokeSentence('Dave', by(-1), 18), 'Dave gives back a stroke on 16.');
});
t('a group\'s own card takes strokes off the field\'s lowest, like the board', () => {
  const holes = PARS.map((par, i) => ({ hole_number: i + 1, par, hcp_index: SI[i] }));
  const team = (id, h) => ({ id, team_name: id, handicap_strokes: h, scores: Object.fromEntries(PARS.map((p, i) => [i + 1, p])) });
  const ctx = { event: { holes: 18, status: 'live', enabled_games: ['match_play'], use_handicaps: 1, low_handicap: 0 }, holes, teams: [team('c', 3), team('d', 5)] };
  assert.deepEqual(Object.keys(cardRound(ctx).strokes[0].by.c), ['2', '4', '13']);
});
t('a card saved on a phone before this change still scores', () => {
  const ctx = { event: { enabled_games: ['match_play'], status: 'live' }, holes: PARS.map((par, i) => ({ hole_number: i + 1, par })), teams: [{ id: 'a', team_name: 'A', scores: { 4: 5 } }, { id: 'b', team_name: 'B', handicap_strokes: 1, scores: { 4: 5 } }] };
  assert.deepEqual(pts(cardRound(ctx).results.match_play), { b: 1, a: 0 });
});

// ── Games (FL-108) ───────────────────────────────────────────
t('Nassau presses: only the holes of the bet that was pressed', () => {
  // Ann wins 3 to 8, Ben wins 10 to 12, the rest halved.
  const cards = { Ann: less(PARS, 3, 4, 5, 6, 7, 8), Ben: less(PARS, 10, 11, 12) };
  const run = (game_type, hole_number) => play(['nassau'], cards, { presses: [{ game_type, hole_number, team_id: 'Ben' }] }).results.nassau.presses?.[0];
  const back = run('nassau_back', 3);
  assert.deepEqual([back.from_hole, back.to_hole, pts(back.results)], [10, 18, { Ben: 6, Ann: 3 }], 'a back nine press taken early counts the back nine');
  assert.deepEqual([run('nassau_back', 12).from_hole, run('nassau_back', 12).to_hole], [12, 18]);
  assert.deepEqual([run('nassau_front', 5).from_hole, run('nassau_front', 5).to_hole], [5, 9]);
  assert.equal(run('nassau_front', 12), undefined, 'the front is over on 12');
  assert.deepEqual([run('nassau_overall', 12).from_hole, run('nassau_overall', 12).to_hole], [12, 18]);
});
t('a skins press is skins, from that hole, with its own carry', () => {
  const r = play(['skins'], { Ann: less(PARS, 1, 6), Ben: less(PARS, 9) }, { presses: [{ game_type: 'skins', hole_number: 7, team_id: 'Ben' }] }).results;
  assert.deepEqual(pts(r.skins, 'skins_won'), { Ann: 6, Ben: 3 });
  assert.deepEqual(pts(r.skins_presses[0].results, 'skins_won'), { Ben: 3, Ann: 0 });
  const tally = moneyByGame(r, { skins: 1 }, [{ id: 'Ann' }, { id: 'Ben' }]).skins;
  assert.deepEqual(tally, { Ann: 0, Ben: 0 }, '6 to 3, and 0 to 3 in the press');
});
t('which presses a hole offers, and why one is refused', () => {
  const games = ['nassau', 'match_play', 'skins'];
  assert.deepEqual(pressesOn(games, 5, 18), ['nassau_front', 'nassau_overall', 'match_play', 'skins']);
  assert.deepEqual(pressesOn(games, 12, 18), ['nassau_back', 'nassau_overall', 'match_play', 'skins']);
  assert.deepEqual(pressesOn(['nassau'], 5, 9), ['nassau_overall'], 'nine holes are one match');
  const ev = { holes: 18, enabled_games_json: '["nassau"]' };
  assert.equal(pressProblem(ev, 'nassau_front', 9), null);
  for (const [g, h] of [['nassau_front', 10], ['nassau_back', 9], ['skins', 3], ['nassau', 3], ['nassau_overall', 19], ['nassau_overall', 0], ['nassau_overall', 1.5], ['nassau_overall', '2x'], ['toString', 1]]) assert.ok(pressProblem(ev, g, h), `${g} ${h}`);
});
t('Wolf: 2 each for the pair, 3 each against them, 4 alone, 2 each against a lone wolf, never a minus', () => {
  const hole = (partner, ...s) => pts(play(['wolf'], Object.fromEntries(['Ann', 'Ben', 'Cat', 'Dan'].map((x, i) => [x, [s[i]]])), { holes: 18, wolfPicks: [{ hole_number: 1, wolf_team_id: 'Ann', partner_team_id: partner }] }).results.wolf.standings);
  assert.deepEqual(hole('Ben', 3, 5, 4, 4), { Ann: 2, Ben: 2, Cat: 0, Dan: 0 });
  assert.deepEqual(hole('Ben', 5, 5, 4, 6), { Cat: 3, Dan: 3, Ann: 0, Ben: 0 });
  assert.deepEqual(hole(null, 3, 4, 4, 4), { Ann: 4, Ben: 0, Cat: 0, Dan: 0 });
  assert.deepEqual(hole(null, 5, 4, 6, 6), { Ben: 2, Cat: 2, Dan: 2, Ann: 0 });
  for (const p of ['Ben', null]) assert.deepEqual(hole(p, 4, 5, 4, 6), { Ann: 0, Ben: 0, Cat: 0, Dan: 0 }, 'a tie');
});
t('nine points: 9 on every hole, four players 5 3 1 0, level players share', () => {
  const one = (...s) => Object.values(pts(play(['nine_points'], Object.fromEntries(s.map((v, i) => [`p${i}`, [v]])), { holes: 18 }).results.nine_points)).sort((a, b) => b - a);
  assert.deepEqual(one(3, 4, 5, 6), [5, 3, 1, 0]);
  assert.deepEqual(one(3, 3, 4, 4), [4, 4, 0.5, 0.5]);
  assert.deepEqual(one(4, 4, 4, 4), [2.25, 2.25, 2.25, 2.25]);
  assert.deepEqual(one(3, 4, 4, 4), [5, 1.33, 1.33, 1.33]);
  assert.deepEqual(one(3, 4, 5), [5, 3, 1]);
  assert.deepEqual(one(3, 3, 5), [4, 4, 1]);
  assert.deepEqual(one(3, 5, 5), [5, 2, 2]);
  assert.deepEqual(one(4, 4), [4.5, 4.5]);
});
t('nine points: two threesomes each play for their own nine', () => {
  const cards = { A: [3], B: [4], C: [5], D: [4], E: [5], F: [6] };
  const r = play(['nine_points'], cards, { holes: 18, groups: { A: 'g1', B: 'g1', C: 'g1', D: 'g2', E: 'g2', F: 'g2' } });
  assert.deepEqual(pts(r.results.nine_points), { A: 5, D: 5, B: 3, E: 3, C: 1, F: 1 });
});
t('a 9-hole Nassau is one match', () => {
  const r = play(['nassau'], { Ann: PARS.slice(0, 9), Ben: more(PARS.slice(0, 9), 1) }).results;
  assert.deepEqual(Object.keys(r.nassau), ['overall']);
  assert.deepEqual(moneyByGame(r, { nassau: 5 }, [{ id: 'Ann' }, { id: 'Ben' }]).nassau, { Ann: 500, Ben: -500 });
});
t('shotgun skins go in the order played', () => {
  const r = play(['skins'], { Reds: more(PARS, 1), Blues: PARS }, { starts: [16, 17] }).results;
  assert.deepEqual(pts(r.skins, 'skins_won'), { Blues: 4, Reds: 0 });
});
t('a hole left blank: waits while the round is on, lost when it is finished', () => {
  const ben = PARS.map((v, i) => (i === 4 ? null : v));
  const live = play(['match_play', 'nassau'], { Ann: PARS, Ben: ben });
  assert.deepEqual(pts(live.results.match_play), { Ann: 8.5, Ben: 8.5 });
  assert.deepEqual(live.blanks, [{ hole_number: 5, team_id: 'Ben', team_name: 'Ben', past: true }]);
  const done = play(['match_play', 'nassau'], { Ann: PARS, Ben: ben }, { status: 'completed' });
  assert.deepEqual(pts(done.results.match_play), { Ann: 9.5, Ben: 8.5 });
  assert.deepEqual(pts(done.results.nassau.front), { Ann: 5, Ben: 4 });
  assert.deepEqual(pts(done.results.nassau.back), { Ann: 4.5, Ben: 4.5 });
});
t('a hole nobody played is never lost, and a no-show isn\'t in the match', () => {
  const short = play(['match_play'], { Ann: PARS.slice(0, 12), Ben: more(PARS.slice(0, 12), 1) }, { status: 'completed', holes: 18 });
  assert.deepEqual(pts(short.results.match_play), { Ann: 6.5, Ben: 5.5 });
  const gone = play(['match_play'], { Ann: PARS, Ben: PARS, Cat: [] }, { status: 'completed' });
  assert.deepEqual(pts(gone.results.match_play), { Ann: 9, Ben: 9, Cat: 0 });
  const alone = play(['match_play'], { Ann: PARS, Ben: [] }, { status: 'completed' });
  assert.deepEqual(pts(alone.results.match_play), { Ann: 0, Ben: 0 });
});
t('skins riding after a player leaves, and not before a hole is over', () => {
  const ctx = (rows) => ({ bet_config: {}, event: { enabled_games: ['skins'], status: 'live', use_handicaps: 0 }, holes: PARS.map((par, i) => ({ hole_number: i + 1, par })), teams: Object.entries(rows).map(([id, s]) => ({ id, team_name: id, handicap_strokes: 0, scores: Object.fromEntries(s.map((v, i) => [i + 1, v])) })) });
  const riding = (rows) => { const c = ctx(rows); return skinsRiding(c, cardRound(c).results); };
  assert.equal(riding({ Ann: [3, 3, 4, 4, 4], Ben: [4, 4, 4, 4, 4], Cat: [4, 4] }), 4);
  assert.equal(riding({ Ann: [3, 4], Ben: [4, 4], Cat: [4, null] }), null, 'Cat still has hole 2 to come');
  assert.equal(riding({ Ann: [4, 4], Ben: [4, 4], Cat: [4, 4] }), 3);
  assert.equal(riding({ Ann: [4, 4], Ben: [4, 4], Cat: [4, 3] }), null);
  assert.equal(riding({ Ann: [4], Ben: [4], Cat: [] }), null, 'the first hole is still open');
  const withStrokes = ctx({ Ann: [4], Ben: [4] }); withStrokes.teams[1].handicap_strokes = 18; withStrokes.event.use_handicaps = 1;
  assert.equal(skinsRiding(withStrokes, cardRound(withStrokes).results), 2, 'plain skins: strokes don\'t break the tie');
});

// ── A ball picked up (Games Guy's G2) ────────────────────────
// A blank is the worst score on its hole once the round is finished, never
// while it's on. A pair in Wolf plays on with the other ball.
const pair = [{ hole_number: 1, wolf_team_id: 'Amy', partner_team_id: 'Bob' }], lone = [{ hole_number: 1, wolf_team_id: 'Amy', partner_team_id: null }];
const wolfPts = (wolfPicks, cards, status) => pts(play(['wolf'], cards, { holes: 18, wolfPicks, status }).results.wolf.standings);
t('Wolf: the wolf picks up and the partner wins the hole, also while the round is on', () => {
  const cards = { Amy: [null, 4], Bob: [4, 5], Cal: [5, 5], Dee: [5, 5] };
  for (const status of ['live', 'completed']) assert.deepEqual(wolfPts(pair, cards, status), { Amy: 2, Bob: 2, Cal: 0, Dee: 0 }, status);
});
t('Wolf: the wolf has no score yet and the partner is behind: lost only when it is finished', () => {
  const cards = { Amy: [null, 4], Bob: [6, 5], Cal: [5, 5], Dee: [5, 5] };
  assert.deepEqual(wolfPts(pair, cards, 'live'), { Amy: 0, Bob: 0, Cal: 0, Dee: 0 });
  assert.deepEqual(wolfPts(pair, cards, 'completed'), { Amy: 0, Bob: 0, Cal: 3, Dee: 3 });
});
t('Wolf: a lone wolf who picks up loses the hole, and wins it when all the others pick up', () => {
  const cards = { Amy: [null, 4], Bob: [5, 5], Cal: [6, 5], Dee: [5, 5] };
  assert.deepEqual(wolfPts(lone, cards, 'live'), { Amy: 0, Bob: 0, Cal: 0, Dee: 0 });
  assert.deepEqual(wolfPts(lone, cards, 'completed'), { Amy: 0, Bob: 2, Cal: 2, Dee: 2 });
  const others = { Amy: [6, 4], Bob: [null, 5], Cal: [null, 5], Dee: [null, 5] };
  assert.deepEqual(wolfPts(lone, others, 'live'), { Amy: 0, Bob: 0, Cal: 0, Dee: 0 });
  assert.deepEqual(wolfPts(lone, others, 'completed'), { Amy: 4, Bob: 0, Cal: 0, Dee: 0 });
  assert.deepEqual(wolfPts(lone, { Amy: [null, 4], Bob: [null, 5], Cal: [null, 5], Dee: [null, 5] }, 'completed'), { Amy: 0, Bob: 0, Cal: 0, Dee: 0 }, 'nobody finished it');
});
t('skins: the only score on a hole takes the skin once the round is finished, or the others have played on', () => {
  const skins = (cards, status, o = {}) => pts(play(['skins'], cards, { holes: 18, status, ...o }).results.skins, 'skins_won');
  const a = { Ann: [5, 4], Ben: [null, 3] };
  assert.deepEqual(skins(a, 'completed'), { Ann: 1, Ben: 1 });
  assert.deepEqual(skins(a, 'live'), { Ann: 1, Ben: 1 }, 'Ben has played on');
  assert.deepEqual(skins({ Ann: [4, 4], Ben: [5] }, 'live'), { Ann: 1, Ben: 0 }, 'Ben still has hole 2 to play');
  const b = { Ann: [4, 4, 4], Ben: [4, null, 3] };
  assert.deepEqual(skins(b, 'completed'), { Ann: 2, Ben: 1 }, 'the tie on 1 rides to 2');
  assert.deepEqual(skins({ Ann: [4, 4], Ben: [5, 5], Cat: [] }, 'completed'), { Ann: 2, Ben: 0, Cat: 0 }, 'a no-show changes nothing');
  assert.deepEqual(skins({ Ann: [4, 4], Ben: [] }, 'completed'), { Ann: 0, Ben: 0 }, 'nobody to win from');
  assert.deepEqual(skins({ Ann: [4, 4, 4], Ben: [4, 4, 4], Cat: [5, null, null] }, 'completed'), { Ann: 0, Ben: 0, Cat: 0 }, 'two others tied: the third doesn\'t matter');
  const net = play(['net_skins'], a, { holes: 18, status: 'completed', strokes: { Ben: 1 } }).results.net_skins;
  assert.deepEqual(pts(net, 'skins_won'), { Ann: 1, Ben: 1 });
});
t('nine points: a ball picked up is last on its hole once the round is finished', () => {
  const nines = (cards, status) => pts(play(['nine_points'], cards, { holes: 18, status }).results.nine_points);
  assert.deepEqual(nines({ A: [4, 4], B: [5, 4], C: [null, 4] }, 'completed'), { A: 8, B: 6, C: 4 });
  assert.deepEqual(nines({ A: [4], B: [null], C: [null, 4], D: [5, 5] }, 'completed'), { A: 6, B: 0, C: 6, D: 6 }, 'B never played');
  assert.deepEqual(nines({ A: [4, 4], B: [null, 4], C: [null, 4] }, 'completed'), { A: 8, B: 5, C: 5 }, 'two picked up: they share 3 and 1');
  assert.deepEqual(nines({ A: [4], B: [5], C: [] }, 'completed'), { A: 6, B: 3, C: 0 }, 'somebody who never showed up isn\'t last, they aren\'t in it');
  for (const s of ['live', 'completed']) assert.equal(Object.values(nines({ A: [4, 4], B: [5, 4], C: [null, 4], D: [6, 6] }, s)).reduce((x, y) => x + y, 0), 18, 'nine on every hole');
});
t('the card says what a blank hole means, for every game it matters in', () => {
  const say = (games, cards, status = 'live', o = {}) => {
    const r = play(games, cards, { holes: 18, status, ...o });
    return blankWords(r, { finished: status === 'completed' });
  };
  const two = { Ann: [4, 4, 4], Ben: [4, null, 4] };
  assert.deepEqual(say(['match_play'], two), ['Hole 2 has no score for Ben. It counts as lost in the match when the round is finished.']);
  assert.deepEqual(say(['match_play', 'skins'], two, 'completed'), ['Hole 2 has no score for Ben. It counts as lost in the match and as the worst score in Skins.']);
  assert.deepEqual(say(['skins', 'nine_points'], { Ann: [4, 4, 4], Ben: [4, null, 4], Cat: [4, 5, 4] }), ['Hole 2 has no score for Ben. It counts as the worst score in Nine Points when the round is finished.'], 'two others have a score: skins is the same either way');
  assert.deepEqual(say(['wolf'], { Amy: [null, 4], Bob: [4, 5], Cal: [5, 5], Dee: [5, 5] }, 'live', { wolfPicks: pair }), ['Hole 1 has no score for Amy. In Wolf the other ball of the pair counts.']);
  assert.deepEqual(say(['wolf'], { Amy: [null, 4], Bob: [4, 5], Cal: [5, 5], Dee: [5, 5] }, 'live', { wolfPicks: lone }), ['Hole 1 has no score for Amy. It counts as the worst score in Wolf when the round is finished.']);
  assert.deepEqual(say(['skins'], { Ann: [4, 4], Ben: [4] }), [], 'the newest hole isn\'t left out yet');
  assert.deepEqual(say(['skins'], { Ann: all(4), Ben: [4, 4] }, 'completed'), ['Holes 3 to 18 have no score for Ben. They count as the worst score in Skins.']);
  assert.deepEqual(say(['stableford'], two), [], 'no score is no points, as on every card');
  // The finish question: the last hole too, and a match of three.
  assert.deepEqual(say(['match_play'], { Ann: [4, 4], Ben: [4] }, 'completed'), ['Hole 2 has no score for Ben. It counts as lost in the match.']);
  assert.deepEqual(say(['match_play'], { Ann: [4, 4], Ben: [4], Cat: [4] }, 'completed'), ['Hole 2 has no score for Ben and Cat. It counts as lost in the match.']);
  assert.deepEqual(say(['match_play'], { Ann: [4, 4], Ben: [4, 4], Cat: [4] }, 'completed'), [], 'two have a score: nothing changes');
});

t('the same strokes in two games are said once, whatever order the players come in', () => {
  const teams = ['Dan', 'Ann', 'Cat', 'Ben'].map((id, i) => ({ id, team_name: id, handicap_strokes: [0, 5, 0, 9][i], play_group_id: i % 2 ? 'g1' : 'g2' }));
  const r = roundResults({ event: { holes: 18, status: 'live', use_handicaps: 1, enabled_games_json: '["match_play","nine_points"]' }, teams: teams.map((x) => ({ ...x, handicap_strokes: x.id === 'Ann' ? 0 : x.handicap_strokes })), scores: [], eventHoles: PARS.map((par, i) => ({ hole_number: i + 1, par })) });
  assert.deepEqual(r.strokes.map((s) => s.games), [['match_play', 'nine_points']]);
});

// ── Presses in a round that starts on 10 (G3) ────────────────
t('a press counts the holes still to be played, in the order they are played', () => {
  const ten = [10, 10];
  const won = { Ann: less(PARS, 10, 11, 12), Ben: less(PARS, 5) };
  const run = (game_type, hole, o = {}) => { const r = play([game_type === 'match_play' ? 'match_play' : 'nassau'], won, { starts: ten, presses: [{ game_type, team_id: 'Ben', hole_number: hole }], ...o }).results; return (r.match_play_presses || r.nassau.presses || [])[0]; };
  for (const g of ['match_play', 'nassau_overall', 'nassau_front']) {
    const p = run(g, 3); assert.deepEqual([p.from_hole, p.to_hole, pts(p.results)], [3, 9, { Ben: 4, Ann: 3 }], g);
  }
  const late = run('match_play', 12); assert.deepEqual([late.from_hole, late.to_hole, pts(late.results)], [12, 9, { Ann: 8, Ben: 8 }], '12 to 18, then 1 to 9');
  assert.deepEqual([run('nassau_back', 12).from_hole, run('nassau_back', 12).to_hole], [12, 18]);
  assert.equal(run('nassau_back', 3), undefined, 'the back nine is over on 3');
  assert.deepEqual([run('match_play', 3, { starts: null }).from_hole, run('match_play', 3, { starts: null }).to_hole], [3, 18], 'from hole 1 as before');
  // Two groups on the course, one off 1 and one off 10: each side's own order.
  const two = play(['match_play'], won, { starts: [1, 10], presses: [{ game_type: 'match_play', team_id: 'Ben', hole_number: 3 }, { game_type: 'match_play', team_id: 'Ann', hole_number: 3 }] }).results.match_play_presses;
  assert.deepEqual(two.map((p) => `${p.pressed_by} ${p.from_hole} ${p.to_hole}`), ['Ben 3 9', 'Ann 3 18']);
  const label = (hole) => gameSections(play(['match_play'], won, { starts: ten, presses: [{ game_type: 'match_play', team_id: 'Ben', hole_number: hole }] }).results)[0].parts[1].label;
  assert.equal(label(3), 'Press by Ben: holes 3 to 9'); assert.equal(label(12), 'Press by Ben: holes 12 to 18 and 1 to 9');
  const skins = play(['skins'], won, { starts: ten, presses: [{ game_type: 'skins', team_id: 'Ben', hole_number: 3 }] }).results.skins_presses[0];
  assert.deepEqual([skins.from_hole, skins.to_hole, pts(skins.results)], [3, 9, { Ben: 3, Ann: 0 }]);
});

// ── A trip with a missed day (G4) ────────────────────────────
t('total strokes of a trip: whoever missed a day has no place, below those who played them all', () => {
  const day = (k, rows, done = true) => ({ round_number: k, done, teams: Object.entries(rows).map(([team_name, v]) => ({ team_name, holes_completed: v == null ? 0 : 18, to_par: v ?? 0, net_to_par: v ?? 0, sf_points: 36 - (v ?? 0) })) });
  const out = (rows) => rows.map((r) => [r.team_name, r.position, r.total]);
  const three = [day(1, { Ann: 2, Cat: 3, Ben: 4 }), day(2, { Ann: 2, Cat: 3, Ben: null }), day(3, { Ann: 2, Cat: 3 })];
  for (const by of ['gross', 'net']) assert.deepEqual(out(combineRounds(three, by)), [['Ann', 1, 6], ['Cat', 2, 9], ['Ben', null, 4]], by);
  assert.deepEqual(out(combineRounds(three, 'stableford')).map((r) => r.slice(0, 2)), [['Ann', 1], ['Cat', 2], ['Ben', 3]], 'points just add up');
  const live = [day(1, { Ann: 2, Cat: 3, Ben: 4 }), day(2, { Ann: 2, Cat: null, Ben: null }, false)];
  assert.deepEqual(out(combineRounds(live)).map((r) => r.slice(0, 2)), [['Cat', 1], ['Ann', 2], ['Ben', 3]], 'a day that is still on isn\'t missed yet');
  assert.deepEqual(out(combineRounds([day(1, { Ann: 2, Ben: null }, false), day(2, { Ann: 2, Ben: -5 }, false)])), [['Ann', 1, 4], ['Ben', null, -5]], 'day 1 was never closed, but day 2 is on');
});

// ── A missing score in stroke play (Games Guy's H1) ─────────
// Stroke play needs a score on every hole (Rule 3.3c). Once the round is
// finished only those who have one wherever anybody has one get a place.
const places = (r, game = 'stroke_play') => gameSections(r.results).find((g) => g.game === game).parts[0].rows.map((x) => `${x.place} ${x.team_name}`);
const NINE = PARS.slice(0, 9); const without = (card, ...holes) => card.map((v, i) => (holes.includes(i + 1) ? null : v));
const MIKE = more(NINE, 1);
t('stroke play: a ball picked up, or going home early, doesn\'t win the round', () => {
  for (const dave of [without(NINE, 5), NINE.slice(0, 5)]) {
    const r = play(['stroke_play'], { Mike: MIKE, Dave: dave }, { holes: 9, status: 'completed' });
    assert.deepEqual(places(r), ['1 Mike', '– Dave']);
    assert.equal(resultLine({ results: r.results }), 'Mike won with 37');
  }
  const r = play(['stroke_play'], { Mike: MIKE, Dave: without(NINE, 5) }, { holes: 9, status: 'completed', strokes: { Dave: 3 } });
  assert.deepEqual(places(r), ['1 Mike', '– Dave'], 'net too');
  assert.match(gameSections(r.results)[0].parts[0].rows[1].text, /8 of 9 holes/, 'their score still shows');
});
t('stroke play while the round is on: to par on the holes played, as before', () => {
  assert.deepEqual(places(play(['stroke_play'], { Mike: MIKE, Dave: without(NINE, 5) }, { holes: 9 })), ['1 Dave', '2 Mike']);
  assert.deepEqual(places(play(['stroke_play'], { Mike: MIKE, Dave: NINE.slice(0, 5) }, { holes: 9 })), ['1 Dave', '2 Mike']);
});
t('stroke play: a round cut short for everybody has places, and so does a hole nobody scored', () => {
  assert.deepEqual(places(play(['stroke_play'], { Mike: MIKE.slice(0, 6), Dave: NINE.slice(0, 6) }, { holes: 9, status: 'completed' })), ['1 Dave', '2 Mike']);
  assert.deepEqual(places(play(['stroke_play'], { Mike: without(MIKE, 4), Dave: without(NINE, 4) }, { holes: 9, status: 'completed' })), ['1 Dave', '2 Mike']);
  assert.deepEqual(places(play(['stroke_play'], { Mike: MIKE, Dave: NINE, Nora: [] }, { holes: 9, status: 'completed' })), ['1 Dave', '2 Mike', '– Nora']);
  // A shotgun stopped by rain: everybody played the first twelve of their own.
  const from = (start) => PARS.map((p, i) => ((i + 1 - start + 18) % 18 < 12 ? p : null));
  const rain = { A: from(1), B: more(from(7).map((v) => v ?? 0), 8).map((v, i) => (from(7)[i] == null ? null : v)) };
  assert.deepEqual(places(play(['stroke_play'], rain, { status: 'completed', starts: [1, 7] })), ['1 A', '2 B']);
  assert.deepEqual(places(play(['stroke_play'], { ...rain, B: without(rain.B, 9) }, { status: 'completed', starts: [1, 7] })), ['1 A', '– B'], 'a hole left out on the way still counts');
  assert.deepEqual(places(play(['stroke_play'], { A: PARS, B: from(7) }, { status: 'completed', starts: [1, 7] })), ['1 A', '– B'], 'A played them all, B went home');
});
t('stroke play: when nobody has every hole nobody has a place', () => {
  const r = play(['stroke_play'], { Mike: without(MIKE, 2), Dave: without(NINE, 5) }, { holes: 9, status: 'completed' });
  assert.deepEqual(places(r), ['– Dave', '– Mike']);
  assert.equal(resultLine({ results: r.results }), 'Our round is in the books');
});
const bundle = (cards, o = {}) => { const r = play(['stroke_play'], cards, { holes: 9, status: 'completed', ...o }); const names = Object.keys(cards); return { ...r, event: { id: 'e', name: 'R', date: '2027-01-02' }, teams: names.map((id) => ({ id, team_name: id })), scores: names.flatMap((id) => cards[id].map((v, i) => ({ team_id: id, hole_number: i + 1, strokes: v })).filter((x) => x.strokes != null)) }; };
t('the season: no win and no points for a card with a hole missing, but they played', () => {
  const s = scoreRound(bundle({ Mike: MIKE, Dave: without(NINE, 5), Ann: more(NINE, 1, 2) }), { show_up_points: 1 });
  assert.deepEqual(s.entries.map((e) => [e.team_name, e.points, !!e.no_place]), [['Mike', 3, false], ['Ann', 2, false], ['Dave', 1, true]]);
  assert.deepEqual(buildStandings([s], {}).map((p) => [p.name, p.wins, p.rounds]), [['Mike', 1, 1], ['Ann', 0, 1], ['Dave', 0, 1]]);
  const none = scoreRound(bundle({ Mike: without(MIKE, 2), Dave: without(NINE, 5) }), {});
  assert.deepEqual(none.entries.map((e) => [e.points, e.pos === 1]), [[0, false], [0, false]], 'nobody won');
  const table = scoreRound(bundle({ Mike: MIKE, Dave: without(NINE, 5), Ann: without(NINE, 6), Bea: more(NINE, 1, 2) }), { points_mode: 'place_table', points_table_json: '[5,3,2,1]' });
  assert.deepEqual(table.entries.map((e) => [e.team_name, e.points]), [['Mike', 5], ['Bea', 3], ['Dave', 0], ['Ann', 0]]);
});
t('the card and the finish question say who gets no place in stroke play', () => {
  const say = (games, cards, status = 'live', o = {}) => blankWords(play(games, cards, { holes: 9, status, ...o }), { finished: status === 'completed' });
  const one = { Mike: MIKE, Dave: without(NINE, 5) };
  for (const st of ['live', 'completed']) assert.deepEqual(say(['stroke_play'], one, st), ['Hole 5 has no score for Dave. Without one Dave gets no place in stroke play.'], st);
  assert.deepEqual(say(['stroke_play'], { Mike: MIKE, Dave: NINE.slice(0, 5) }), [], 'still on: Dave may just be behind');
  assert.deepEqual(say(['stroke_play'], { Mike: MIKE, Dave: NINE.slice(0, 5), Ann: NINE.slice(0, 5) }, 'completed'), ['Holes 6 to 9 have no score for Dave and Ann. Without them Dave and Ann get no place in stroke play.']);
  assert.deepEqual(say(['stroke_play', 'skins'], one, 'completed'), ['Hole 5 has no score for Dave. It counts as the worst score in Skins. Without one Dave gets no place in stroke play.']);
  const many = Object.fromEntries(['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((x) => [x, without(NINE, 5)]));
  assert.deepEqual(say(['stroke_play'], { Mike: MIKE, ...many }, 'completed'), ['Hole 5 has no score for A, B, C and 4 more. Without one they get no place in stroke play.']);
  assert.deepEqual(say(['stableford'], one, 'completed'), []);
});

// ── Every way a round can end, stroke play (Games Guy's J1) ──
// The table in the team's notes, row by row, with 9 holes and with 18. The rule
// is Games Guy's. Somebody has a score on the last hole they play: the round was
// played to the end and everybody needs every hole. Nobody has: it was stopped,
// and a group's own last hole is the end of its round; that hole itself isn't
// needed. A hole nobody has was closed if two sides or more played past it. A
// group is the players on one card, in a shotgun those who started together. But
// more than four golfers on one card are several groups, and nobody said which.
// side: [to par, holes played, { off: starting hole, gaps: [hole], late: first
// hole they have, group }]
function ending(count, sides, { mode, strokes, size, shotgun = false } = {}) {
  const cards = {}, groups = {}, starts = [];
  for (const [name, [vs, went, o = {}]] of Object.entries(sides)) {
    const off = o.off || 1; const mine = Array.from({ length: went }, (_, i) => (off - 1 + i) % count + 1).slice((o.late || 1) - 1).filter((h) => !(o.gaps || []).includes(h));
    const card = Array(count).fill(null); mine.forEach((h, i) => { card[h - 1] = PARS[h - 1] + (i < Math.abs(vs) ? Math.sign(vs) : 0); });
    cards[name] = card; if (o.group) groups[name] = o.group; starts.push(off);
  }
  return [cards, { holes: count, mode, size, strokes, groups, starts: shotgun ? starts : null, status: 'completed' }];
}
const rain = { shotgun: true };
const ENDINGS = (L) => [
  ['E1 all finish', { Ann: [1, L], Ben: [2, L] }, 'Ann, Ben'],
  ['E2 Ben picks up, Ann has them all', { Ann: [3, L], Ben: [0, L, { gaps: [5] }] }, 'Ann', 'Ben'],
  ['E3 everybody picks up somewhere', { Ann: [0, L, { gaps: [2] }], Ben: [1, L, { gaps: [5] }] }, '', 'Ann, Ben'],
  ['E4 the same hole blank for everybody', { Ann: [1, L, { gaps: [4] }], Ben: [0, L, { gaps: [4] }] }, 'Ben, Ann'],
  ['E5 Dave goes home, his group finishes', { Ann: [3, L], Ben: [4, L], Dave: [0, 5] }, 'Ann, Ben', 'Dave'],
  ['E6 Dave goes home, his group stops later', { Ann: [3, 7], Ben: [2, 7], Dave: [0, 5] }, 'Ben, Ann', 'Dave'],
  ['E6 two players, Mike stops after 8', { Mike: [3, 8], Dave: [0, 5] }, 'Mike', 'Dave'],
  ['E7 one hole before his group: can\'t be told from dark', { Ann: [3, 7], Dave: [0, 6] }, 'Dave, Ann'],
  ['E8 one group stops together', { Ann: [0, 7], Ben: [3, 7] }, 'Ann, Ben'],
  ['E9 dark on 8, Ben putts out', { Ann: [0, 7], Ben: [3, 8] }, 'Ann, Ben'],
  ['E9 dark on 8, Ben putts out and leads', { Ann: [2, 7], Ben: [1, 8], Cat: [3, 7] }, 'Ben, Ann, Cat'],
  ['E10 dark on 8, and Ben picked up on 3', { Ann: [2, 8], Ben: [0, 7, { gaps: [3] }], Cat: [3, 7] }, 'Ann, Cat', 'Ben'],
  ['E11 Ben picks up on the last, Ann has them all', { Ann: [3, L], Ben: [0, L - 1] }, 'Ann', 'Ben'],
  ['E12 two groups stop after the same hole', { Ann: [1, 6, { group: 'a' }], Bea: [0, 6, { group: 'b' }] }, 'Bea, Ann'],
  ['E13 two groups stop after different holes', { Ann: [3, 7, { group: 'a' }], Abe: [5, 7, { group: 'a' }], Bea: [-3, 5, { group: 'b' }], Bob: [5, 5, { group: 'b' }] }, 'Bea, Ann, Abe = Bob'],
  ['E13 the group that got further leads', { Ann: [-1, 7, { group: 'a' }], Bea: [0, 5, { group: 'b' }] }, 'Ann, Bea'],
  ['E14 and Abe had gone home', { Ann: [3, 7, { group: 'a' }], Abe: [-4, 5, { group: 'a' }], Bea: [-3, 5, { group: 'b' }] }, 'Bea, Ann', 'Abe'],
  ['E15 one group finishes, the other stops', { Ann: [3, L, { group: 'a' }], Abe: [4, L, { group: 'a' }], Bea: [-3, 5, { group: 'b' }] }, 'Ann, Abe', 'Bea'],
  ['E16 one group plays to the end but each picked up, the other stops', { Ann: [-4, L, { group: 'a', gaps: [3] }], Abe: [-4, L, { group: 'a', gaps: [4] }], Bea: [1, 5, { group: 'b' }], Bob: [0, 5, { group: 'b' }] }, '', 'Ann, Abe, Bea, Bob'],
  ['E17 shotgun, all get round', { Ann: [1, L], Bea: [0, L, { off: 7 }] }, 'Bea, Ann', '', rain],
  ['E18 shotgun on one card, stopped', { Ann: [3, 7], Bea: [-1, 5, { off: 4 }], Cat: [0, 6, { off: 7 }] }, 'Bea, Cat, Ann', '', rain],
  ['E19 shotgun in groups, stopped, Dave left his own', { Ann: [3, 7, { group: 'a' }], Dave: [-3, 4, { group: 'a' }], Bea: [1, 5, { group: 'b', off: 6 }], Bob: [2, 5, { group: 'b', off: 6 }] }, 'Bea, Bob, Ann', 'Dave', rain],
  ['E19 the same on one card', { Ann: [3, 7], Dave: [-3, 4], Bea: [1, 5, { off: 6 }], Bob: [2, 5, { off: 6 }] }, 'Bea, Bob, Ann', 'Dave', rain],
  ['E20 shotgun, stopped, a ball picked up on the way', { Ann: [3, 7], Bea: [-1, 5, { off: 6, gaps: [7] }] }, 'Ann', 'Bea', rain],
  ['E20 and nobody else got to that hole', { Ann: [3, 3], Bea: [-1, 5, { off: 6, gaps: [7] }] }, 'Ann', 'Bea', rain],
  ['E21 shotgun off the last but one, dark on their fourth', { Ann: [3, 5], Bea: [1, 4, { off: L - 1 }], Bob: [0, 3, { off: L - 1 }] }, 'Bob, Bea, Ann', '', rain],
  ['E21 and Bud left a hole earlier', { Ann: [3, 5], Bea: [1, 4, { off: L - 1 }], Bud: [-1, 2, { off: L - 1 }] }, 'Bea, Ann', 'Bud', rain],
  ['M1 shotgun off one hole, three play to the end and each picks up once, Dan goes home', { Ann: [1, L, { off: 4, gaps: [6] }], Ben: [2, L, { off: 4, gaps: [7] }], Cat: [2, L, { off: 4, gaps: [8] }], Dan: [0, 6, { off: 4 }] }, '', 'Ann, Ben, Cat, Dan', rain],
  ['M1 the same, dark before the end', { Ann: [1, L - 2, { off: 4 }], Dan: [0, 5, { off: 4 }] }, 'Ann', 'Dan', rain],
  ['E22 shotgun, one gets all the way round', { Ann: [3, L], Bea: [0, 5, { off: 6 }] }, 'Ann', 'Bea', rain],
  ['E23 team cards, tee times, stopped', { Reds: [0, 8], Blues: [-3, 7], Greens: [-5, 6] }, 'Greens, Blues, Reds', '', { mode: 'distributed' }],
  ['E24 a team card with a hole left out on the way', { Reds: [0, 8], Blues: [-3, 7, { gaps: [3] }], Greens: [1, 6] }, 'Reds, Greens', 'Blues', { mode: 'distributed' }],
  ['E25 one team card has them all', { Reds: [0, L], Blues: [-3, 7], Greens: [-5, 6] }, 'Reds', 'Blues, Greens', { mode: 'distributed' }],
  ['E25 team cards in a shotgun, stopped', { Reds: [0, 8], Blues: [-3, 7, { off: 4 }], Greens: [-5, 6, { off: 4 }] }, 'Greens, Blues, Reds', '', { mode: 'distributed', shotgun: true }],
  ['E26 single golfers, each their own card', { Ann: [2, 8], Ben: [0, 3], Cat: [1, 6] }, 'Ben, Cat, Ann', '', { mode: 'distributed' }],
  ['E29 strokes on the holes played', { Ann: [0, 7, { group: 'a' }], Bea: [1, 5, { group: 'b' }] }, 'Bea, Ann', '', { strokes: { Bea: L } }],
  ['E30 level to par after 5 and after 7', { Ann: [1, 7, { group: 'a' }], Bea: [1, 5, { group: 'b' }], Cat: [3, 7, { group: 'a' }] }, 'Ann = Bea, Cat'],
  ['E31 a side without one score', { Ann: [1, 7], Ben: [0, 7], Nora: [0, 0] }, 'Ben, Ann', '', {}, 'Nora'],
  ['E32 a closed hole, one group plays the rest to the end, the other stops and leads', { Ann: [3, L, { group: 'a', gaps: [4] }], Abe: [5, L, { group: 'a', gaps: [4] }], Bea: [-3, 5, { group: 'b', gaps: [4] }] }, 'Ann, Abe', 'Bea'],
  ['X1 Ann picks up on 3, Ben on the last', { Ann: [1, L, { gaps: [3] }], Ben: [0, L - 1] }, '', 'Ann, Ben'],
  ['X2 shotgun, Reds get round with a pick-up, Blues stop', { Reds: [3, L, { gaps: [4] }], Blues: [-2, 5, { off: 4 }] }, '', 'Reds, Blues', rain],
  ['X3 shotgun, a closed hole, Reds get round, Blues stop', { Reds: [3, L, { gaps: [7] }], Blues: [-2, 5, { off: 4, gaps: [7] }] }, 'Reds', 'Blues', rain],
  ['X4 two groups, both to the end, a closed hole', { Ann: [3, L, { group: 'a', gaps: [4] }], Bea: [1, L, { group: 'b', gaps: [4] }] }, 'Bea, Ann'],
  ['X5 Cat arrives on 3, the others finish', { Ann: [3, L], Cat: [0, L, { late: 3 }] }, 'Ann', 'Cat'],
  ['X6 Cat arrives on 3, they all stop', { Ann: [3, 7], Cat: [0, 7, { late: 3 }] }, 'Ann', 'Cat'],
  ['X7 team cards, Reds reach the end with a hole left out, Blues never got there', { Reds: [0, L, { gaps: [7] }], Blues: [-3, 6] }, '', 'Reds, Blues', { mode: 'distributed' }],
  ['X8 the last hole closed, both groups play up to it', { Ann: [3, L - 1, { group: 'a' }], Bea: [1, L - 1, { group: 'b' }] }, 'Bea, Ann'],
  ['X9 single golfers, stopped, only Ann got past 6 and has nothing there', { Ann: [-1, 7, { gaps: [6] }], Ben: [2, 5] }, 'Ben', 'Ann', { mode: 'distributed' }],
  ['L1 one card, two teams of four, rain', { One: [3, 7], Two: [-3, 5] }, 'Two, One', '', { size: 4 }],
  ['L2 one card, eight golfers, rain', { Al: [3, 7], Bo: [5, 7], Cy: [5, 7], Di: [5, 7], Ed: [-3, 5], Flo: [4, 5], Gus: [4, 5], Hal: [4, 5] }, 'Ed, Al, Flo = Gus = Hal, Bo = Cy = Di', '', {}],
  ['L3 one card, three pairs, rain', { One: [3, 7], Two: [-3, 5], Six: [1, 6] }, 'Two, Six, One', '', { size: 2 }],
  ['L4 one card, two pairs are one group: a pair goes home', { One: [3, 7], Two: [-3, 5] }, 'One', 'Two', { size: 2 }],
  ['L5 one card, eight golfers, Hal goes home and the rest play to the end', { Al: [3, L], Bo: [5, L], Cy: [6, L], Di: [7, L], Ed: [-3, L], Flo: [4, L], Gus: [8, L], Hal: [-4, 5] }, 'Ed, Al, Flo, Bo, Cy, Di, Gus', 'Hal'],
  ['L6 Trip pass card, five golfers, Eve goes home and the rest stop in the rain', { Ann: [1, 7], Ben: [2, 7], Cat: [3, 7], Dan: [4, 7], Eve: [0, 4] }, 'Eve, Ann, Ben, Cat, Dan'],
  ['L7 one card, eight golfers, rain, and Ed picked up on the way', { Al: [3, 7], Bo: [4, 7], Cy: [5, 7], Di: [6, 7], Ed: [-3, 5, { gaps: [3] }], Flo: [-1, 5] }, 'Flo, Al, Bo, Cy, Di', 'Ed'],
  ['L8 shotgun on one card, two teams of four off the same hole', { One: [3, 7, { off: 4 }], Two: [-3, 5, { off: 4 }], Six: [1, 6] }, 'Two, Six, One', '', { size: 4, shotgun: true }],
  ['L9 five on the card and one never came: four are one group, Dave goes home', { Ann: [1, 7], Ben: [2, 7], Cat: [3, 7], Dave: [-1, 4], Nora: [0, 0] }, 'Ann, Ben, Cat', 'Dave', {}, 'Nora'],
  ['X11 dark on the last hole, Ann has them all', { Ann: [3, L], Ben: [1, L - 1] }, 'Ann', 'Ben'],
];
// On a card of more than four the finish question names who stopped well before
// the others, because they may have gone home.
const keep = 'Nobody played to the end, so they keep their places in stroke play.', one = (n) => `Nobody played to the end, so ${n} keeps a place in stroke play.`;
const SOONER = {
  'L1 one card, two teams of four, rain': [`Stopped before the others: Two after hole 5. ${one('Two')}`],
  'L2 one card, eight golfers, rain': [`Stopped before the others: Ed, Flo, Gus and Hal after hole 5. ${keep}`],
  'L3 one card, three pairs, rain': [`Stopped before the others: Two after hole 5. ${one('Two')}`],
  'L6 Trip pass card, five golfers, Eve goes home and the rest stop in the rain': [`Stopped before the others: Eve after hole 4. ${one('Eve')}`],
  'L7 one card, eight golfers, rain, and Ed picked up on the way': [`Stopped before the others: Flo after hole 5. ${one('Flo')}`],
  'L8 shotgun on one card, two teams of four off the same hole': [`Stopped before the others: Two after hole 8. ${one('Two')}`],
};
// "Ann, Ben = Cat": places 1, 2 and 2.
const wanted = (text) => { let n = 0; return text.split(', ').filter(Boolean).flatMap((lot) => { const place = n + 1; return lot.split(' = ').map((name) => { n += 1; return [name, place]; }); }); };
for (const L of [9, 18]) for (const [what, sides, order, gone = '', opts = {}, never = ''] of ENDINGS(L)) t(`${what} (${L} holes)`, () => {
  const [cards, o] = ending(L, sides, opts); const r = play(['stroke_play'], cards, o);
  const placed = wanted(order), out = gone.split(', ').filter(Boolean).sort();
  const rows = places(r).map((x) => x.replace(/^T/, '').split(' ')).filter(([, name]) => name !== never);
  assert.deepEqual(rows.filter(([p]) => p !== '–').map(([p, name]) => [name, Number(p)]).sort(), [...placed].sort(), 'places');
  assert.deepEqual(rows.filter(([p]) => p === '–').map(([, name]) => name).sort(), out, 'no place');
  // The group's page, the share text, the season and the finish question.
  const first = placed.filter(([, p]) => p === 1).map(([name]) => name).sort();
  const line = resultLine({ results: r.results });
  if (first.length === 1) assert.ok(line.startsWith(`${first[0]} won `), line); else assert.match(line, first.length ? /tied/ : /in the books/);
  const s = scoreRound({ ...r, event: { id: 'e', name: 'R', date: '2027-01-02' }, teams: Object.keys(cards).map((id) => ({ id, team_name: id })), scores: Object.keys(cards).flatMap((id) => cards[id].map((v, i) => ({ team_id: id, hole_number: i + 1, strokes: v })).filter((x) => x.strokes != null)) }, {});
  assert.deepEqual(s.entries.filter((x) => !x.no_place).map((x) => [x.team_name, x.pos]).sort(), [...placed].sort(), 'season');
  assert.deepEqual(s.entries.filter((x) => x.no_place).map((x) => x.team_name).sort(), out, 'season, no place');
  const before = play(['stroke_play'], cards, { ...o, status: 'live' }); assert.deepEqual(finishWords(before).filter((l) => /^Stopped before/.test(l)), SOONER[what] || [], 'who stopped sooner');
  const asks = blankWords(play(['stroke_play'], cards, { ...o, status: 'live' }), { finished: true }).join(' '); // with four lines or more they become one
  assert.deepEqual(Object.keys(cards).filter((x) => asks.includes(x)).sort(), out, `the finish question: ${asks}`);
});
t('X10 one golfer alone keeps the place with a hole left out', () => {
  for (const L of [9, 18]) { const [cards, o] = ending(L, { Ann: [1, L, { gaps: [5] }] }); assert.deepEqual(places(play(['stroke_play'], cards, o)), ['1 Ann']); }
});
t('a round that stopped early says so next to the places', () => {
  const note = (sides, o = {}) => { const [cards, more] = ending(9, sides, o); return noPlaceNote(play(['stroke_play'], cards, more).results.stroke_play.map((r) => ({ ...r, holes_completed: r.holes_scored }))); };
  const early = 'The round stopped early. Places go by score to par on the holes played.';
  assert.equal(note({ Ann: [0, 7], Ben: [3, 8] }), early);
  assert.equal(note({ Ann: [0, 7, { gaps: [3] }], Ben: [3, 7] }), `Ann has no place: no score on hole 3. ${early}`);
  assert.equal(note({ Ann: [0, 9], Ben: [3, 9] }), '');
  assert.equal(note({ Ann: [0, 9], Ben: [3, 5] }), 'Ben has no place: no score on holes 6 to 9. Stroke play needs a score on every hole.');
  const [cards, o] = ending(9, { Ann: [3, 7, { group: 'a' }], Bea: [-3, 5, { group: 'b' }] });
  assert.equal(resultLine({ results: play(['stroke_play'], cards, o).results }), 'Bea won at -3 after 5 holes');
});
t('E27, E28 a trip day stopped by rain keeps everybody in the total, a hole missing on the way doesn\'t', () => {
  for (const L of [9, 18]) {
    const day = (k, sides) => { const [cards, o] = ending(L, sides); const r = play(['stroke_play'], cards, o); return { round_number: k, done: true, rankBy: 'gross', missing: r.end.missing, teams: r.results.stroke_play.map((x) => ({ id: x.team_id, team_name: x.team_name, holes_completed: x.holes_scored, to_par: x.gross_to_par })) }; };
    const one = day(1, { Ann: [2, L], Bea: [1, L], Bob: [5, L] });
    const total = (two) => combineDays([one, two], 'gross').rows.map((r) => [r.team_name, r.position, r.total]);
    assert.deepEqual(total(day(2, { Ann: [1, 7, { group: 'a' }], Bea: [1, 5, { group: 'b' }], Bob: [0, 5, { group: 'b' }] })), [['Bea', 1, 2], ['Ann', 2, 3], ['Bob', 3, 5]]);
    assert.deepEqual(total(day(2, { Ann: [1, 7, { group: 'a' }], Bea: [1, 5, { group: 'b', gaps: [3] }], Bob: [0, 5, { group: 'b' }] })), [['Ann', 1, 3], ['Bob', 2, 5], ['Bea', null, 2]], 'picked up');
    assert.deepEqual(total(day(2, { Ann: [1, 7, { group: 'a' }], Bea: [1, 3, { group: 'b' }], Bob: [0, 5, { group: 'b' }] })), [['Ann', 1, 3], ['Bob', 2, 5], ['Bea', null, 2]], 'went home');
  }
});

// ── What the card and the finish question say (Test Guy's K1, K2) ─
t('a shotgun: nobody is told about holes they haven\'t reached yet', () => {
  const only = (from, k) => PARS.map((p, i) => ((i + 1 - from + 18) % 18 < k ? p : null));
  for (const games of [['skins'], ['match_play'], ['stroke_play', 'net_skins'], ['nine_points', 'nassau']]) {
    assert.deepEqual(blankWords(play(games, { Ann: only(1, 3), Ben: only(10, 3) }, { starts: [1, 10] })), [], games.join());
    assert.deepEqual(blankWords(play(games, { Ann: only(1, 4), Ben: only(1, 3), Cat: only(10, 3), Dan: only(10, 3) }, { starts: [1, 1, 10, 10] })), [], games.join());
  }
  assert.deepEqual(blankWords(play(['stroke_play'], { Ann: only(1, 12), Ben: without(only(10, 3), 11) }, { starts: [1, 10] })), ['Hole 11 has no score for Ben. Without one Ben gets no place in stroke play.'], 'played past it');
  // Ben goes on from 18 to 1: hole 17 is behind him, 2 is not.
  assert.deepEqual(blankWords(play(['stroke_play'], { Ann: PARS, Ben: without(only(16, 4), 17) }, { starts: [1, 16] })), ['Hole 17 has no score for Ben. Without one Ben gets no place in stroke play.']);
});
t('the finish question is three lines at most, then one for everybody', () => {
  const field = (k, games) => play(games, Object.fromEntries(Array.from({ length: k }, (_, i) => [`T${i + 1}`, PARS.map((p, h) => (h === i ? p : null))])), { starts: Array.from({ length: k }, (_, i) => i + 1) });
  assert.deepEqual(finishWords(field(18, ['stroke_play', 'skins'])), ['T2, T3, T4 and 15 more have holes without a score. They count as the worst score in Skins.'], 'stopped after a hole each: everybody is level in strokes');
  assert.deepEqual(finishWords(play(['stroke_play', 'match_play'], { A: NINE, B: without(NINE, 1), C: without(NINE, 2), D: without(NINE, 3), E: without(NINE, 4) }, { holes: 9 })), ['B, C, D and E have holes without a score. They get no place in stroke play.']);
  const rain = { A: NINE.slice(0, 7), B: without(NINE, 1).slice(0, 7), C: without(NINE, 2).slice(0, 7), D: without(NINE, 3).slice(0, 7), E: without(NINE, 7, 8, 9).slice(0, 6), F: NINE.slice(0, 4) };
  assert.deepEqual(finishWords(play(['stroke_play', 'match_play'], rain, { holes: 9 })), ['B, C, D and 2 more have holes without a score. They count as lost in the match. B, C and D get no place in stroke play.', 'Stopped before the others: F after hole 4. Nobody played to the end, so F keeps a place in stroke play.'], 'stopped early: the others keep theirs');
  assert.equal(finishWords(play(['stroke_play'], { A: NINE, B: without(NINE, 1), C: without(NINE, 2), D: without(NINE, 3) }, { holes: 9 })).length, 3);
});

// ── Skins while the round is on (H2) ─────────────────────────
t('skins: a ball picked up counts once that player has a later hole, so the card promises what the hole pays', () => {
  const ctx = (rows, more) => ({ bet_config: {}, event: { enabled_games: ['skins', 'net_skins'], status: 'live', use_handicaps: 0, holes: 9, ...more }, holes: NINE.map((par, i) => ({ hole_number: i + 1, par })), teams: Object.entries(rows).map(([id, s]) => ({ id, team_name: id, handicap_strokes: 0, scores: Object.fromEntries(s.map((v, i) => [i + 1, v])) })) });
  const at = (rows, more) => { const c = ctx(rows, more); const r = cardRound(c).results; return [skinsRiding(c, r), pts(r.skins, 'skins_won'), pts(r.net_skins, 'skins_won')]; };
  assert.deepEqual(at({ Ann: [4, 5], Ben: [4] }), [2, { Ann: 0, Ben: 0 }, { Ann: 0, Ben: 0 }], 'Ben may still be putting');
  assert.deepEqual(at({ Ann: [4, 5, 3], Ben: [4, null, 3] }), [2, { Ann: 2, Ben: 0 }, { Ann: 2, Ben: 0 }]);
  const four = { Ann: [4, 5, 3, 6], Ben: [4, null, 3, 5] };
  for (const status of ['live', 'completed']) assert.deepEqual(at(four, { status })[1], { Ann: 2, Ben: 2 }, status);
  assert.deepEqual(at({ ...four, Ben: [4, 5, 3, 5] })[1], { Ann: 0, Ben: 4 }, 'the score is typed after all');
  assert.deepEqual(at({ Ann: [4, 4, null], Ben: [4, null, 4] })[0], null, 'Ann won 2, and hole 3 is still open');
  assert.deepEqual(at({ Ann: [4, 5], Ben: [4, null, 4], Cat: [4] })[0], 2, 'Cat still has 2 to play');
  const say = (rows) => { const c = ctx(rows); c.event.enabled_games = ['skins', 'nine_points']; return blankWords(cardRound(c)); };
  assert.deepEqual(say({ Ann: [4, 5, 3], Ben: [4, null, 3] }), ['Hole 2 has no score for Ben. It counts as the worst score in Skins, and as the worst score in Nine Points when the round is finished.']);
});

t('the finish question on a big card: three holes at most, then how many more, and nothing when somebody got to the end', () => {
  const went = { A: 9, B: 9, C: 7, D: 6, E: 5, F: 4, G: 4, H: 2 }; const ask = (more = {}) => { const [cards, o] = ending(18, Object.fromEntries(Object.entries({ ...went, ...more }).map(([x, k]) => [x, [0, k]]))); return finishWords(play(['stroke_play'], cards, { ...o, status: 'live' })); };
  assert.deepEqual(ask(), [`Stopped before the others: H after hole 2, F and G after hole 4, E after hole 5 and 2 more. ${keep}`]);
  assert.deepEqual(ask({ A: 18 }).filter((l) => /^Stopped/.test(l)), []);
  const [cards, o] = ending(18, { Ann: [0, 9], Ben: [0, 4] }); assert.deepEqual(finishWords(play(['stroke_play'], cards, { ...o, status: 'live' })), ['Holes 5 to 8 have no score for Ben. Without them Ben gets no place in stroke play.'], 'up to four: one group');
});

// ── Trip totals (H1, H3, H4) ─────────────────────────────────
t('trip total: level in points, holes or skins share the place, and the numbers are short', () => {
  const day = (k, rows, more = {}) => ({ round_number: k, done: true, rankBy: 'skins', teams: Object.entries(rows).map(([id, [v, holes]]) => ({ id, team_name: id, holes_completed: holes, main_points: v, sf_points: v, mp_points: v, to_par: v, net_to_par: v })), ...more });
  const two = [day(1, { Ann: [1, 9], Ben: [1, 8] }), day(2, { Ann: [1, 9], Ben: [1, 9] })];
  for (const by of ['skins', 'nassau', 'stableford', 'match_play']) assert.deepEqual(combineRounds(two, by).map((r) => [r.team_name, r.position]), [['Ann', 1], ['Ben', 1]], by);
  const nines = combineRounds([day(1, { Ann: [6.33, 9] }), day(2, { Ann: [6.33, 9] }), day(3, { Ann: [7.33, 9] })], 'nine_points');
  assert.equal(String(nines[0].total), '19.99');
});
t('trip total in strokes: a day with a hole missing is a day without a place', () => {
  const day = (k, rows, missing = {}, done = true) => ({ round_number: k, done, missing, rankBy: 'gross', teams: Object.entries(rows).map(([id, [v, holes]]) => ({ id, team_name: id, holes_completed: holes, to_par: v })) });
  const d = [day(1, { Ann: [2, 18], Ben: [2, 18] }), day(2, { Ann: [2, 18], Ben: [1, 9] }, { Ben: [10, 11] })];
  assert.deepEqual(combineDays(d, 'gross').rows.map((r) => [r.team_name, r.position, r.total]), [['Ann', 1, 4], ['Ben', null, 3]]);
  const level = [day(1, { Ann: [2, 9], Ben: [2, 9] }), day(2, { Ann: [2, 6], Ben: [2, 7] })];
  for (const by of ['gross', 'net']) assert.deepEqual(combineRounds(level.map((x) => ({ ...x, teams: x.teams.map((r) => ({ ...r, net_to_par: r.to_par })) })), by).map((r) => r.position), [1, 1], `${by}: level is level, one more putt in the dark or not`);
  assert.deepEqual(combineRounds([level[0], { ...level[1], done: false }], 'gross').map((r) => [r.team_name, r.position]), [['Ben', 1], ['Ann', 2]], 'day 2 is still on: Ben is further');
  assert.deepEqual(combineRounds(level.map((x) => ({ ...x, teams: x.teams.map((r) => ({ ...r, jm_points: 5 })) })), 'jeff_martin').map((r) => r.position), [1, 2], 'the family\'s total as it was');
  d[1].done = false;
  assert.deepEqual(combineDays(d, 'gross').rows.map((r) => [r.team_name, r.position]), [['Ben', 1], ['Ann', 2]], 'still playing day 2');
});

// ── Words ────────────────────────────────────────────────────
t('after the last hole there is no next hole for the skins', () => {
  const ctx = (rows, holes = 9) => ({ bet_config: {}, event: { enabled_games: ['skins'], status: 'live', use_handicaps: 0, holes }, holes: PARS.slice(0, holes).map((par, i) => ({ hole_number: i + 1, par })), teams: Object.entries(rows).map(([id, s]) => ({ id, team_name: id, handicap_strokes: 0, scores: Object.fromEntries(s.map((v, i) => [i + 1, v])) })) });
  const at = (rows, more) => { const c = { ...ctx(rows), ...more }; const r = cardRound(c).results; return [skinsRiding(c, r), onCard.skinsLeft(c, r)]; };
  assert.deepEqual(at({ Ann: all(4, 9), Ben: all(4, 9) }), [null, 9]);
  assert.deepEqual(at({ Ann: all(4, 8), Ben: all(4, 8) }), [9, null]);
  assert.deepEqual(at({ Ann: all(4, 9), Ben: [...all(4, 8), 3] }), [null, null]);
  assert.deepEqual(at({ Ann: all(4, 9), Ben: all(4, 9), Cat: all(4, 8) })[1], null, 'Cat still has the last one to play');
  const last = (rows) => { const c = ctx(rows); return onCard.ridesOnLast(c, cardRound(c).results); };
  assert.deepEqual([last({ Ann: all(4, 7), Ben: all(4, 7) }), last({ Ann: all(4, 8), Ben: all(4, 8) }), last({ Ann: all(4, 9), Ben: all(4, 8) })], [false, true, true], 'they ride on hole 9, the last hole');
});
t('a Nassau between two says who is up', () => {
  const r = play(['nassau'], { Ann: less(PARS, 1, 2, 3, 10), Ben: less(PARS, 4, 12) }).results;
  assert.deepEqual(gameSections(r)[0].parts.map((p) => `${p.label}: ${p.rows.map((x) => `${x.team_name} ${x.text}`).join(', ')}`), ['Front 9: Ann 2 up, Ben 2 down', 'Back 9: Ann All square, Ben All square', 'Overall: Ann 2 up, Ben 2 down']);
  const three = play(['nassau'], { Ann: less(PARS, 1), Ben: PARS, Cat: PARS }, {}).results;
  assert.match(gameSections(three)[0].parts[2].rows[0].text, /holes won$/);
});

console.log(failed ? `\n${failed} of ${n} failed` : `\n${n} checks`);
process.exit(failed ? 1 : 0);
