// FL-101: what the group's page says about its rounds. Pure, so tests can load it.
import { parText, listNames } from '../eventpage/helpers.js';

export const MAINS = ['stroke_play', 'match_play', 'stableford'];
const MAIN_FIELD = ['stroke_play', 'stableford', 'skins', 'net_skins', 'nine_points']; // functions/_play_groups.js FIELD_GAMES
export const GAMES = [
  ['stroke_play', 'Stroke play'], ['match_play', 'Match play'], ['skins', 'Skins'], ['nassau', 'Nassau'], ['wolf', 'Wolf'],
  ['stableford', 'Stableford'], ['net_skins', 'Net skins'], ['nine_points', 'Nine points'], ['bingo', 'Bingo Bango Bongo'],
];
export const gameNames = (list) => GAMES.filter(([id]) => list.includes(id)).map(([, name]) => name).join(', ');
// A main game and side games together: the main one says who won the round, and
// most don't notice it is still picked after tapping Nassau (FL-108).
export function sideNote(list) {
  const main = GAMES.find(([id]) => MAINS.includes(id) && list.includes(id));
  const sides = GAMES.filter(([id]) => !MAINS.includes(id) && list.includes(id)).map(([, name]) => name);
  if (!main || !sides.length) return '';
  const many = sides.length > 1 || /s$/.test(sides[0]);
  return `${main[1]} decides who won. ${listNames(sides, 9)} ${many ? 'are' : 'is'} on the side.`;
}
export const FEW = 5; // shown before "More games"

// Tapping a game: one main game at a time, side games on top.
export function toggleGame(list, id) {
  const bbb = ['bingo', 'bango', 'bongo'];
  const has = list.includes(id);
  const rest = list.filter((g) => (id === 'bingo' ? !bbb.includes(g) : g !== id));
  if (has) return rest;
  return [...(MAINS.includes(id) ? rest.filter((g) => !MAINS.includes(g)) : rest), ...(id === 'bingo' ? bbb : [id])];
}

// Holes everyone has a score on, as the card itself counts them.
export const holesIn = (now) => Array.from({ length: now.holes }, (_, i) => i + 1).filter((h) => now.teams.length > 0 && now.teams.every((t) => t.scores[h] != null)).length;

// scored: the server's word. It also counts one player's score in best ball.
export const isEmpty = (r) => r.status === 'live' && !r.scored && r.teams.every((t) => !Object.keys(t.scores).length);
// On, but its day has passed: last week's, never finished. today: the server's.
export const isLate = (r, today) => r.status === 'live' && !!r.date && !!today && String(r.date).slice(0, 10) < today;

// "Mike leads at +2". Only when total strokes decide it and nobody gets
// strokes: anything else is worked out on the card, not guessed here.
export function leaderLine(now) {
  if (!now.games.includes('stroke_play') || now.teams.some((t) => t.strokes)) return '';
  const on = now.teams.map((t) => { const h = Object.keys(t.scores); return { name: t.name, n: h.length, v: h.reduce((s, x) => s + t.scores[x] - (now.pars[x] || 4), 0) }; }).filter((t) => t.n);
  if (on.length < 2) return '';
  const best = Math.min(...on.map((t) => t.v)); const top = on.filter((t) => t.v === best).map((t) => t.name);
  const at = parText(best) === 'E' ? 'even' : parText(best);
  return top.length === 1 ? `${top[0]} leads at ${at}` : `${listNames(top, 3)} are level at ${at}`;
}

// matches: partners switched. Who shares the day has won it, as on every other
// page (dayWords), unless all four are level.
export const wonLine = (r) => (!r?.winners?.length ? 'No winner' : r.winners.length > 1 && !(r.matches && r.winners.length < r.field) ? `${listNames(r.winners, 3)} tied` : `${listNames(r.winners, 3)} won`);

// The groups a long list is split into: fours, and never one player alone.
export function fours(names) {
  const out = []; for (let i = 0; i < names.length; i += 4) out.push(names.slice(i, i + 4));
  if (out.length > 1 && out.at(-1).length === 1) out.at(-2).push(...out.pop());
  return out;
}
export const canSplit = (games) => games.length > 0 && games.every((g) => MAIN_FIELD.includes(g));

const WORDS = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight'];
export function splitTitle(groups) {
  const n = WORDS[groups.length] || groups.length; const sizes = [...new Set(groups.map((g) => g.length))];
  return sizes.length === 1 ? `${n} groups of ${['', '', 'two', 'three', 'four', 'five'][sizes[0]] || sizes[0]}` : `${n} groups`;
}
