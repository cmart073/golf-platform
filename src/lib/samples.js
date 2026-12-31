// FL-98: the made-up rounds on the golf group, trip and game pages. The
// scores are here and tests/samples.test.mjs runs them through the app's own
// scoring, so a sample never shows something a real round wouldn't.

// One game at a time, on /golf-groups.
export const GAMES = [
  { id: 'match_play', name: 'Match play', line: 'Win the hole, go 1 up.', big: 'Mike 2 UP thru 11', sub: ['Hole 11: Mike 4, Dave 5', 'Next: hole 12, par 3'],
    cards: { Mike: [4, 3, 5, 4, 4, 4, 5, 3, 4, 4, 4], Dave: [4, 4, 5, 4, 4, 3, 5, 4, 4, 4, 5] } },
  { id: 'skins', name: 'Skins', line: 'Lowest score alone takes the hole. Ties ride.', big: 'Hole 8 is worth 3 skins', sub: ['Holes 6 and 7 were tied', 'Dave has the most so far: 2'],
    cards: { Mike: [5, 3, 5, 4, 5, 4, 4], Dave: [4, 4, 4, 4, 5, 4, 4], Tom: [5, 4, 5, 3, 5, 5, 5], Joe: [5, 4, 5, 4, 4, 5, 5] } },
  { id: 'nassau', name: 'Nassau', line: 'Front, back and overall, with presses.', big: 'Front: Dave 1 UP', sub: ['Overall: Dave 1 UP thru 9', 'Mike pressed from 7. Press: all square'],
    press: { by: 'Mike', from: 7 }, cards: { Mike: [4, 4, 5, 4, 3, 5, 3, 4, 5], Dave: [4, 4, 5, 4, 3, 4, 4, 4, 4] } },
  { id: 'wolf', name: 'Wolf', line: 'Pick a partner, or take on everyone.', big: 'Tom is the wolf on 12', sub: ['Partner: Joe', 'Points: Tom 8, Mike 2, Joe \u22124, Dave \u221210'],
    // Wolf, partner, and whether they took the hole (1), lost it (-1) or tied.
    wolf: [['Mike', 'Joe', -1], ['Dave', 'Tom', 0], ['Joe', 'Tom', 1], ['Tom', 'Dave', -1], ['Mike', 'Joe', 0], ['Dave', 'Mike', 0], ['Joe', 'Mike', 0], ['Tom', 'Mike', 1], ['Mike', 'Dave', 0], ['Dave', 'Joe', 0], ['Joe', 'Dave', -1]] },
];

// Six holes to step through, on /skins, /match-play and /nassau. hole: who
// took it, and what stands after it.
export const STEPS = {
  '/skins': {
    tab: 'Skins', game: 'skins', h1: 'Skins, scored as you play', first: 1,
    sub: 'The lowest score alone takes the hole. Tie, and the skin rides to the next one. The scorecard keeps track of what\u2019s riding.',
    who: 'Mike, Dave and Tom', cards: { Mike: [4, 4, 4, 5, 5, 4], Dave: [5, 5, 4, 3, 4, 4], Tom: [5, 4, 5, 4, 3, 5] },
    holes: [['Mike', '1 skin'], ['Tie', '1 rides'], ['Tie', '2 ride'], ['Dave', '3 skins'], ['Tom', '1 skin'], ['Tie', '1 rides']],
    say: ['Mike is low alone on 1 and takes a skin.', 'Mike and Tom tie on 2. The skin rides.', 'Tie again. Two skins ride into hole 4.', 'Dave is low alone on 4 and takes 3 skins.', 'Tom takes hole 5 for one.', 'Hole 6 is tied, so hole 7 is worth 2.'],
    rules: ['Lowest score alone takes the hole.', 'Tied low score: nobody takes it, and it rides.', 'You can turn riding off when you start.'],
  },
  '/match-play': {
    tab: 'Match play', game: 'match_play', h1: 'Match play, hole by hole', first: 1,
    sub: 'Every hole is its own fight. The card keeps the holes won and who\u2019s ahead, on every phone.',
    who: 'Mike and Dave', cards: { Mike: [4, 4, 5, 5, 3, 4], Dave: [5, 4, 4, 4, 4, 5] },
    holes: [['Mike', 'Mike 1 UP'], ['Halved', 'Mike 1 UP'], ['Dave', 'Square'], ['Dave', 'Dave 1 UP'], ['Mike', 'Square'], ['Mike', 'Mike 1 UP']],
    say: ['Mike wins 1 and goes 1 up.', 'Hole 2 is halved. Mike stays 1 up.', 'Dave wins 3. All square.', 'Dave wins 4 and leads by one.', 'Mike wins 5. All square again.', 'Mike wins 6. 1 UP thru 6.'],
    rules: ['Lowest score wins the hole.', 'Same score: the hole is halved.', 'Give a player strokes and it\u2019s scored as net.'],
  },
  '/nassau': {
    tab: 'Nassau', game: 'nassau', h1: 'Nassau: front, back and overall', first: 4,
    sub: 'Three matches in one round. The card keeps all three, and every press, so nobody argues about 14.',
    who: 'Mike and Dave, holes 4 to 9', press: { by: 'Mike', from: 6 }, cards: { Mike: [4, 4, 5, 5, 5, 4, 3, 4, 5], Dave: [4, 4, 5, 4, 4, 4, 4, 4, 4] },
    holes: [['Dave', 'Dave 1 UP'], ['Dave', 'Dave 2 UP'], ['Halved', 'Dave 2 UP'], ['Mike', 'Dave 1 UP'], ['Halved', 'Dave 1 UP'], ['Dave', 'Dave 2 UP']],
    say: ['Dave wins 4. 1 up on the front.', 'Dave wins 5. 2 up, and Mike presses from 6.', 'Hole 6 is halved. The press is all square.', 'Mike wins 7 and leads the press by one.', 'Hole 8 is halved. Mike still leads the press.', 'Dave wins 9 and takes the front, 2 UP. The press ends square.'],
    rules: ['Front 9, back 9 and all 18 are three separate results.', 'A side that\u2019s behind can press: a new match to the end of the 9.', 'Each press has its own line.'],
  },
};

// The season table on /golf-groups: nine rounds of four, 3-2-1-0 a round.
export const SEASON = { name: 'Saturday Four, 2027', rounds: 9, rows: [['Dave', 19, 4], ['Mike', 17, 3], ['Joe', 12, 1], ['Tom', 6, 1]], rivals: 'Mike against Dave: 4 won, 5 lost' };

// The trip board on /golf-trips: score to par by day; the total is added up.
export const TRIP = { name: 'Myrtle or Bust', days: ['Day 1', 'Day 2'], teams: [['Mike and Dave', -1, -4], ['Tom and Joe', -3, 1], ['Al and Pete', 2, -1]] };
export function tripBoard(view) {
  const at = TRIP.days.indexOf(view);
  const rows = TRIP.teams.map(([name, ...d]) => ({ name, toPar: at < 0 ? d.reduce((a, b) => a + b, 0) : d[at] })).sort((a, b) => a.toPar - b.toPar);
  return rows.map((r) => {
    const same = rows.filter((x) => x.toPar === r.toPar).length;
    const pos = rows.findIndex((x) => x.toPar === r.toPar) + 1;
    return { ...r, pos: same > 1 ? `T${pos}` : String(pos) };
  });
}

// The sample outing: the TV picture on /outings, and /sample where each tap
// posts the next score. thru counts holes played, so a shotgun start fits.
export const OUTING = { name: 'Riverbend Charity Scramble', teams: [['Team Magnolia', -9, 12], ['Team Cypress', -7, 12], ['Team Redbud', -5, 11], ['Team Dogwood', -5, 13], ['Team Hickory', -2, 12]] };
export const POSTS = [['Team Cypress', -1], ['Team Redbud', -1], ['Team Magnolia', 0], ['Team Cypress', -2], ['Team Hickory', -1], ['Team Dogwood', 0], ['Team Magnolia', -1], ['Team Redbud', 1]];
const MADE = { '-2': 'an eagle', '-1': 'a birdie', 0: 'par', 1: 'a bogey' };
const par = (n) => (n === 0 ? 'even' : n > 0 ? `+${n}` : `\u2212${-n}`);

export function outingAfter(posts) {
  const teams = OUTING.teams.map(([name, toPar, thru]) => ({ name, toPar, thru }));
  for (const [who, by] of POSTS.slice(0, posts)) { const t = teams.find((x) => x.name === who); t.toPar += by; t.thru += 1; }
  teams.sort((a, b) => a.toPar - b.toPar);
  const rows = teams.map((t) => {
    const pos = teams.findIndex((x) => x.toPar === t.toPar) + 1;
    return { ...t, pos: teams.filter((x) => x.toPar === t.toPar).length > 1 ? `T${pos}` : String(pos) };
  });
  const last = POSTS[posts - 1];
  if (!last) return { rows, who: null, said: '' };
  const now = rows.find((r) => r.name === last[0]);
  return { rows, who: last[0], said: `${last[0]} makes ${MADE[last[1]]}: ${par(now.toPar)} through ${now.thru}, ${now.pos === '1' ? 'in the lead' : now.pos[0] === 'T' ? `tied for ${now.pos.slice(1) === '1' ? 'the lead' : `${now.pos.slice(1)}${['', 'st', 'nd', 'rd'][now.pos.slice(1)] || 'th'}`}` : `in ${now.pos}${['', 'st', 'nd', 'rd'][now.pos] || 'th'}`}.` };
}
