// What the scorecard says about a hole somebody has no score on while others
// do: a ball picked up, or a score nobody typed (FL-108). Plain JS, tested in
// Node.
import { gameName } from './gameView.js';

const and = (list) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list[0]);

// "3, 5 and 9 to 18"
function holesText(list) {
  const runs = [];
  for (const h of [...list].sort((a, b) => a - b)) {
    const r = runs[runs.length - 1];
    if (r && r[1] === h - 1) r[1] = h; else runs.push([h, h]);
  }
  return and(runs.flatMap(([a, b]) => (b - a > 1 ? [`${a} to ${b}`] : b > a ? [a, b] : [a])).map(String));
}

// round: roundResults' answer (blanks, pickedUp). teams: the card's, with
// scores. One line for the same holes and the same meaning, however many
// players are on it. While the round is on, the newest hole isn't left out yet, so nothing is said about it.
export function blankWords(round, teams, { finished = false, order = null } = {}) {
  const at = (h) => (order ? order.indexOf(h) : h);
  const last = Math.max(-1, ...teams.flatMap((t) => Object.keys(t.scores).filter((h) => t.scores[h] != null).map((h) => at(Number(h)))));
  const holes = {}; // { "name hole": { name, hole, match, worst, pair } }
  const put = (b, more) => { if (finished || at(b.hole_number) < last) { const k = `${b.team_id} ${b.hole_number}`; holes[k] = { name: b.team_name, hole: b.hole_number, match: false, worst: [], pair: false, ...holes[k], ...more }; } };
  for (const b of round.blanks || []) put(b, { match: true });
  for (const b of round.pickedUp || []) put(b, { worst: b.games.filter((g) => g !== 'wolf_pair').map(gameName), pair: b.games.includes('wolf_pair') });
  const said = new Map();
  for (const x of Object.values(holes)) {
    const k = JSON.stringify([x.name, x.match, x.worst, x.pair]);
    if (!said.has(k)) said.set(k, { ...x, list: [] });
    said.get(k).list.push(x.hole);
  }
  const lines = new Map();
  for (const { name, match, worst, pair, list } of said.values()) {
    const k = JSON.stringify([list, match, worst, pair]);
    if (!lines.has(k)) lines.set(k, { names: [], match, worst, pair, list });
    lines.get(k).names.push(name);
  }
  return [...lines.values()].map(({ names, match, worst, pair, list }) => {
    const one = list.length === 1;
    const counts = [match && 'as lost in the match', worst.length && `as the worst score in ${and(worst)}`].filter(Boolean);
    return [
      `${one ? `Hole ${list[0]} has` : `Holes ${holesText(list)} have`} no score for ${and(names)}.`,
      counts.length && `${one ? 'It counts' : 'They count'} ${counts.join(' and ')}${finished ? '' : ' when the round is finished'}.`,
      pair && 'In Wolf the other ball of the pair counts.',
    ].filter(Boolean).join(' ');
  });
}
