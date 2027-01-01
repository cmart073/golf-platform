// What the scorecard says about a hole somebody has no score on while others
// do: a ball picked up, or a score nobody typed (FL-108). Plain JS, tested in
// Node.
import { gameName } from './gameView.js';

export const and = (list) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list[0]);

// At most four names: "Ann, Ben, Cat and 9 more".
const some = (names) => and(names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} more`] : names);

// "3, 5 and 9 to 18"
export function holesText(list) {
  const runs = [];
  for (const h of [...list].sort((a, b) => a - b)) {
    const r = runs[runs.length - 1];
    if (r && r[1] === h - 1) r[1] = h; else runs.push([h, h]);
  }
  return and(runs.flatMap(([a, b]) => (b - a > 1 ? [`${a} to ${b}`] : b > a ? [a, b] : [a])).map(String));
}

// round: roundResults' answer (blanks, pickedUp, noPlace). One line for the same
// holes and the same meaning, however many players are on it. While the round
// is on only holes that player has played past, in the order they play them:
// the others can be far ahead, or have started somewhere else.
function gather(round, finished) {
  const holes = {}; // { "id hole": { name, hole, match, worst, now, pair, place } }
  const put = (b, more) => { if (finished || b.past) { const k = `${b.team_id} ${b.hole_number}`; holes[k] = { name: b.team_name, hole: b.hole_number, match: false, worst: [], now: [], pair: false, place: false, ...holes[k], ...more }; } };
  for (const b of round.blanks || []) put(b, { match: true });
  for (const b of round.pickedUp || []) {
    const counts = (g) => !finished && (b.now || []).includes(g); // already, while the round is on
    put(b, { worst: b.games.filter((g) => g !== 'wolf_pair' && !counts(g)).map(gameName), now: b.games.filter(counts).map(gameName), pair: b.games.includes('wolf_pair') });
  }
  for (const b of round.noPlace || []) put(b, { place: true });
  return Object.values(holes);
}

// What the finish question says: at most three lines, or one for them all, and
// one for those who stopped before the others, so
// the buttons stay on a phone's screen.
export function finishWords(round) {
  const lines = blankWords(round, { finished: true }), more = soonerWords(round.sooner || []);
  if (lines.length < 4) return [...lines, ...more];
  const list = gather(round, true);
  const people = [...new Set(list.map((x) => x.name))], out = [...new Set(list.filter((x) => x.place).map((x) => x.name))];
  const worst = [...new Set(list.flatMap((x) => x.worst))];
  const counts = [list.some((x) => x.match) && 'as lost in the match', worst.length && `as the worst score in ${and(worst)}`].filter(Boolean);
  return [[
    `${some(people)} ${people.length === 1 ? 'has' : 'have'} holes without a score.`,
    counts.length && `They count ${counts.join(' and ')}.`,
    out.length && `${out.length === people.length && out.length > 1 ? 'They' : some(out)} get${out.length > 1 ? '' : 's'} no place in stroke play.`,
  ].filter(Boolean).join(' '), ...more];
}

// More than four golfers on one card and nobody got to the end: who stopped
// well before the others, and after which hole. Whoever taps Finish knows if
// they went home; the app can't.
function soonerWords(list) {
  if (!list.length) return [];
  const after = [...new Set(list.map((x) => x.hole))].map((hole) => [hole, list.filter((x) => x.hole === hole).map((x) => x.team_name)]);
  const rest = after.slice(3).reduce((n, [, names]) => n + names.length, 0);
  const said = after.slice(0, 3).map(([hole, names]) => `${some(names)} after hole ${hole}`);
  return [`Stopped before the others: ${said.join(', ')}${rest ? ` and ${rest} more` : ''}. Nobody played to the end, so ${list.length === 1 ? `${list[0].team_name} keeps a place` : 'they keep their places'} in stroke play.`];
}

export function blankWords(round, { finished = false } = {}) {
  const said = new Map();
  for (const x of gather(round, finished)) {
    const k = JSON.stringify([x.name, x.match, x.worst, x.now, x.pair, x.place]);
    if (!said.has(k)) said.set(k, { ...x, list: [] });
    said.get(k).list.push(x.hole);
  }
  const lines = new Map();
  for (const { name, match, worst, now, pair, place, list } of said.values()) {
    const k = JSON.stringify([list, match, worst, now, pair, place]);
    if (!lines.has(k)) lines.set(k, { names: [], match, worst, now, pair, place, list });
    lines.get(k).names.push(name);
  }
  return [...lines.values()].map(({ names, match, worst, now, pair, place, list }) => {
    const one = list.length === 1;
    const worstIn = (games) => `as the worst score in ${and(games)}`;
    const then = [match && 'as lost in the match', worst.length && worstIn(worst)].filter(Boolean).join(' and ');
    const counts = [now.length && worstIn(now), then && `${then}${finished ? '' : ' when the round is finished'}`].filter(Boolean);
    return [
      `${one ? `Hole ${list[0]} has` : `Holes ${holesText(list)} have`} no score for ${some(names)}.`,
      counts.length && `${one ? 'It counts' : 'They count'} ${counts.join(', and ')}.`,
      pair && 'In Wolf the other ball of the pair counts.',
      place && `Without ${one ? 'one' : 'them'} ${names.length > 4 ? 'they' : and(names)} get${names.length > 1 ? '' : 's'} no place in stroke play.`,
    ].filter(Boolean).join(' ');
  });
}
