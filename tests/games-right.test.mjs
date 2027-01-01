// FL-107 and FL-108: every golf game scored by its published rules, not by our
// own older numbers. Rules of Golf 3.2 (match play and handicap strokes), 21
// (Stableford, best ball), GolfNewsNet (Nassau presses, skins, Wolf) and Golf
// Compendium (Nines). Made-up players only.
// Run: node tests/games-right.test.mjs
import assert from 'node:assert/strict';
import { roundResults } from '../functions/_round_results.js';
import { defaultStrokeOrder, strokeSentence } from '../functions/_strokes.js';
import { pressesOn, pressProblem } from '../functions/_game_scoring.js';
import { cardRound, skinsRiding } from '../src/lib/cardRound.js';
import { moneyByGame } from '../functions/_settle.js';

let failed = 0; let n = 0;
const t = (name, fn) => { n += 1; try { fn(); console.log('PASS', name); } catch (e) { failed += 1; console.log('FAIL', name, '\n  ', e.message.split('\n').slice(0, 12).join('\n   ')); } };

const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];
const SI = [7, 3, 15, 1, 11, 5, 17, 9, 13, 8, 4, 16, 2, 12, 6, 18, 10, 14];
// cards: { Ann: [scores, null = blank] }, strokes: { Ben: 2 }
function play(games, cards, { strokes = {}, hcp = false, on, holes, status = 'live', presses = [], wolfPicks = [], groups = {}, starts = null, bet = {} } = {}) {
  const names = Object.keys(cards);
  const count = holes || (Math.max(...names.map((x) => cards[x].length)) <= 9 ? 9 : 18);
  const teams = names.map((x, i) => ({ id: x, team_name: x, handicap_strokes: strokes[x] || 0, play_group_id: groups[x] || null, starting_hole: starts?.[i] ?? null }));
  return roundResults({
    event: { holes: count, status, enabled_games_json: JSON.stringify(games), use_handicaps: (on ?? Object.keys(strokes).length > 0) ? 1 : 0, shotgun_start: starts ? 1 : 0, bet_config_json: JSON.stringify(bet) },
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
  assert.deepEqual(live.blanks, [{ hole_number: 5, team_id: 'Ben', team_name: 'Ben' }]);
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

console.log(failed ? `\n${failed} of ${n} failed` : `\n${n} checks`);
process.exit(failed ? 1 : 0);
