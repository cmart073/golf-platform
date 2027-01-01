// Partner matches: 2 v 2 and 1 v 2, best ball (FAIR-79). Every golfer keeps an
// entry and a card of their own, so saving, no signal, Undo and strokes are the
// same as in any round. Who plays with whom is two lists of team ids in
// events.bet_config_json:
//
//   partners: { sides: [[['a','b'], ['c','d']]],  one pairing, or three when the
//                                                 partners switch
//               out: { id: { name, strokes, scores: { hole: n }, presses: [[bet, hole]] } } }
//
// out: golfers the organizer took off after play began. The match keeps their
// strokes, the holes they played and what they pressed (R&A Rules, Appendix C).
//
// Pure: the phone and the server both load it. _sides.js reads and writes the
// database. roundResults()
// calls partnerResults() only for a round that has sides; a round without
// them never gets here.
//
// The rules (R&A 23 and 3.2): the better net ball of a side is its score on
// the hole. One partner without a score: the other's counts. Neither: the side
// loses the hole. Nobody at all: the hole counts for nobody. Strokes: the
// lowest of the golfers in the match gets none, the others the difference.
//
// Partners who switch (Sixes, Round Robin, Hollywood): three matches, each over
// a third of the round in the order they play it, so everybody plays with
// everybody. Six holes each, three on a nine hole round. Who wins most of the
// three matches wins the day, a halved one is half. Match play only.
import { giveStrokes, holeList } from './_strokes.js';

const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);

// bet_config_json's own text, or an object already read from it.
export function partnersConfig(event) {
  try { return obj(typeof event?.bet_config_json === 'string' ? JSON.parse(event.bet_config_json) : event?.bet_config_json)?.partners || null; } catch { return null; }
}

// One pairing as it came in: two lists, two against two or one against two,
// nobody twice. The side of one is first, so 1 v 2 reads that way everywhere.
export function cleanPairing(pair) {
  if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(Array.isArray)) return null;
  const ids = pair.flat();
  if (!ids.every((x) => typeof x === 'string' && x) || new Set(ids).size !== ids.length) return null;
  const sizes = pair.map((s) => s.length).sort().join();
  if (sizes !== '2,2' && sizes !== '1,2') return null;
  return pair[0].length > pair[1].length ? [[...pair[1]], [...pair[0]]] : pair.map((s) => [...s]);
}

// The only three ways to split four golfers, and the three for one against two.
export function pairings(ids) {
  if (ids.length === 4) { const [a, b, c, d] = ids; return [[[a, b], [c, d]], [[a, c], [b, d]], [[a, d], [b, c]]]; }
  if (ids.length === 3) return ids.map((x) => [[x], ids.filter((y) => y !== x)]);
  return [];
}

// Partners who switch: the three matches, from the pair that starts together.
export const turnsOf = (pair) => pairings(pair.flat());

// ── Writing it ────────────────────────────────────────────────
const parsed = (text) => { try { return obj(JSON.parse(text || '{}')) || {}; } catch { return {}; } };

// bet_config_json with these sides, or with none (null). Everything else in it stays.
// switching: two against two, and the partners switch.
export function setSides(text, pairing, switching = false) {
  const cfg = parsed(text);
  delete cfg.partners;
  if (pairing) cfg.partners = { sides: switching && pairing.flat().length === 4 ? turnsOf(pairing) : [pairing] };
  return JSON.stringify(cfg);
}

// Taken off the round: the match keeps the golfer's card. team: { id,
// team_name, handicap_strokes }. scores and presses: that golfer's own rows.
export function keepGolfer(text, team, scores, presses) {
  const cfg = parsed(text);
  cfg.partners = { ...cfg.partners, out: { ...obj(cfg.partners?.out), [team.id]: {
    name: team.team_name, strokes: Number(team.handicap_strokes) || 0,
    scores: Object.fromEntries(scores.map((s) => [s.hole_number, s.strokes])),
    presses: presses.map((p) => [p.game_type, p.hole_number]),
  } } };
  return JSON.stringify(cfg);
}

// The same sides for a new round made from this one. ids: { old: new }. Without
// everybody there the new round has none.
export function copySides(text, ids) {
  const cfg = parsed(text), all = cleanSides(cfg.partners?.sides), pair = all?.[0];
  const next = pair?.flat().every((id) => ids[id]) ? pair.map((s) => s.map((id) => ids[id])) : null;
  return setSides(text, next, all?.length === 3);
}

// The sides a start form sends, two lists of names, as places in the list of
// players: [[0, 1], [2, 3]]. same(a, b): is it the same name?
// { sides: null } when everyone plays for themselves, or { error }.
// switching: the partners switch, and these are the ones who start together.
export function sidesFromNames(input, names, games, { same = (a, b) => a === b, sizes = [], switching = false } = {}) {
  if (input == null || input === '') return { sides: null };
  if (games.includes('jeff_martin') || !(games.includes('match_play') || games.includes('nassau'))) return { error: 'Sides are for match play and Nassau. Pick one of them, or everyone for themselves.' };
  if (names.length !== 3 && names.length !== 4) return { error: 'Sides are for three or four golfers.' };
  if (switching && names.length !== 4) return { error: 'Switching partners takes four golfers.' };
  if (switching && (games.includes('nassau') || !games.includes('match_play'))) return { error: SWITCH_LINE };
  if (sizes.some((n) => n > 1)) return { error: 'Sides are made of single golfers, not teams.' };
  const again = { error: 'Pick who plays together again. The names changed.' };
  if (!Array.isArray(input) || !input.every((s) => Array.isArray(s) && s.length <= 2 && s.every((x) => typeof x === 'string'))) return again;
  const at = input.map((s) => s.map((n) => names.findIndex((x) => same(x, n))));
  const pair = at.flat().includes(-1) ? null : cleanPairing(at.map((s) => s.map(String)));
  return pair && pair.flat().length === names.length ? { sides: pair.map((s) => s.map(Number)) } : again;
}

export const SWITCH_LINE = 'Switching partners is for match play. Take the Nassau off, or keep the same partners.';

// Do the partners switch in this round?
export const isSwitching = (event) => cleanSides(partnersConfig(event)?.sides)?.length === 3;

// This round's sides as names, for the next round's start form. When partners
// switch: the ones who start together. null without
// sides, or when somebody in them was taken off.
export function sidesAsNames(event, teams) {
  const p = readPartners(event, teams);
  if (!p || p.golfers.some((g) => g.gone)) return null;
  const name = Object.fromEntries(p.golfers.map((g) => [g.id, g.team_name]));
  return p.sides.map((s) => s.map((id) => name[id]));
}

// Why the sides can't change now, in plain words, or null when they can.
// presses: the round's presses. past: somebody has a score past the first match,
// or that match is done (partners who switch).
export function sidesStay(event, teams, presses, past = false) {
  if (event.locked_at || event.status === 'completed') return 'The round is finished, so the sides stay as they are.';
  if (presses.some((p) => p.game_type === 'match_play' || p.game_type?.startsWith('nassau_'))) return 'There\u2019s a press on, so the sides stay as they are.';
  if (readPartners(event, teams)?.golfers.some((g) => g.gone)) return 'Somebody was taken off this round, so the sides stay as they are.';
  if (past && isSwitching(event)) return FIRST_DONE(Number(event.holes) || 18);
  return null;
}
const FIRST_DONE = (holes) => `The first ${holes === 9 ? 'three holes are' : 'six holes are'} done, so the partners stay as they are.`;

// The holes of the first match when partners switch, in the order they play.
// scores: [{ team_id, hole_number }]. True once one of them has a score past it,
// or everybody has one on all of it.
export function firstDone(ids, scores, holeCount, order = null) {
  const play = order || Array.from({ length: holeCount }, (_, i) => i + 1), first = new Set(play.slice(0, holeCount / 3));
  const mine = scores.filter((s) => ids.includes(s.team_id));
  return mine.some((s) => !first.has(Number(s.hole_number))) || (ids.length > 0 && mine.length >= ids.length * first.size);
}

// What is written, checked: one pairing, or the three of partners who switch.
function cleanSides(sides) {
  if (!Array.isArray(sides) || (sides.length !== 1 && sides.length !== 3)) return null;
  const pair = cleanPairing(sides[0]);
  if (!pair) return null;
  if (sides.length === 1) return [pair];
  const all = pair.flat().length === 4 ? turnsOf(pair) : null;
  return all && JSON.stringify(all) === JSON.stringify(sides) ? all : null;
}

// ── Reading it ────────────────────────────────────────────────
// Who plays with whom in this round, or null: everyone for themselves. Every
// golfer in it has to be on the round or taken off it with their card kept.
export function readPartners(event, teams, nameOf = (x) => x) {
  const p = partnersConfig(event);
  if (!p) return null;
  const all = cleanSides(p.sides);
  if (!all) return null;
  const [pairing] = all;
  const here = new Map(teams.map((t) => [t.id, t]));
  const kept = obj(p.out) || {};
  const golfer = (id) => {
    const t = here.get(id);
    if (t) return { id, team_name: t.team_name, handicap_strokes: t.handicap_strokes || 0, gone: false };
    const o = Object.hasOwn(kept, id) ? obj(kept[id]) : null;
    return o ? { id, team_name: nameOf(String(o.name || '?')), handicap_strokes: Number(o.strokes) || 0, scores: obj(o.scores) || {}, presses: Array.isArray(o.presses) ? o.presses : [], gone: true } : null;
  };
  const golfers = pairing.flat().map(golfer);
  return golfers.every(Boolean) ? { sides: pairing, golfers, ...(all.length === 3 ? { turns: all } : {}) } : null;
}

// Same pairing, whatever order it was written in.
export const samePairing = (a, b) => {
  const key = (p) => (p ? p.map((s) => [...s].sort().join()).sort().join(' v ') : '');
  return key(a) === key(b);
};
// The same for what a page is about to send: who switches plays the same three
// matches in the same order.
export const sameSides = (a, aSwitch, b, bSwitch) => !!(a && aSwitch) === !!(b && bSwitch)
  && (a && b && aSwitch && a.flat().length === 4 && b.flat().length === 4 ? turnsOf(a).every((p, i) => samePairing(p, turnsOf(b)[i])) : samePairing(a, b));

// "Mike & Dave"
export const sideName = (names) => names.join(' & ');
const holesWord = (n) => `${n} hole${n === 1 ? '' : 's'}`;

// One match between two sides.
//   holes     the holes it is played over, in the order they play them
//   sides     [[id...], [id...]]
//   net(id,h) that golfer's net score, null when there is none
//   began     [bool, bool]: has anybody on that side a score in this round? A
//             side without one isn't in the match.
//   after(h)  has anybody in the match a score on a hole they play later?
//   gone      golfers taken off the round: nobody waits for their score
//
// A hole is settled when everybody has a score on it, or both sides have a ball
// and somebody played on (a blank is a ball picked up then). Every other hole is
// open. While the round is on a match is over only when the lead on settled
// holes is bigger than the number of open ones, so "won 3 and 2" never turns.
// Once the round is finished nothing is open: who is up on the holes played has
// won, also when rain stopped it, and level is halved.
//
// Returns { up, points, winner, over, text, open, played, decided }
//   up       holes the first side is ahead by, minus = behind
//   points   [holes won, holes won], a halved hole is half to each
//   winner   0, 1 or null (halved, or not over yet)
//   text     for the side that is up: "3 and 2", "1 up", "2 up after 13 holes",
//            "2 up, 5 to play"
//   decided  the holes after the one that decided it: they change nothing
export function sideMatch({ holes, sides, net, began = [true, true], after, gone = new Set(), finished = false }) {
  const ball = (side, h) => { const all = side.map((id) => net(id, h)).filter((v) => v != null); return all.length ? Math.min(...all) : null; };
  const waits = sides.flat().filter((id) => !gone.has(id));
  const line = holes.map((h) => {
    const [a, b] = sides.map((s) => ball(s, h));
    const both = a != null && b != null;
    const won = both ? Math.sign(b - a) : (a == null && b == null) || !finished ? null : a == null ? -1 : 1;
    return { h, won, both, any: a != null || b != null, settled: finished || (both && (waits.every((id) => net(id, h) != null) || after(h))) };
  });
  const none = { up: 0, points: [0, 0], winner: null, over: false, text: '', open: [], played: 0, decided: [] };
  const played = line.reduce((n, x, i) => (x.any ? i + 1 : n), 0);
  if (!played || !began.every(Boolean)) return { ...none, open: finished ? [] : [...holes], text: finished ? 'not played' : '' };

  const up = line.reduce((n, x) => n + (x.won || 0), 0);
  const halves = line.filter((x) => x.won === 0).length / 2;
  const points = [line.filter((x) => x.won === 1).length + halves, line.filter((x) => x.won === -1).length + halves];
  const open = line.filter((x) => !x.settled).map((x) => x.h);

  // Over before the last hole: on the first hole that puts a side further
  // ahead than what is left, holes still open behind it counted too.
  let run = 0;
  for (let i = 0; i < line.length; i++) {
    const x = line[i];
    if (!x.settled) continue;
    run += x.won || 0;
    const behind = line.slice(0, i).filter((y) => !y.settled).length;
    const left = line.length - i - 1;
    if (!x.any || Math.abs(run) <= left + behind || !(left + behind)) continue;
    return { up, points, winner: run > 0 ? 0 : 1, over: true, open, played, decided: behind ? [] : line.slice(i + 1).map((y) => y.h),
      text: behind ? `${Math.abs(run)} up` : `${Math.abs(run)} and ${left}` };
  }
  const lead = Math.abs(up);
  const winner = up > 0 ? 0 : up < 0 ? 1 : null;
  if (!open.length) {
    const short = played < line.length ? ` after ${holesWord(played)}` : '';
    return { up, points, winner, over: true, open, played, decided: [], text: (lead ? `${lead} up` : 'halved') + short };
  }
  // A hole both sides have a ball on counts in the lead at once. Say which
  // holes are open when one was passed without a score, or when the lead only
  // looks big enough because of a hole that isn't settled. With a ball of each
  // side on the last hole and a score still missing there, that hole is open.
  const toPlay = line.filter((x) => !x.both);
  const gap = line.some((x, i) => !x.both && i < played - 1 && line.slice(i + 1).some((y) => y.both));
  const rest = gap || lead > toPlay.length || !toPlay.length ? `${open.length === 1 ? 'hole' : 'holes'} ${runs(open)} open` : `${toPlay.length} to play`;
  return { up, points, winner: null, over: false, open, played, decided: [], text: `${lead ? `${lead} up` : 'All square'}, ${rest}` };
}

// "7 and 14 to 18", in the order given.
function runs(list) {
  const out = [];
  for (const h of list) { const r = out[out.length - 1]; if (r && r[1] === h - 1) r[1] = h; else out.push([h, h]); }
  return holeList(out.flatMap(([a, b]) => (a === b ? [a] : b === a + 1 ? [a, b] : [`${a} to ${b}`])));
}

// Everything a round with sides comes to, or null when it has none.
//   order: the holes as they play them, null = 1, 2, 3. rank: the order strokes
//   fall in, null with handicaps off. pressRange: from _game_scoring.js.
//
// { kind: '2v2' | '1v2', sides: [{ ids, names, name }], gone: [{ id, team_name }],
//   matches: [{ key, game, label, press, holes, from_hole, to_hole, pressed_by,
//               ...sideMatch() }],
//   When partners switch kind is 'switch', every match has its own sides, and:
//   turns:   [{ sides, holes, strokes: { id: n } }], sides above is the first one
//   day:     [{ team_id, team_name, won, lost, halved, points }], most first
//   counted: how many of the three matches are over and were played
//   strokes: { id: { hole: n } },  what each golfer gets in the match
//   blanks:  holes one side has no score on, as roundResults().blanks }
export function partnerResults({ event, teams, scores, presses = [], rank = null, holeCount, order = null, games, finished, pressRange, nameOf }) {
  const p = readPartners(event, teams, nameOf);
  if (!p || games.includes('jeff_martin') || (!games.includes('match_play') && !games.includes('nassau'))) return null;
  const { golfers } = p;
  const switching = !!p.turns;
  if (switching && (!games.includes('match_play') || holeCount % 3)) return null;
  const by = Object.fromEntries(golfers.map((g) => [g.id, g.gone ? { ...g.scores } : {}]));
  for (const s of scores) if (by[s.team_id]) by[s.team_id][s.hole_number] = s.strokes;
  const strokes = rank ? giveStrokes(golfers, rank, holeCount, { offLowest: true }) : Object.fromEntries(golfers.map((g) => [g.id, {}]));
  const gone = new Set(golfers.filter((g) => g.gone).map((g) => g.id));
  const play = order || Array.from({ length: holeCount }, (_, i) => i + 1);
  const place = Object.fromEntries(play.map((h, i) => [h, i]));
  const last = Math.max(-1, ...golfers.flatMap((g) => Object.keys(by[g.id]).filter((h) => by[g.id][h] != null).map((h) => place[h] ?? -1)));
  const net = (id, h) => (by[id][h] == null ? null : by[id][h] - (strokes[id]?.[h] || 0));
  const after = (h) => last > place[h];
  const called = Object.fromEntries(golfers.map((g) => [g.id, g.team_name]));

  const named = (pair) => pair.map((ids) => ({ ids, names: ids.map((id) => called[id]), name: sideName(ids.map((id) => called[id])) }));
  const beganOf = (pair) => pair.map((s) => s.some((id) => Object.values(by[id]).some((v) => v != null)));

  // The parts of the round with their own sides: one, or three when they switch.
  const turns = (p.turns || [p.sides]).map((sides, i, all) => ({ sides, began: beganOf(sides), holes: play.slice((i * holeCount) / all.length, ((i + 1) * holeCount) / all.length) }));
  const match = (turn, key, game, label, holes, more = {}) => ({
    key, game, label, press: false, holes, from_hole: holes[0], to_hole: holes[holes.length - 1], ...(switching ? { sides: named(turn.sides) } : {}), ...more,
    ...sideMatch({ holes, sides: turn.sides, net, began: turn.began, after, gone, finished }),
  });
  const matches = [];
  if (switching) turns.forEach((t, i) => matches.push(match(t, `turn-${i + 1}`, 'match_play', '', t.holes)));
  else if (games.includes('match_play')) matches.push(match(turns[0], 'match', 'match_play', '', play));
  if (games.includes('nassau') && !switching) {
    if (holeCount > 9) matches.push(match(turns[0], 'front', 'nassau', 'Front 9', play.filter((h) => h < 10)), match(turns[0], 'back', 'nassau', 'Back 9', play.filter((h) => h > 9)));
    matches.push(match(turns[0], 'overall', 'nassau', holeCount > 9 ? 'Overall' : '', play));
  }
  // A press belongs to the side: both partners calling the same one on the same
  // hole is one press, also from two phones.
  const seen = new Set();
  const all = [...presses, ...golfers.flatMap((g) => (g.presses || []).map(([game_type, hole_number]) => ({ team_id: g.id, game_type, hole_number })))];
  for (const b of all) {
    const game = b.game_type === 'match_play' ? 'match_play' : b.game_type?.startsWith('nassau_') ? 'nassau' : null;
    const turn = turns.find((t) => t.holes.includes(Number(b.hole_number)));
    const side = turn ? turn.sides.findIndex((s) => s.includes(b.team_id)) : -1;
    const key = pressKey(b.game_type, b.hole_number, side);
    if (!game || !games.includes(game) || (switching && game === 'nassau') || side < 0 || seen.has(key)) continue;
    const range = pressRange(b.game_type, b.hole_number, holeCount, play);
    if (!range) continue;
    seen.add(key);
    // It ends with the match it was called in.
    matches.push(match(turn, `press-${key}`, game, '', range.holes.filter((h) => turn.holes.includes(h)), { press: true, game_type: b.game_type, pressed_by: side }));
  }

  // A hole one side has no ball on, unless every match over it is decided.
  const blanks = [];
  for (const h of play) {
    const { sides, began } = turns.find((t) => t.holes.includes(h));
    const ball = sides.map((s) => s.some((id) => by[id][h] != null));
    if (ball[0] === ball[1] || !began.every(Boolean) || !matches.some((m) => m.holes.includes(h) && !m.decided.includes(h))) continue;
    const side = sides[ball[0] ? 1 : 0];
    const past = side.some((id) => Object.keys(by[id]).some((x) => by[id][x] != null && place[x] > place[h]));
    side.forEach((id) => blanks.push({ hole_number: h, team_id: id, team_name: called[id], past }));
  }
  return {
    kind: switching ? 'switch' : p.sides[0].length === 1 ? '1v2' : '2v2',
    sides: named(p.sides),
    ...(switching ? {
      turns: turns.map((t) => ({ sides: named(t.sides), holes: t.holes, strokes: Object.fromEntries(golfers.map((g) => [g.id, t.holes.reduce((n, h) => n + (strokes[g.id]?.[h] || 0), 0)])) })),
      ...dayOf(golfers, matches.filter((m) => !m.press)),
    } : {}),
    gone: golfers.filter((g) => g.gone).map((g) => ({ id: g.id, team_name: g.team_name })),
    matches, strokes, blanks,
  };
}

// Who won most of the three matches: a halved one is half, one nobody played or
// that is still on counts for nobody yet.
function dayOf(golfers, matches) {
  const over = matches.filter((m) => m.over && m.played);
  const day = golfers.map((g) => {
    const how = over.map((m) => (m.winner == null ? 'halved' : m.sides[m.winner].ids.includes(g.id) ? 'won' : 'lost'));
    const n = (w) => how.filter((x) => x === w).length;
    return { team_id: g.id, team_name: g.team_name, won: n('won'), lost: n('lost'), halved: n('halved'), points: n('won') + n('halved') / 2 };
  }).sort((a, b) => b.points - a.points);
  return { day, counted: over.length };
}

export const pressKey = (game, hole, side) => `${game}-${Number(hole)}-${side}`;

// The rows each golfer gets in the game's own list: their side's holes won.
// Every screen, the season and the trip total read these.
// When partners switch: matches won.
export function partnerRows(partners, teams, key) {
  if (partners.day) return teams.map((t) => ({ team_id: t.id, team_name: t.team_name, points: partners.day.find((d) => d.team_id === t.id)?.points ?? 0 })).sort((a, b) => b.points - a.points);
  const m = partners.matches.find((x) => x.key === key);
  if (!m) return null;
  return teams.map((t) => {
    const side = partners.sides.findIndex((s) => s.ids.includes(t.id));
    return { team_id: t.id, team_name: t.team_name, points: side < 0 ? 0 : m.points[side], ...(side < 0 ? {} : { side }) };
  }).sort((a, b) => b.points - a.points);
}

// Who is ahead and by how much, in one line: "Mike & Dave won 2 and 1", "Mike &
// Dave 2 up, 5 to play", "All square, 5 to play", "Halved". '' before anybody
// has a score.
// A match has its own sides when partners switch.
export function matchWords(m, sides) {
  sides = m.sides || sides;
  if (!m.text) return '';
  const cap = (s) => s[0].toUpperCase() + s.slice(1);
  if (m.over) return m.winner == null ? cap(m.text) : `${sides[m.winner].name} won ${m.text}`;
  return m.up ? `${sides[m.up > 0 ? 0 : 1].name} ${m.text}` : cap(m.text);
}

// The same for one side: "Won 2 and 1", "Lost 2 and 1", "2 up", "2 down".
export function sideWords(m, side) {
  if (!m.text) return 'No scores yet';
  if (m.over) return m.winner == null ? m.text[0].toUpperCase() + m.text.slice(1) : m.winner === side ? `Won ${m.text}` : `Lost ${m.text.replace(' up', ' down')}`;
  if (!m.up) return 'All square';
  return `${Math.abs(m.up)} ${(m.up > 0) === (side === 0) ? 'up' : 'down'}`;
}

// ── Partners who switch ───────────────────────────────────────
const andList = (list) => (list.length < 2 ? String(list[0] ?? '') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`);
const half = (n) => `${n % 1 ? n : Math.trunc(n)}`;

// One golfer's day: "2 won, 1 lost", "1 won, 1 halved".
export function dayText(d) {
  return ['won', 'halved', 'lost'].filter((k) => d?.[k]).map((k) => `${d[k]} ${k}`).join(', ') || '0 won';
}

// Who won the day, every name when it's shared: "Mike won 3 of 3 matches",
// "Mike, Dave and Tom won 2 of 3 matches". '' before a match is over.
export function dayWords(partners, short = (x) => x) {
  const { day = [], counted } = partners || {};
  if (!counted) return '';
  const top = day.filter((d) => d.points === day[0].points), of = `${counted} ${counted === 1 ? 'match' : 'matches'}`;
  if (top.length === day.length) return `All level, ${half(day[0].points)} of ${of} each`;
  const names = andList(top.map((d) => short(d.team_name)));
  return top.some((d) => d.halved) ? `${names} came first with ${half(top[0].points)} of ${of}` : `${names} won ${half(top[0].points)} of ${of}`;
}
