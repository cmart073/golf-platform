// FL-95: the practice hole on the home page. Three made-up holes at the end
// of a nine, scored the way a real match with skins is. Plain functions: the
// page keeps the result in memory, and nothing is saved or sent.
export const PRACTICE_HOLES = [{ hole: 7, par: 4 }, { hole: 8, par: 3 }, { hole: 9, par: 5 }];
export const PRACTICE_NAMES = ['Mike', 'Dave'];

// up: holes the first player leads by. carry: skins riding on the next hole.
export function freshPractice() {
  return { at: 0, scores: [4, 4], toPar: [2, 3], up: 1, carry: 1, skins: [3, 2], said: '', done: false };
}

export function step(p, who, by) {
  return { ...p, scores: p.scores.map((s, i) => (i === who ? Math.min(12, Math.max(1, s + by)) : s)) };
}

const count = (n) => (n === 1 ? 'a skin' : `${n} skins`);

export function saveHole(p, names) {
  const { hole, par } = PRACTICE_HOLES[p.at];
  const [a, b] = p.scores;
  const pot = p.carry + 1;
  const next = { ...p, toPar: p.toPar.map((v, i) => v + p.scores[i] - par) };
  if (a === b) {
    next.carry = pot;
    next.said = `Hole ${hole} is halved. ${pot === 1 ? 'The skin rides' : `${pot} skins ride`} on the next one.`;
  } else {
    const who = a < b ? 0 : 1;
    next.up += who ? -1 : 1;
    next.skins = p.skins.map((s, i) => (i === who ? s + pot : s));
    next.carry = 0;
    next.said = `${names[who]} takes hole ${hole} and ${count(pot)}.`;
  }
  if (p.at + 1 === PRACTICE_HOLES.length) next.done = true;
  else { next.at = p.at + 1; const q = PRACTICE_HOLES[next.at].par; next.scores = [q, q]; }
  return next;
}

export const thru = (p) => (p.done ? PRACTICE_HOLES[p.at].hole : PRACTICE_HOLES[p.at].hole - 1);
export const toParText = (n) => (n === 0 ? 'E' : n > 0 ? `+${n}` : `\u2212${-n}`);
export function matchText(p, names) {
  return p.up === 0 ? `All square thru ${thru(p)}` : `${names[p.up > 0 ? 0 : 1]} ${Math.abs(p.up)} UP thru ${thru(p)}`;
}
export function skinsText(p, names) {
  return `${names[0]} ${p.skins[0]}, ${names[1]} ${p.skins[1]}${p.carry ? `, ${p.carry} riding` : ''}`;
}
