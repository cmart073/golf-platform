// Hole stats (FL-33): how the course played. Field average against par on
// each hole, birdie-or-better and double-or-worse counts, and the hardest and
// easiest holes. Built from the hole_scores rows the leaderboard and season
// page already load, so nothing new leaves the database. No team names.
// Kept free of D1 so it can be unit-tested in plain Node.
//
// Uses gross team strokes against par, like the birdie ticker (FL-9).

export const HOLE_STATS_MIN_TEAMS = 3;
export const SEASON_COURSE_MAX = 10;

function round1(n) {
  const r = Math.round(n * 10) / 10;
  return Object.is(r, -0) ? 0 : r;
}

function validStroke(v) {
  const s = Number(v);
  return Number.isInteger(s) && s >= 1 && s <= 20 ? s : null;
}

function validPar(v) {
  const p = Number(v);
  return Number.isInteger(p) && p >= 3 && p <= 6 ? p : null;
}

// Adds one round's scores into running totals keyed by hole number.
// One score per team per hole (the first row seen wins).
function addScores(acc, scores, parMap) {
  const seen = new Set();
  for (const s of scores || []) {
    if (!s) continue;
    const hole = Number(s.hole_number);
    if (!Number.isInteger(hole) || hole < 1 || hole > 18) continue;
    const par = validPar(parMap ? parMap[hole] : undefined);
    const strokes = validStroke(s.strokes);
    if (par == null || strokes == null) continue;
    const key = `${s.team_id}:${hole}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const h = acc[hole] || (acc[hole] = { hole, par, teams: 0, strokes: 0, over: 0, birdies: 0, doubles: 0 });
    h.teams += 1;
    h.strokes += strokes;
    h.over += strokes - par;
    if (strokes <= par - 1) h.birdies += 1;
    if (strokes >= par + 2) h.doubles += 1;
  }
  return acc;
}

function finish(acc, minTeams) {
  return Object.values(acc)
    .filter(h => h.teams >= minTeams)
    .sort((a, b) => a.hole - b.hole)
    .map(h => ({
      hole: h.hole,
      par: h.par,
      teams: h.teams,
      avg: round1(h.strokes / h.teams),
      vs_par: round1(h.over / h.teams),
      birdies: h.birdies,
      doubles: h.doubles,
    }));
}

// scores: [{ team_id, hole_number, strokes }]; parMap: { hole: par }.
// Holes scored by fewer than minTeams teams are left out (small fields are noisy).
export function holeStats(scores, parMap, { minTeams = HOLE_STATS_MIN_TEAMS } = {}) {
  return finish(addScores({}, scores, parMap), minTeams);
}

// Hardest and easiest hole by average against par. Ties go to the lower hole
// number. Null when fewer than 2 holes qualify.
export function hardestEasiest(stats) {
  const list = Array.isArray(stats) ? stats.filter(h => h && Number.isFinite(h.vs_par)) : [];
  if (list.length < 2) return { hardest: null, easiest: null };
  let hardest = list[0];
  let easiest = list[0];
  for (const h of list) {
    if (h.vs_par > hardest.vs_par || (h.vs_par === hardest.vs_par && h.hole < hardest.hole)) hardest = h;
    if (h.vs_par < easiest.vs_par || (h.vs_par === easiest.vs_par && h.hole < easiest.hole)) easiest = h;
  }
  if (hardest.hole === easiest.hole) return { hardest: null, easiest: null };
  const pick = (h) => ({ hole: h.hole, par: h.par, vs_par: h.vs_par });
  return { hardest: pick(hardest), easiest: pick(easiest) };
}

// The block the public leaderboard API sends, or null when nothing qualifies.
export function boardHoleStats(scores, parMap, opts) {
  const holes = holeStats(scores, parMap, opts);
  if (holes.length === 0) return null;
  const { hardest, easiest } = hardestEasiest(holes);
  return { holes, hardest, easiest, min_teams: (opts && opts.minTeams) || HOLE_STATS_MIN_TEAMS };
}

// Season course stats for paid groups. bundles: [{ event, scores, parByHole }]
// as loadCompletedRounds gives them (already filtered to the season).
// courseNames: { course_id: name }. Rounds with no course are skipped. Pars
// are taken per round, so a hole only merges with rounds that had the same
// par there. At most SEASON_COURSE_MAX courses, the most-played first.
export function seasonHoleStats(bundles, courseNames, { minTeams = HOLE_STATS_MIN_TEAMS, max = SEASON_COURSE_MAX } = {}) {
  const byCourse = {};
  for (const b of bundles || []) {
    const courseId = b && b.event ? b.event.course_id : null;
    if (!courseId) continue;
    const name = courseNames ? courseNames[courseId] : null;
    if (typeof name !== 'string' || !name.trim()) continue;
    const c = byCourse[courseId] || (byCourse[courseId] = { name: name.trim(), rounds: 0, perPar: {} });
    c.rounds += 1;
    // Keep holes apart when a par changed between rounds.
    const scoresByPar = {};
    for (const s of b.scores || []) {
      const par = validPar(b.parByHole ? b.parByHole[s.hole_number] : undefined);
      if (par == null) continue;
      const k = `${s.hole_number}:${par}`;
      (scoresByPar[k] || (scoresByPar[k] = [])).push({ ...s, team_id: `${b.event.id}:${s.team_id}` });
    }
    for (const [k, list] of Object.entries(scoresByPar)) {
      const [hole, par] = k.split(':').map(Number);
      const acc = c.perPar[par] || (c.perPar[par] = {});
      addScores(acc, list, { [hole]: par });
    }
  }
  const out = Object.values(byCourse).map(c => {
    // One row per hole: the par most rounds used there.
    const merged = {};
    for (const acc of Object.values(c.perPar)) {
      for (const h of Object.values(acc)) {
        if (!merged[h.hole] || h.teams > merged[h.hole].teams) merged[h.hole] = h;
      }
    }
    const holes = finish(merged, minTeams);
    const { hardest, easiest } = hardestEasiest(holes);
    return { course: c.name, rounds: c.rounds, holes, hardest, easiest };
  }).filter(c => c.holes.length > 0);
  out.sort((a, b) => (b.rounds - a.rounds) || a.course.localeCompare(b.course));
  return out.slice(0, Math.max(0, max));
}

// Plain words for one hole's average against par, e.g. "+0.8", "-0.4", "even".
export function vsParText(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n === 0) return 'even';
  return (n > 0 ? '+' : '') + n.toFixed(1);
}
