// Where handicap strokes fall (FL-107). One way, used by the scorecard, the
// leaderboard, the season table, the organizer's page, the tally and the
// export. Pure, no imports: the browser build and the server both load it.
//
// Rule 3.2c: in a net match strokes are whole strokes on particular holes,
// by the card's hole handicaps. Never a share of a stroke on every hole: that
// gave every tied hole to the player with strokes.

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

// Ranks the event's hole handicaps 1..holeCount (a 9-hole event on an
// 18-hole card keeps the same order). Returns null unless every hole has
// a different handicap.
export function rankStrokeIndex(hcpByHole, holeCount) {
  if (!hcpByHole) return null;
  const list = [];
  for (let h = 1; h <= holeCount; h++) {
    const v = Number(hcpByHole[h]);
    if (!Number.isInteger(v) || v < 1) return null;
    list.push({ h, v });
  }
  if (new Set(list.map((x) => x.v)).size !== list.length) return null;
  list.sort((a, b) => a.v - b.v);
  return Object.fromEntries(list.map((x, i) => [x.h, i + 1]));
}

// The order for a card without hole handicaps. Odd numbers on the front nine
// and even on the back, as clubs do. In each nine the par 5s come first and
// the par 3s last; holes of the same par go from the middle of the nine
// outwards, so a stroke seldom falls on the first or last hole.
export function defaultStrokeOrder(parByHole, holeCount) {
  const nine = (from, to) => {
    const mid = (from + to) / 2;
    return Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i)
      .sort((a, b) => num(parByHole?.[b] ?? 4) - num(parByHole?.[a] ?? 4) || Math.abs(a - mid) - Math.abs(b - mid) || a - b);
  };
  const front = nine(1, Math.min(9, holeCount));
  const back = nine(10, holeCount);
  const order = [];
  for (let i = 0; i < Math.max(front.length, back.length); i++) order.push(...[front[i], back[i]].filter(Boolean));
  return Object.fromEntries(order.map((h, i) => [h, i + 1]));
}

// { hole: 1..holeCount } for any card. 1 gets the first stroke.
export function strokeRank(parByHole, hcpByHole, holeCount) {
  return rankStrokeIndex(hcpByHole, holeCount) || defaultStrokeOrder(parByHole, holeCount);
}

// Strokes a side gets on one hole. A 20 handicap on 18 holes gets 2 strokes
// on the two hardest holes and 1 on the rest. A plus handicap (negative
// number) gives strokes back on the easiest holes.
export function strokesOnHole(hcp, siRank, holeCount = 18) {
  const h = Math.round(Number(hcp) || 0);
  if (!siRank || !holeCount || h === 0) return 0;
  if (h > 0) return Math.floor(h / holeCount) + (siRank <= h % holeCount ? 1 : 0);
  const give = -h;
  return -(Math.floor(give / holeCount) + (siRank > holeCount - (give % holeCount) ? 1 : 0)) || 0;
}

// Strokes for every side on every hole: { team_id: { hole: strokes } }, only
// the holes that have any. offLowest: the lowest handicap plays level and the
// others get the difference (match games). low: the field's lowest handicap,
// for a card that only sees its own group.
export function giveStrokes(teams, rank, holeCount, { offLowest = false, low = null } = {}) {
  const base = offLowest && teams.length ? low ?? Math.min(...teams.map((t) => num(t.handicap_strokes))) : 0;
  const out = {};
  for (const t of teams) {
    out[t.id] = {};
    for (let h = 1; h <= holeCount; h++) {
      const s = strokesOnHole(num(t.handicap_strokes) - base, rank[h], holeCount);
      if (s) out[t.id][h] = s;
    }
  }
  return out;
}

// Nine points is played inside a playing group (FL-50), so a split round is
// worked out group by group. No groups: everybody together.
export function playingGroups(teams) {
  const by = new Map();
  for (const t of teams) {
    const k = t.play_group_id || '';
    by.set(k, [...(by.get(k) || []), t]);
  }
  return [...by.values()];
}

// Games that count the difference from the lowest handicap, and games that
// count everyone's own. Plain skins is gross.
export const OFF_LOWEST_GAMES = ['match_play', 'nassau', 'wolf', 'nine_points'];
export const OWN_STROKE_GAMES = ['stroke_play', 'stableford', 'net_skins'];

// What a scorecard says about strokes: [{ games, by }], empty when nobody
// gets any. Two entries only when this round's games give them differently
// (everyone has strokes, and a match is played next to net skins).
// match: what each golfer gets in a match between sides (_partners.js).
export function strokePlan({ games, teams, rank, holeCount, on, low = null, match = null }) {
  if (!on) return [];
  const sets = [];
  const off = OFF_LOWEST_GAMES.filter((g) => games.includes(g));
  const own = OWN_STROKE_GAMES.filter((g) => games.includes(g));
  const sided = match ? off.filter((g) => g === 'match_play' || g === 'nassau') : [];
  if (sided.length) sets.push({ games: sided, by: Object.fromEntries(teams.map((t) => [t.id, match[t.id] || {}])) });
  const whole = off.filter((g) => g !== 'nine_points' && !sided.includes(g));
  if (whole.length) sets.push({ games: whole, by: giveStrokes(teams, rank, holeCount, { offLowest: true, low }) });
  if (off.includes('nine_points')) sets.push({ games: ['nine_points'], by: Object.assign({}, ...playingGroups(teams).map((g) => giveStrokes(g, rank, holeCount, { offLowest: true }))) });
  if (own.length) sets.push({ games: own, by: giveStrokes(teams, rank, holeCount) });
  const out = [];
  // The same strokes, whatever order the players come in.
  const key = (by) => JSON.stringify(teams.map((t) => by[t.id] || {}));
  for (const s of sets) {
    const same = out.find((o) => key(o.by) === key(s.by));
    if (same) same.games.push(...s.games); else out.push({ games: [...s.games], by: s.by });
  }
  return out.every((s) => !Object.values(s.by).some((x) => Object.keys(x).length)) ? [] : out;
}

export const holeList = (holes) => (holes.length < 2 ? String(holes[0]) : `${holes.slice(0, -1).join(', ')} and ${holes[holes.length - 1]}`);
export const strokeTotal = (by) => Object.values(by || {}).reduce((a, b) => a + b, 0);

// Strokes given for 18 holes that all fall on nine: "Dave 14, Mike 3". The
// screens that start a round say it and let the group change it; nothing is
// halved without asking (FL-108). sides: [{ name, strokes }].
export const strokesWords = (sides) => sides.filter((s) => Number(s.strokes)).map((s) => `${s.name} ${Number(s.strokes)}`).join(', ');

// "Dave gets a stroke on 4 and 13." '' when this side gets none.
export function strokeSentence(name, by, holeCount) {
  const total = strokeTotal(by);
  if (!total) return '';
  const each = Math.floor(Math.abs(total) / holeCount);
  const more = Object.keys(by).map(Number).filter((h) => Math.abs(by[h]) > each).sort((a, b) => a - b);
  const n = (k) => (k === 1 ? 'a stroke' : `${k} strokes`);
  if (total < 0) return `${name} gives back ${each ? `${n(each)} on every hole${more.length ? ', and one more' : ''}` : 'a stroke'}${more.length ? ` on ${holeList(more)}` : ''}.`;
  if (!each) return `${name} gets a stroke on ${holeList(more)}.`;
  return `${name} gets ${n(each)} on every hole${more.length ? `, and one more on ${holeList(more)}` : ''}.`;
}
