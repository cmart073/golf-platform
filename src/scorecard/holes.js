// FL-93: which hole a scorecard is on, and which numbers it offers. Pure, so
// tests can load it.

// Holes in play order: playOrder(7, 9) → [7, 8, 9, 1, 2, 3, 4, 5, 6].
export function playOrder(start, total) {
  const first = Number(start) >= 1 && Number(start) <= total ? Number(start) : 1;
  return Array.from({ length: total }, (_, i) => ((first - 1 + i) % total) + 1);
}

// The next hole after this one that still needs a score, or null.
export function nextOpenHole(order, hole, isFull) {
  const at = order.indexOf(hole);
  for (let i = 1; i < order.length; i++) {
    const h = order[(at + i) % order.length];
    if (!isFull(h)) return h;
  }
  return null;
}

// The hole a scorecard opens on: the last one played if someone is still
// missing there, else the next one that needs a score. Going by the last hole
// played, not the first gap, matters: a hole skipped on purpose (a player who
// picked up) would otherwise come back every time, and a score meant for this
// hole would land on that one.
export function openingHole(order, isFull, hasAny) {
  const played = order.filter(hasAny);
  if (!played.length) return order[0];
  const last = played[played.length - 1];
  if (!isFull(last)) return last;
  return nextOpenHole(order, last, isFull) ?? last;
}

// The numbers on the pad. Big: a team's one score (5 numbers). Else a player's
// (4), from birdie to double.
export function padNumbers(par, big) {
  const p = Number(par) || 4;
  const want = big ? 5 : 4;
  const first = Math.max(1, big ? p - 2 : p - 1);
  return Array.from({ length: want }, (_, i) => first + i);
}

const NAMES = { '-3': 'Albatross', '-2': 'Eagle', '-1': 'Birdie', 0: 'Par', 1: 'Bogey', 2: 'Double', 3: 'Triple' };
export function scoreName(strokes, par) {
  if (strokes === 1) return 'Ace';
  const d = strokes - par;
  return NAMES[d] || (d > 0 ? `+${d}` : `${d}`);
}
