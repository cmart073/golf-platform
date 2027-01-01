// Partner matches: 2 v 2 and 1 v 2, best ball (FAIR-79). Every golfer keeps an
// entry and a card of their own, so saving, no signal, Undo and strokes are the
// same as in any round. Who plays with whom is two lists of team ids in
// events.bet_config_json:
//
//   partners: { sides: [[['a','b'], ['c','d']]],  one pairing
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

// ── Writing it ────────────────────────────────────────────────
const parsed = (text) => { try { return obj(JSON.parse(text || '{}')) || {}; } catch { return {}; } };

// bet_config_json with these sides, or with none (null). Everything else in it stays.
export function setSides(text, pairing) {
  const cfg = parsed(text);
  delete cfg.partners;
  if (pairing) cfg.partners = { sides: [pairing] };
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
  const cfg = parsed(text), pair = cfg.partners?.sides?.length === 1 ? cleanPairing(cfg.partners.sides[0]) : null;
  const next = pair?.flat().every((id) => ids[id]) ? pair.map((s) => s.map((id) => ids[id])) : null;
  return setSides(text, next);
}

// The sides a start form sends, two lists of names, as places in the list of
// players: [[0, 1], [2, 3]]. same(a, b): is it the same name?
// { sides: null } when everyone plays for themselves, or { error }.
export function sidesFromNames(input, names, games, { same = (a, b) => a === b, sizes = [] } = {}) {
  if (input == null || input === '') return { sides: null };
  if (games.includes('jeff_martin') || !(games.includes('match_play') || games.includes('nassau'))) return { error: 'Sides are for match play and Nassau. Pick one of them, or everyone for themselves.' };
  if (names.length !== 3 && names.length !== 4) return { error: 'Sides are for three or four golfers.' };
  if (sizes.some((n) => n > 1)) return { error: 'Sides are made of single golfers, not teams.' };
  const again = { error: 'Pick who plays together again. The names changed.' };
  if (!Array.isArray(input) || !input.every((s) => Array.isArray(s) && s.length <= 2 && s.every((x) => typeof x === 'string'))) return again;
  const at = input.map((s) => s.map((n) => names.findIndex((x) => same(x, n))));
  const pair = at.flat().includes(-1) ? null : cleanPairing(at.map((s) => s.map(String)));
  return pair && pair.flat().length === names.length ? { sides: pair.map((s) => s.map(Number)) } : again;
}

// This round's sides as names, for the next round's start form. null without
// sides, or when somebody in them was taken off.
export function sidesAsNames(event, teams) {
  const p = readPartners(event, teams);
  if (!p || p.golfers.some((g) => g.gone)) return null;
  const name = Object.fromEntries(p.golfers.map((g) => [g.id, g.team_name]));
  return p.sides.map((s) => s.map((id) => name[id]));
}

// Why the sides can't change now, in plain words, or null when they can.
// presses: the round's presses.
export function sidesStay(event, teams, presses) {
  if (event.locked_at || event.status === 'completed') return 'The round is finished, so the sides stay as they are.';
  if (presses.some((p) => p.game_type === 'match_play' || p.game_type?.startsWith('nassau_'))) return 'There\u2019s a press on, so the sides stay as they are.';
  if (readPartners(event, teams)?.golfers.some((g) => g.gone)) return 'Somebody was taken off this round, so the sides stay as they are.';
  return null;
}

// ── Reading it ────────────────────────────────────────────────
// Who plays with whom in this round, or null: everyone for themselves. Every
// golfer in it has to be on the round or taken off it with their card kept.
export function readPartners(event, teams, nameOf = (x) => x) {
  const p = partnersConfig(event);
  if (!p) return null;
  const pairing = Array.isArray(p.sides) && p.sides.length === 1 ? cleanPairing(p.sides[0]) : null;
  if (!pairing) return null;
  const here = new Map(teams.map((t) => [t.id, t]));
  const kept = obj(p.out) || {};
  const golfer = (id) => {
    const t = here.get(id);
    if (t) return { id, team_name: t.team_name, handicap_strokes: t.handicap_strokes || 0, gone: false };
    const o = Object.hasOwn(kept, id) ? obj(kept[id]) : null;
    return o ? { id, team_name: nameOf(String(o.name || '?')), handicap_strokes: Number(o.strokes) || 0, scores: obj(o.scores) || {}, presses: Array.isArray(o.presses) ? o.presses : [], gone: true } : null;
  };
  const golfers = pairing.flat().map(golfer);
  return golfers.every(Boolean) ? { sides: pairing, golfers } : null;
}

// Same pairing, whatever order it was written in.
export const samePairing = (a, b) => {
  const key = (p) => (p ? p.map((s) => [...s].sort().join()).sort().join(' v ') : '');
  return key(a) === key(b);
};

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
//   strokes: { id: { hole: n } },  what each golfer gets in the match
//   blanks:  holes one side has no score on, as roundResults().blanks }
export function partnerResults({ event, teams, scores, presses = [], rank = null, holeCount, order = null, games, finished, pressRange, nameOf }) {
  const p = readPartners(event, teams, nameOf);
  if (!p || games.includes('jeff_martin') || (!games.includes('match_play') && !games.includes('nassau'))) return null;
  const { sides, golfers } = p;
  const by = Object.fromEntries(golfers.map((g) => [g.id, g.gone ? { ...g.scores } : {}]));
  for (const s of scores) if (by[s.team_id]) by[s.team_id][s.hole_number] = s.strokes;
  const strokes = rank ? giveStrokes(golfers, rank, holeCount, { offLowest: true }) : Object.fromEntries(golfers.map((g) => [g.id, {}]));
  const gone = new Set(golfers.filter((g) => g.gone).map((g) => g.id));
  const play = order || Array.from({ length: holeCount }, (_, i) => i + 1);
  const place = Object.fromEntries(play.map((h, i) => [h, i]));
  const last = Math.max(-1, ...golfers.flatMap((g) => Object.keys(by[g.id]).filter((h) => by[g.id][h] != null).map((h) => place[h] ?? -1)));
  const began = sides.map((s) => s.some((id) => Object.values(by[id]).some((v) => v != null)));
  const net = (id, h) => (by[id][h] == null ? null : by[id][h] - (strokes[id]?.[h] || 0));
  const after = (h) => last > place[h];
  const called = Object.fromEntries(golfers.map((g) => [g.id, g.team_name]));

  const match = (key, game, label, holes, more = {}) => ({
    key, game, label, press: false, holes, from_hole: holes[0], to_hole: holes[holes.length - 1], ...more,
    ...sideMatch({ holes, sides, net, began, after, gone, finished }),
  });
  const matches = [];
  if (games.includes('match_play')) matches.push(match('match', 'match_play', '', play));
  if (games.includes('nassau')) {
    if (holeCount > 9) matches.push(match('front', 'nassau', 'Front 9', play.filter((h) => h < 10)), match('back', 'nassau', 'Back 9', play.filter((h) => h > 9)));
    matches.push(match('overall', 'nassau', holeCount > 9 ? 'Overall' : '', play));
  }
  // A press belongs to the side: both partners calling the same one on the same
  // hole is one press, also from two phones.
  const seen = new Set();
  const all = [...presses, ...golfers.flatMap((g) => (g.presses || []).map(([game_type, hole_number]) => ({ team_id: g.id, game_type, hole_number })))];
  for (const b of all) {
    const game = b.game_type === 'match_play' ? 'match_play' : b.game_type?.startsWith('nassau_') ? 'nassau' : null;
    const side = sides.findIndex((s) => s.includes(b.team_id));
    const key = pressKey(b.game_type, b.hole_number, side);
    if (!game || !games.includes(game) || side < 0 || seen.has(key)) continue;
    const range = pressRange(b.game_type, b.hole_number, holeCount, play);
    if (!range) continue;
    seen.add(key);
    matches.push(match(`press-${key}`, game, '', range.holes, { press: true, game_type: b.game_type, pressed_by: side }));
  }

  // A hole one side has no ball on, unless every match over it is decided.
  const blanks = [];
  for (const h of play) {
    const ball = sides.map((s) => s.some((id) => by[id][h] != null));
    if (ball[0] === ball[1] || !began.every(Boolean) || !matches.some((m) => m.holes.includes(h) && !m.decided.includes(h))) continue;
    const side = sides[ball[0] ? 1 : 0];
    const past = side.some((id) => Object.keys(by[id]).some((x) => by[id][x] != null && place[x] > place[h]));
    side.forEach((id) => blanks.push({ hole_number: h, team_id: id, team_name: called[id], past }));
  }
  return {
    kind: sides[0].length === 1 ? '1v2' : '2v2',
    sides: sides.map((ids) => ({ ids, names: ids.map((id) => called[id]), name: sideName(ids.map((id) => called[id])) })),
    gone: golfers.filter((g) => g.gone).map((g) => ({ id: g.id, team_name: g.team_name })),
    matches, strokes, blanks,
  };
}

export const pressKey = (game, hole, side) => `${game}-${Number(hole)}-${side}`;

// The rows each golfer gets in the game's own list: their side's holes won.
// Every screen, the season and the trip total read these.
export function partnerRows(partners, teams, key) {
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
export function matchWords(m, sides) {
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
