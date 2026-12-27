// FL-84: names for the boxes on a scorecard. One box is the smallest thing a
// scorer can change on its own. The phone and the server use the same names:
// the phone keeps one waiting value per box, and the server keeps the time
// each box was last typed (table score_stamps). Pure, so the site and the
// tests can load it.
//
//   t:<team>:h:<hole>           strokes on a hole
//   t:<team>:p:<hole>:<player>  one player's strokes (best ball)
//   t:<team>:y:<hole>           "your hole" player (Jeff Martin)
//   g:<hole>:<bingo|bango|bongo>
//   w:<hole>                    wolf pick
export const holeCell = (team, hole) => `t:${team}:h:${hole}`;
export const playerCell = (team, hole, i) => `t:${team}:p:${hole}:${i}`;
export const yourHoleCell = (team, hole) => `t:${team}:y:${hole}`;
export const gameCell = (hole, game) => `g:${hole}:${game}`;
export const wolfCell = (hole) => `w:${hole}`;

export function parseCell(cell) {
  const p = String(cell).split(':');
  if (p[0] === 't' && p[2] === 'h') return { kind: 'hole', team: p[1], hole: Number(p[3]) };
  if (p[0] === 't' && p[2] === 'p') return { kind: 'player', team: p[1], hole: Number(p[3]), player: Number(p[4]) };
  if (p[0] === 't' && p[2] === 'y') return { kind: 'yourHole', team: p[1], hole: Number(p[3]) };
  if (p[0] === 'g') return { kind: 'game', hole: Number(p[1]), game: p[2] };
  if (p[0] === 'w') return { kind: 'wolf', hole: Number(p[1]) };
  return { kind: null };
}
