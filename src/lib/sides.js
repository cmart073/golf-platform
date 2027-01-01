// FAIR-79: the words and choices of "who plays with whom", the same on every
// page that starts or changes a round. Plain JS, tested in Node.
import { matchWords, pairings, samePairing, sideName } from '../../functions/_partners.js';

// Sides are for three or four single golfers, in match play or Nassau.
export const canHaveSides = (games, count) => (count === 3 || count === 4) && (games.includes('match_play') || games.includes('nassau')) && !games.includes('jeff_martin');

// "Mike & Dave v Tom & Joe"
export const sidesText = (sides) => sides.map(sideName).join(' v ');

// Every way to split these golfers: [{ key, label, sides }]. ids: what sides are
// made of (names, or team ids with their names in nameOf).
export function sideChoices(ids, nameOf = (x) => x) {
  return pairings(ids).map((sides) => ({ key: sides.map((s) => s.join(',')).join('|'), label: ids.length === 3 ? nameOf(sides[0][0]) : sidesText(sides.map((s) => s.map(nameOf))), sides }));
}

// The sides picked before, when exactly the same golfers are still in. Else null.
export function keepSides(sides, ids) {
  return sides && pairings(ids).find((p) => samePairing(p, sides)) ? sides : null;
}

// Sides were asked for and nobody said who plays with whom: [] until they pick,
// or a pairing with a name that changed. Nothing starts before they do.
export const mustPick = (sides, picked) => !!sides && !picked;
export const pickWords = (count) => (count === 3 ? 'Pick who plays alone' : 'Pick who plays together');

export const NAMES_CHANGED = 'The names changed, so pick who plays together again.';
export const STROKES_LINE = 'Type the strokes you agreed. We count the full difference from the lowest.';
export const ALONE_LINE = 'Two balls beat one most days. Agree strokes first.';
export const SKINS_LINE = 'Skins are each golfer for themselves, not for the side.';
export const NASSAU_LINE = 'A Nassau between sides comes with Foursome. Match play between sides is free.';

// What the one alone plays for: "Mike plays each of them for 5, so Mike can win
// or lose 10." '' for two against two, or with no value set. values: the tally's.
export function aloneWords(sides, values = {}, unit = '') {
  if (!sides || sides[0].length !== 1) return '';
  const name = sides[0][0];
  const say = (v) => (['$', '€', '£'].includes(unit) ? `${unit}${v}` : `${v}`);
  const line = (v, more) => `${name} plays each of them for ${say(v)}, so ${name} can win or lose ${say(Math.round(v * 200) / 100)}${more}.`;
  const match = Number(values.match_play), nassau = Number(values.nassau);
  return [match > 0 && line(match, nassau > 0 ? ' in the match' : ''), nassau > 0 && line(nassau, ' on each bet')].filter(Boolean).join(' ');
}

const firstOf = (list) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list[0]);

// What the card says about the match on the hole that is showing: one line for
// each bet that hole counts in, the main one first. [{ key, text }]
export function cardLines(partners, hole) {
  if (!partners) return [];
  const on = partners.matches.filter((m) => m.holes.includes(hole));
  const label = (m) => (m.press ? `Press from ${m.from_hole}` : m.label);
  const many = on.length > 1;
  return [...on].sort((a, b) => a.press - b.press || (b.key === 'overall') - (a.key === 'overall'))
    .map((m) => ({ key: m.key, text: [many && label(m), matchWords(m, partners.sides)].filter(Boolean).join(': '), none: !m.text })).filter((l) => !l.none).map(({ key, text }) => ({ key, text }));
}

// "The match is over, 6 and 5. The back nine and skins are still on, so keep
// scoring." '' while it's on, once the round is finished, or with nothing left.
const OTHER = { skins: 'skins', net_skins: 'net skins', nine_points: 'nine points', wolf: 'Wolf', bingo: 'Bingo Bango Bongo' };
export function overWords(partners, games, finished) {
  const main = partners?.matches.find((m) => m.key === 'match' || m.key === 'overall');
  if (!main?.over || finished || !main.decided.length) return '';
  const still = [...partners.matches.filter((m) => !m.over && m !== main).map((m) => (m.press ? `the press from ${m.from_hole}` : { front: 'the front nine', back: 'the back nine', overall: 'the Nassau' }[m.key])), ...Object.keys(OTHER).filter((g) => games.includes(g)).map((g) => OTHER[g])];
  if (!still.length) return '';
  const many = still.length > 1 || /s$/.test(still[0]);
  return `The match is over, ${main.text}. ${firstOf(still)[0].toUpperCase()}${firstOf(still).slice(1)} ${many ? 'are' : 'is'} still on, so keep scoring.`;
}

// Somebody went home or was taken off, and the partner plays on: "Dave has no
// score here. Tom plays alone, and Dave's points still count." For the hole that
// is showing, once two holes went by without a score from them. place: { hole:
// where it comes in the order they play }. scores: { id: { hole: n } }.
export function aloneNow(partners, hole, scores, place, finished) {
  if (!partners || finished) return [];
  const last = (id) => Math.max(-1, ...Object.entries(scores[id] || {}).filter(([, v]) => v != null).map(([h]) => place[h]));
  const gone = new Set(partners.gone.map((g) => g.id));
  const far = Math.max(-1, ...partners.sides.flatMap((s) => s.ids).map(last));
  return partners.sides.filter((s) => s.ids.length === 2).flatMap((s) => s.ids.map((id, i) => {
    const mate = s.ids[1 - i];
    const left = gone.has(id) || (last(id) >= 0 && far - last(id) >= 2);
    return left && !gone.has(mate) && place[hole] > last(id) && last(mate) > last(id) && scores[id]?.[hole] == null
      ? `${s.names[i]} has no score here. ${s.names[1 - i]} plays alone, and ${s.names[i]}\u2019s points still count.` : null;
  })).filter(Boolean);
}
