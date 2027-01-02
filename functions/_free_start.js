// Self-serve Free group rounds (no login, no email, no help needed).
//
// Two to four friends start a round from the home page (FL-68). We make a Group Free
// organization with season tracking on, a course with their pars, a live
// single-scorer event and one entry per player, then hand back the match
// scorer link. That link is their only key, exactly like the scorer links
// an organizer shares; nothing here touches the signed-in areas.
//
// From the scorer link a Free group can also start a draft round, finish a
// round (so it counts in the season table) and start the next round with
// the same players. Every public write is rate limited in rate_limits.

import { newId, newToken, now } from './_shared.js';
import { defaultSeason, normalizeName, GROUP_PLANS } from './_season.js';
import { shortName } from './_names.js';
import { NOT_PRIVATE } from './_courses.js';
import { setSkinsCarryover } from './_game_scoring.js';
import { setSides, sidesFromNames } from './_partners.js';

// A plain par-72 card (and its front nine for 9 holes) when they don't
// enter their own pars.
export const STANDARD_PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];

export const FREE_GAMES = ['match_play', 'stroke_play'];

// FL-68: most buddy groups are four, so Free takes up to four players.
export const FREE_MAX_PLAYERS = GROUP_PLANS.group_free.players;
export const MAX_STROKES = 36;

// "Mike & Dave", "Mike, Dave & Tom". FL-114: it's a name we make up and show
// on public pages, so a last name goes in as its first letter ("Mike J.").
export function defaultGroupName(full) {
  const players = full.map(shortName);
  if (players.length > 4) return `${players[0]}\u2019s group`;
  if (players.length <= 2) return players.join(' & ');
  return `${players.slice(0, -1).join(', ')} & ${players[players.length - 1]}`;
}

// One line of plain text: no control characters, single spaces, capped.
export function cleanText(v, max) {
  return String(v ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();
}

// FL-76: the most names any start form may send (Trip pass), and the team
// sizes a Trip pass start may pick.
export const MAX_START_PLAYERS = 24;
export const TRIP_TEAM_SIZES = [2, 3, 4];

// The names on a start form: a players[] list (FL-76), or the older
// player1..playerN boxes (pages loaded before FL-76). Blank boxes are skipped.
function startNames(body) {
  if (Array.isArray(body.players)) return body.players.slice(0, MAX_START_PLAYERS + 1).map((v) => cleanText(v, 40));
  const out = [];
  for (let i = 1; i <= MAX_START_PLAYERS + 1; i++) out.push(cleanText(body[`player${i}`], 40));
  return out;
}

// Validates the start form. Returns { error } or the clean values.
// FL-76: maxPlayers and planName come from the plan the server picked (the
// held lead's plan, else Free), never from the request. allowTeams lets a
// Trip pass split its players into scramble teams (team_size 2 to 4).
export function cleanStart(body, { maxPlayers = FREE_MAX_PLAYERS, planName = null, allowTeams = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Invalid request' };
  const names = startNames(body);
  const p1 = names[0] || '';
  const p2 = names[1] || '';
  if (!p1 || !p2) return { error: 'Add both players\u2019 names' };
  if (normalizeName(p1) === normalizeName(p2)) return { error: 'The two players need different names' };
  // Free takes up to 4 players (FL-68); a held paid plan takes its own cap
  // (FL-76). Players 3 and up are optional; every name must be different.
  const players = [p1, p2], places = [0, 1]; // places: where each name stood on the form
  for (const [i, v] of names.entries()) {
    if (i < 2 || !v) continue;
    if (players.length >= maxPlayers) {
      return { error: planName ? `Your ${planName} covers up to ${maxPlayers} players` : `Free covers up to ${maxPlayers} players` };
    }
    if (players.some((x) => normalizeName(x) === normalizeName(v))) return { error: 'Each player needs a different name' };
    players.push(v); places.push(i);
  }

  // FL-76: Trip pass scramble teams, made in the order the names were typed.
  let teamSize = 1;
  let entries = null;
  if (allowTeams && body.team_size != null && body.team_size !== '' && Number(body.team_size) !== 1) {
    teamSize = Number(body.team_size);
    if (!TRIP_TEAM_SIZES.includes(teamSize)) return { error: 'Teams can be 2, 3 or 4 players' };
    if (players.length < teamSize * 2) return { error: `Teams of ${teamSize} need at least ${teamSize * 2} players` };
    if (players.length % teamSize === 1) return { error: `With teams of ${teamSize}, the last team would have one player. Add a player or pick another team size.` };
    entries = [];
    for (let i = 0; i < players.length; i += teamSize) {
      entries.push({ team_name: `Team ${entries.length + 1}`, players: players.slice(i, i + teamSize), handicap_strokes: 0 });
    }
  }

  const holes = Number(body.holes) === 9 ? 9 : 18;
  let pars = STANDARD_PARS.slice(0, holes);
  if (body.pars != null) {
    if (!Array.isArray(body.pars) || body.pars.length !== holes) return { error: `Give a par for each of the ${holes} holes` };
    const n = body.pars.map((x) => Number(x));
    if (!n.every((x) => Number.isInteger(x) && x >= 3 && x <= 6)) return { error: 'Each par must be 3, 4, 5 or 6' };
    pars = n;
  }

  // FL-72: optional strokes for net. One player gets N strokes (0-36);
  // strokes_to is that player's place on the form (1 to 4).
  const handicaps = players.map(() => 0);
  const count = body.strokes_count == null || body.strokes_count === '' ? 0 : Number(body.strokes_count);
  if (!Number.isInteger(count) || count < 0 || count > MAX_STROKES) return { error: `Strokes must be a whole number from 0 to ${MAX_STROKES}` };
  if (count > 0 && entries) return { error: 'Strokes aren\u2019t available for teams here. Set them once you sign in as the organizer.' };
  if (count > 0) {
    const to = Number(body.strokes_to);
    if (!Number.isInteger(to) || to < 1 || to > players.length) return { error: 'Pick who gets the strokes' };
    handicaps[to - 1] = count;
  }
  // FAIR-79: with sides everybody has a strokes box: a list as long as the names.
  if (Array.isArray(body.strokes) && !entries) {
    for (const [k, i] of places.entries()) {
      const n = body.strokes[i] == null || body.strokes[i] === '' ? 0 : Number(body.strokes[i]);
      if (!Number.isInteger(n) || n < 0 || n > MAX_STROKES) return { error: `Strokes must be a whole number from 0 to ${MAX_STROKES}` };
      handicaps[k] = n;
    }
  }
  // FL-72: a saved course (picked from our own list). The server reads its
  // pars; anything the phone sent for pars is ignored then.
  const courseId = typeof body.course_id === 'string' && /^crs_[A-Za-z0-9_-]{4,40}$/.test(body.course_id) ? body.course_id : null;

  // FL-76: match play is for up to 4 entries; a bigger group (or Trip pass
  // teams) plays stroke play.
  const many = (entries ? entries.length : players.length) > 4;
  const game = entries || many ? 'stroke_play' : FREE_GAMES.includes(body.game) ? body.game : 'match_play';
  const games = body.skins ? [game, 'skins'] : [game];
  // FL-26: ties carry over unless they untick it. Only a plain false turns
  // it off; anything else keeps today's rule.
  const skinsCarryover = !(body.skins && body.skins_carryover === false);

  const between = sidesFromNames(body.sides, players, games, { same: (a, b) => normalizeName(a) === normalizeName(b), sizes: entries ? [teamSize] : [], switching: body.switching === true });
  if (between.error) return { error: between.error };

  return {
    players,
    sides: between.sides, switching: !!between.sides && body.switching === true,
    handicaps,
    courseId,
    holes,
    pars,
    games,
    skinsCarryover,
    teamSize,
    entries,
    group: cleanText(body.group, 60) || cleanText(defaultGroupName(players), 60),
    course: cleanText(body.course, 80) || 'Our course',
    courseTyped: !!cleanText(body.course, 80),
  };
}

// Today's date in Central time, YYYY-MM-DD (the date the round counts on).
export function todayCT(at = new Date()) {
  return new Date(at.getTime() - 6 * 3600 * 1000).toISOString().slice(0, 10);
}

function prettyDate(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[m - 1]} ${d}`;
}

// Random, hard-to-guess org slug, so nobody can walk the list of groups.
export function groupSlug() {
  return 'g-' + newToken(10).toLowerCase();
}

// Makes a live round in an existing org. `pars` is one par per hole.
// `entries` is one scorecard entry each: { team_name, players, handicap_strokes }.
// Group plans (Free, Foursome, Crew, League) use this for every new round.
// skinsCarryover false stores the no-carry rule (FL-26); true stores nothing.
// sides (FAIR-79): who plays with whom, as places in entries: [[0, 1], [2, 3]].
// switching: the partners switch, and these start together.
// tally (FL-21): { values, unit } copied from a rematch's source round.
// before: statements that go in along with the round, all or nothing.
export async function createGroupRound(db, { orgId, courseId, entries, holes, pars, games, skinsCarryover = true, tally = null, hcpIndex = null, teamSize = 1, sides = null, switching = false, before = [] }) {
  const date = todayCT();
  const base = `round-${date}`;
  const taken = await db.prepare(
    "SELECT slug FROM events WHERE org_id = ? AND (slug = ? OR slug LIKE ?)"
  ).bind(orgId, base, `${base}-%`).all();
  const used = new Set((taken.results || []).map((r) => r.slug));
  let slug = base;
  for (let i = 2; used.has(slug); i++) slug = `${base}-${i}`;
  const name = used.size ? `Round ${used.size + 1} on ${prettyDate(date)}` : `Round on ${prettyDate(date)}`;

  const eventId = newId('evt_');
  const scorerToken = newToken(32);
  const stamp = now();
  const stmts = [
    db.prepare(
      `INSERT INTO events (
         id, org_id, course_id, slug, name, date, holes, leaderboard_visible, status, created_at,
         event_type, enabled_games_json, scorer_token, scoring_mode, token_policy, team_size, start_type
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'live', ?, 'weekly_match', ?, ?, 'single', 'never', ?, 'standard')`
    ).bind(eventId, orgId, courseId, slug, name, date, holes, stamp, JSON.stringify(games), scorerToken, Number.isInteger(teamSize) && teamSize >= 1 && teamSize <= 4 ? teamSize : 1),
  ];
  const ids = entries.map(() => newId('team_'));
  const cfg = JSON.parse(setSides(setSkinsCarryover(null, skinsCarryover === false ? false : true), sides && sides.map((s) => s.map((i) => ids[i])), switching));
  if (tally && tally.values && typeof tally.values === 'object' && Object.keys(tally.values).length) {
    cfg.values = tally.values;
    if (tally.unit) cfg.unit = tally.unit;
  }
  if (Object.keys(cfg).length) {
    stmts.push(db.prepare('UPDATE events SET bet_config_json = ? WHERE id = ?')
      .bind(JSON.stringify(cfg), eventId));
  }
  pars.slice(0, holes).forEach((par, i) => {
    const si = Array.isArray(hcpIndex) && Number.isInteger(hcpIndex[i]) ? hcpIndex[i] : null;
    stmts.push(db.prepare(
      'INSERT INTO event_holes (id, event_id, hole_number, par, hcp_index) VALUES (?, ?, ?, ?, ?)'
    ).bind(newId('eh_'), eventId, i + 1, par, si));
  });
  // FL-72: strokes given at the start turn net scoring on. A plus handicap
  // (a player who gives strokes back) counts too.
  if (entries.some((e) => Number(e.handicap_strokes))) {
    stmts.push(db.prepare('UPDATE events SET use_handicaps = 1 WHERE id = ?').bind(eventId));
  }
  entries.forEach((e, i) => {
    const hcp = Number.isInteger(Number(e.handicap_strokes)) ? Number(e.handicap_strokes) : 0;
    stmts.push(db.prepare(
      'INSERT INTO teams (id, event_id, team_name, players_json, handicap_strokes, access_token, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).bind(ids[i], eventId, e.team_name, JSON.stringify(e.players), hcp, newToken(32), stamp));
  });
  await db.batch([...before, ...stmts]);
  return { eventId, slug, scorerToken };
}

// The Free start (2 to 4 players): one entry per name.
export async function createRound(db, { orgId, courseId, players, holes, pars, games, skinsCarryover = true, handicaps = null, hcpIndex = null, sides = null, switching = false, before = [] }) {
  const entries = players.map((p, i) => ({ team_name: p, players: [p], handicap_strokes: Number(handicaps?.[i]) || 0 }));
  return createGroupRound(db, { orgId, courseId, entries, holes, pars, games, skinsCarryover, hcpIndex, sides, switching, before });
}

// Turns a finished round's teams into entries for the next round: same
// names, same players, same handicap strokes. Plain text, capped.
export function rematchEntries(teams) {
  const out = [];
  for (const t of teams || []) {
    let list = [];
    try { list = JSON.parse(t.players_json || '[]'); } catch { list = []; }
    if (!Array.isArray(list)) list = [];
    const players = list
      .map((p) => cleanText(typeof p === 'string' ? p : p?.name, 40))
      .filter(Boolean);
    const teamName = cleanText(t.team_name, 60) || players[0];
    if (!teamName) continue;
    out.push({ team_name: teamName, players: players.length ? players : [teamName], handicap_strokes: Number(t.handicap_strokes) || 0 });
  }
  return out;
}

// Makes the group (org, course, season) and its first live round, all of it or
// nothing, so a group is never left without its round.
// FL-70: held is { plan, until, leadId, tokenHash } for a paid group that starts
// before its invoice; it is made on that plan (never group_free) and held until
// then. FL-102: its one-time link is used up in the same step. A link that is
// used already leaves the name empty, which the database refuses, and then
// nothing is made.
// orgId and codeHash follow from the phone's key (functions/_once.js). The
// database refuses an id it already has: the same press made this group before.
export async function createFreeGroup(db, start, held = null, { orgId = newId('org_'), codeHash = null } = {}) {
  const courseId = newId('crs_');
  const slug = groupSlug();
  const season = defaultSeason();
  const before = [
    ...(held ? [
      db.prepare(
        `INSERT INTO organizations (id, slug, name, created_at, group_plan, season_tracking, plan_pending, plan_hold_until, access_code_hash)
         VALUES (?, ?, CASE WHEN EXISTS (SELECT 1 FROM leads WHERE id = ? AND start_token_hash = ? AND org_id IS NULL) THEN ? END, ?, ?, ?, ?, ?, ?)`
      ).bind(orgId, slug, held.leadId, held.tokenHash, start.group, now(), held.plan, held.plan === 'trip' ? 0 : 1, held.plan, held.until, codeHash),
      db.prepare('UPDATE leads SET start_token_hash = NULL, org_id = ? WHERE id = ?').bind(orgId, held.leadId),
    ] : [
      db.prepare(
        "INSERT INTO organizations (id, slug, name, created_at, group_plan, season_tracking, access_code_hash) VALUES (?, ?, ?, ?, 'group_free', 1, ?)"
      ).bind(orgId, slug, start.group, now(), codeHash),
    ]),
    db.prepare('INSERT INTO courses (id, org_id, name) VALUES (?, ?, ?)').bind(courseId, orgId, start.course),
    db.prepare('INSERT INTO seasons (id, org_id, name, starts_on, ends_on) VALUES (?, ?, ?, ?, ?)')
      .bind(newId('sea_'), orgId, season.name, season.starts_on, season.ends_on),
  ];
  start.pars.forEach((par, i) => {
    const si = Array.isArray(start.hcpIndex) && Number.isInteger(start.hcpIndex[i]) ? start.hcpIndex[i] : null;
    before.push(db.prepare('INSERT INTO course_holes (id, course_id, hole_number, par, hcp_index) VALUES (?, ?, ?, ?, ?)')
      .bind(newId('ch_'), courseId, i + 1, par, si));
  });
  // FL-76: Trip pass teams start as one entry per team.
  const round = Array.isArray(start.entries) && start.entries.length
    ? await createGroupRound(db, { orgId, courseId, entries: start.entries, holes: start.holes, pars: start.pars, games: start.games, skinsCarryover: start.skinsCarryover, hcpIndex: start.hcpIndex, teamSize: start.teamSize, before })
    : await createRound(db, { orgId, courseId, players: start.players, holes: start.holes, pars: start.pars, games: start.games, skinsCarryover: start.skinsCarryover, handicaps: start.handicaps, hcpIndex: start.hcpIndex, sides: start.sides, switching: start.switching, before });
  return { orgId, orgSlug: slug, ...round };
}

export function roundLinks(orgSlug, eventSlug, scorerToken) {
  return {
    scorer_url: `/match/${scorerToken}`,
    leaderboard_url: `/o/${orgSlug}/e/${eventSlug}`,
    season_url: `/o/${orgSlug}/season`,
  };
}

// ── FL-72: saved courses for Free starts ─────────────────────────────
// Only courses an organizer saved (never one a Free group typed, which can
// be a private name) with a full card. Our own table only: a public route
// never calls the course data services (their key and daily cap are the
// admin's).
const SAVED_COURSE_SQL = `
  SELECT c.id, c.name, c.city, c.state
    FROM courses c JOIN organizations o ON o.id = c.org_id
   WHERE COALESCE(o.group_plan, '') NOT IN ('group_free', 'foursome', 'crew', 'league', 'trip')
     AND ${NOT_PRIVATE}`;
// Review (Dec 21): organizer (outing/course) courses only (the list is
// GROUP_PLAN_IDS; tests/free-round-extras checks they match). Group plans,
// including self-serve held and Trip pass groups, type their own course
// names, which must not show up in another group's public search.

export function cleanCourseQuery(q) {
  const s = cleanText(q, 60).replace(/[%_\\]/g, ' ').trim();
  return s.length >= 3 ? s : null;
}

// Part of a name, upper or lower case. Not LIKE: the database refuses a LIKE
// pattern over 50 bytes with an error.
export async function searchSavedCourses(db, q, limit = 10) {
  const term = cleanCourseQuery(q);
  if (!term) return [];
  const { results } = await db.prepare(
    `${SAVED_COURSE_SQL} AND instr(lower(c.name), lower(?)) > 0
       AND (SELECT COUNT(*) FROM course_holes h WHERE h.course_id = c.id) IN (9, 18)
     ORDER BY c.name LIMIT ?`
  ).bind(term, Math.min(10, limit)).all();
  const out = [];
  for (const c of results || []) {
    const card = await savedCourseCard(db, c.id);
    if (card) out.push({ id: c.id, name: c.name, city: c.city || null, state: c.state || null, holes: card.pars.length, par: card.pars.reduce((a, b) => a + b, 0) });
  }
  return out;
}

// { name, pars, hcp } for a saved course, or null.
export async function savedCourseCard(db, courseId) {
  if (!courseId) return null;
  const c = await db.prepare(`${SAVED_COURSE_SQL} AND c.id = ?`).bind(courseId).first();
  if (!c) return null;
  const { results } = await db.prepare('SELECT hole_number, par, hcp_index FROM course_holes WHERE course_id = ? ORDER BY hole_number').bind(courseId).all();
  const rows = results || [];
  if (rows.length !== 9 && rows.length !== 18) return null;
  if (!rows.every((h, i) => h.hole_number === i + 1 && Number.isInteger(h.par) && h.par >= 3 && h.par <= 6)) return null;
  const hcp = rows.map((h) => (Number.isInteger(h.hcp_index) ? h.hcp_index : null));
  return { name: c.name, pars: rows.map((h) => h.par), hcp: hcp.every((x) => x != null) ? hcp : null };
}

// Puts a saved course's card on a clean start (from cleanStart).
export function applySavedCourse(start, card) {
  if (!card) return { error: 'That course isn\u2019t on our list anymore. Pick another or use the standard card.' };
  const holes = Math.min(start.holes, card.pars.length);
  // Strokes by hole handicap only when the card has a full, distinct set
  // for the holes played; otherwise in the default order (_strokes.js).
  let hcp = card.hcp ? card.hcp.slice(0, holes) : null;
  if (hcp && new Set(hcp).size !== hcp.length) hcp = null;
  return { ...start, holes, pars: card.pars.slice(0, holes), hcpIndex: hcp, course: start.courseTyped ? start.course : card.name };
}
