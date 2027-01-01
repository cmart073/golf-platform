// Multi-day events.
//
// Round 1 is the event the organizer made first. Each later round is its own
// event row with parent_event_id = round 1's id and round_number = 2, 3, ...
// A round copies the setup of round 1 (games, handicaps, holes, teams) so the
// scoring code needs no change. The leaderboard adds the rounds together by
// team name.

import { copySides } from './_partners.js';

// Event columns that describe one round and never copy to the next one.
const EVENT_SKIP = new Set([
  'id', 'slug', 'name', 'date', 'status', 'locked_at', 'created_at',
  'scorer_token', 'token_expires_at', 'parent_event_id', 'round_number',
  'template_source_event_id',
]);

// Team columns that belong to one round only. FL-86: a roster link is one
// per team in the whole database, so copying it made adding a round fail;
// a play group is a row of its own round (copyPlayGroups makes new ones).
const TEAM_SKIP = new Set(['id', 'event_id', 'access_token', 'locked_at', 'created_at', 'roster_token', 'play_group_id']);

export const MAX_ROUNDS = 6;

export function roundRoot(event) {
  return event.parent_event_id || event.id;
}

export function roundNumber(event) {
  return Number(event.round_number) || 1;
}

// Strip a trailing " - Round N" (or similar) so round names stay clean.
export function baseName(name) {
  return String(name || '').replace(/\s*[-–·:]\s*Round\s+\d+\s*$/i, '').trim();
}

export function roundName(rootName, n) {
  return `${baseName(rootName)} - Round ${n}`;
}

// FL-86: a group's own round is named for its day ("Round on Dec 28"), so
// the next one gets its own day ("Round 2 on Dec 29"), not both.
const DAY_NAME = /^Round(?: \d+)? on [A-Z][a-z]{2} \d{1,2}(?: - Round \d+)?$/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function nextRoundName(rootName, n, date) {
  if (!DAY_NAME.test(String(rootName || '').trim())) return roundName(rootName, n);
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(date || '');
  return m && MONTHS[m[1] - 1] ? `Round ${n} on ${MONTHS[m[1] - 1]} ${Number(m[2])}` : `Round ${n}`;
}

// FL-86: the same name with another day in it ("Round on Dec 28" -> "Round on
// Jan 9"). A name the group or organizer wrote stays as it is.
export function redatedName(name, date) {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(date || '');
  if (!m || !MONTHS[m[1] - 1] || !DAY_NAME.test(String(name || '').trim())) return name;
  return String(name).trim().replace(/ on [A-Z][a-z]{2} \d{1,2}/, ` on ${MONTHS[m[1] - 1]} ${Number(m[2])}`);
}

export function roundSlug(rootSlug, n, taken = new Set()) {
  const base = String(rootSlug).replace(/-r\d+$/, '').slice(0, 60);
  let slug = `${base}-r${n}`;
  let i = 2;
  while (taken.has(slug)) slug = `${base}-r${n}-${i++}`;
  return slug;
}

// Build the new event row from round 1's row. Any column the code does not
// know about (added by a later migration) copies across as is.
export function eventRowForRound(root, { id, slug, name, date, round, scorerToken, createdAt }) {
  const row = {};
  for (const [k, v] of Object.entries(root)) {
    if (!EVENT_SKIP.has(k)) row[k] = v;
  }
  row.id = id;
  row.slug = slug;
  row.name = name;
  row.date = date ?? null;
  row.status = 'draft';
  row.created_at = createdAt;
  row.parent_event_id = root.id;
  row.round_number = round;
  if (root.scorer_token) row.scorer_token = scorerToken;
  return row;
}

export function teamRowForRound(team, { id, eventId, token, createdAt }) {
  const row = {};
  for (const [k, v] of Object.entries(team)) {
    if (!TEAM_SKIP.has(k)) row[k] = v;
  }
  row.id = id;
  row.event_id = eventId;
  row.access_token = token;
  row.created_at = createdAt;
  return row;
}

export function insertSql(table, row) {
  const cols = Object.keys(row).filter((k) => /^[a-z_][a-z0-9_]*$/i.test(k));
  return {
    sql: `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
    values: cols.map((c) => (row[c] === undefined ? null : row[c])),
  };
}

const teamKey = (name) => String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');

// What each round adds to the total, by how the event ranks teams.
function roundValue(row, rankBy) {
  if (rankBy === 'stableford') return Number(row.sf_points) || 0;
  if (rankBy === 'jeff_martin') return Number(row.jm_points) || 0;
  if (rankBy === 'match_play') return Number(row.mp_points) || 0;
  if (rankBy === 'net') return row.net_to_par ?? row.to_par ?? 0;
  if (rankBy === 'gross') return Number(row.to_par) || 0;
  return Number(row.main_points) || 0; // a round of only side games: Nassau, Wolf, skins
}

// The total of every day, by what day 1 ranks by. Points, holes won and skins
// add up only when every day played so far has that same game; otherwise total
// strokes do, which every day has. So do days on which the partners switched:
// those count matches, not holes. (The family game keeps its own.)
// days: [{ round_number, teams, rankBy, useNet, done, missing }]
export function combineDays(days, rankBy) {
  const played = days.filter((d) => (d.teams || []).some((t) => Number(t.holes_completed) > 0));
  const own = ['gross', 'net', 'jeff_martin'].includes(rankBy);
  const by = own || (played.every((d) => d.rankBy === rankBy) && !(rankBy === 'match_play' && days.some((d) => d.switching))) ? rankBy : days.some((d) => d.useNet) ? 'net' : 'gross';
  return { rank_by: by, rows: combineRounds(days, by) };
}

// rounds: [{ round_number, teams: [leaderboard rows], done, missing }], missing
// as roundResults has it: { team: [holes without a score] }.
// Returns rows sorted best first, with a shared position for ties. Total
// strokes need every hole of every day (Rule 3.3): whoever missed a day, or a
// hole of one (short), goes below everyone who played them all, without a
// place, and the row says so. A day that is still on isn't missed yet. Points,
// holes won and skins just add up: a missed day adds nothing, and level is
// level however many holes each has a score on.
export function combineRounds(rounds, rankBy = 'gross') {
  const strokes = rankBy === 'gross' || rankBy === 'net';
  const scored = rounds.filter((r) => (r.teams || []).some((t) => Number(t.holes_completed) > 0));
  const over = scored.filter((r) => r.done !== false || scored.some((x) => x.round_number > r.round_number));
  const byTeam = new Map();
  for (const r of rounds) {
    for (const t of r.teams || []) {
      const key = teamKey(t.team_name);
      if (!key) continue;
      if (!byTeam.has(key)) {
        byTeam.set(key, { team_name: t.team_name, flight: t.flight || null, by_round: {}, total: 0, holes_completed: 0, rounds_played: 0 });
      }
      const row = byTeam.get(key);
      const holes = Number(t.holes_completed) || 0;
      if (holes === 0) continue;
      const v = roundValue(t, rankBy);
      row.by_round[r.round_number] = v;
      row.total = Math.round((row.total + v) * 100) / 100; // nine points has decimals
      if (strokes && over.includes(r) && r.missing?.[t.id]?.length) row.short = true;
      row.holes_completed += holes;
      row.rounds_played += 1;
    }
  }
  const rows = [...byTeam.values()];
  for (const row of strokes ? rows : []) {
    const missed = over.filter((r) => !(r.round_number in row.by_round)).length;
    if (row.holes_completed && missed) row.missed = missed;
  }
  rows.sort((a, b) => {
    // Teams with no score go last, teams that missed a day before them.
    if (!a.holes_completed !== !b.holes_completed) return a.holes_completed ? -1 : 1;
    const gone = (x) => (x.missed || 0) + (x.short ? 0.5 : 0);
    if (gone(a) !== gone(b)) return gone(a) - gone(b);
    if (a.total !== b.total) return strokes ? a.total - b.total : b.total - a.total;
    if (a.holes_completed !== b.holes_completed) return b.holes_completed - a.holes_completed;
    return a.team_name.localeCompare(b.team_name);
  });
  // Level is level. In strokes only once every day is over: until then somebody
  // further round stands first. The family's total stays as it was.
  const shared = rankBy !== 'jeff_martin' && (!strokes || scored.every((r) => r.done !== false));
  let pos = 0;
  rows.forEach((row, i) => {
    const prev = rows[i - 1];
    const tied = prev && prev.holes_completed && row.holes_completed &&
      prev.total === row.total && (shared || prev.holes_completed === row.holes_completed);
    pos = tied ? pos : i + 1;
    row.position = row.holes_completed && !row.missed && !row.short ? pos : null;
  });
  return rows;
}

// The statements that add a round: the event, its holes, its sponsors and
// its teams, copied from `source`, with new ids and new links. Scores never
// copy. `event` overrides copied event columns; `holes` replaces the card
// ([{ hole_number, par }]) when the round is on another course. `strokes`
// ({ id of the copied team: n }) replaces what a team gets.
export async function addRoundStatements(db, { source, rootId, id, slug, name, date, round, status = 'draft', event = {}, holes = null, strokes = {}, newId, newToken, createdAt }) {
  const [oldHoles, sponsors, teams] = await Promise.all([
    'SELECT * FROM event_holes WHERE event_id = ? ORDER BY hole_number',
    'SELECT * FROM sponsors WHERE event_id = ?',
    'SELECT * FROM teams WHERE event_id = ? ORDER BY created_at, rowid',
  ].map(async (sql) => (await db.prepare(sql).bind(source.id).all()).results || []));
  // Who plays with whom comes along under the new round's own ids (FAIR-79).
  const ids = Object.fromEntries(teams.map((t) => [t.id, newId('tm_')]));
  const eventRow = {
    ...eventRowForRound(source, { id, slug, name, date, round, scorerToken: newToken(32), createdAt }),
    parent_event_id: rootId, status, ...event,
  };
  if (/"partners"/.test(eventRow.bet_config_json || '')) eventRow.bet_config_json = copySides(eventRow.bet_config_json, ids);
  const put = (table, row) => { const q = insertSql(table, row); return db.prepare(q.sql).bind(...q.values); };
  const start = Date.parse(createdAt);
  return {
    eventRow,
    teams: teams.length,
    statements: [
      put('events', eventRow),
      ...(holes || oldHoles).map((h) => put('event_holes', { ...h, id: newId('eh_'), event_id: id })),
      ...sponsors.map((s) => put('sponsors', { ...s, id: newId('spn_'), event_id: id })),
      // Keep the team order of the round it copies. A starting hole the new
      // card doesn't have goes back to the first tee.
      ...teams.map((t, i) => {
        const row = teamRowForRound(t, { id: ids[t.id], eventId: id, token: newToken(32), createdAt: new Date(start + i).toISOString() });
        if (holes && Number(row.starting_hole) > holes.length) row.starting_hole = null;
        if (Object.hasOwn(strokes, t.id)) row.handicap_strokes = strokes[t.id];
        return put('teams', row);
      }),
    ],
  };
}
