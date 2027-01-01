// FL-101: a golf group's own page. Whoever holds the group's main scorecard
// link (or its code, which leads to that link) sees the round that's on, the
// rounds before it and the season, and starts the next round with whoever is
// here today. Playing-group links (FL-50) never get this far.
import { json, err, newId } from './_shared.js';
import { hit } from './_rate_limit.js';
import { logAudit } from './_audit.js';
import { cleanText, createGroupRound, rematchEntries, roundLinks, todayCT, STANDARD_PARS, MAX_STROKES } from './_free_start.js';
import { safeJsonArray, safeJsonObj, readSkinsCarryover } from './_game_scoring.js';
import { tallyGames, cleanValues, cleanUnit } from './_settle.js';
import { isSwitching, sameSides, sidesAsNames, sidesFromNames } from './_partners.js';
import { planInfo, sidesDenyBody, featureNote, playersDenyBody, countPlayers, checkFormat, checkPrivateGames, rematchAllowed } from './_plan_limits.js';
import { normalizeGames } from './_format_registry.js';
import { GAME_GUIDE, GAME_SIDES, guideKeyForGame, isPrivateGame } from './_game_guide.js';
import { loadCompletedRounds, seasonView, parseAliases, normalizeName } from './_season.js';
import { orgLeagueIds, copyEventLeague } from './_leagues.js';
import { FIELD_GAMES, autoGroups, replaceStatements } from './_play_groups.js';
import { playGroupsReady } from './_scorer.js';
import { cleanDayCourse } from './_trip.js';
import { isEventTokenExpired } from './_tokens.js';
import { freeStatus, holdUntil } from './_free_retention.js';

const NOT_OWNER = { access: { owner: false } }; // a scorecard link is never the owner
const RECENT = 12; // rounds looked at for regulars
const DAY_ROUNDS = 6; // same as a rematch

// A round started by mistake (the wrong game) never gets a score, and its card
// can't finish it. Left alone it would be "on now" for good, and next week's
// scores would go into it. So a round nobody scored on:
// - steps aside once somebody on it has finished a round made later. The page
//   still lists it, lower down: it may be Saturday's, set up on Thursday. One with
//   its day still to come stays "up next".
// - is gone once its day is over and somebody on it has scored on a round made
//   later, or after two weeks.
// The other four's round stays where it is. The same goes for one the organizer
// set up and never opened. Nothing is written: its own card still opens, and
// one score puts it back. A trip's day waits: a rained out day is played later.
const DAY = 86400000;
const WAITS_DAYS = 14;
const dayOf = (r) => (r.date ? String(r.date).slice(0, 10) : r.status === 'live' && r.created_at ? todayCT(new Date(r.created_at)) : null);
export async function markStray(db, rounds, at = Date.now()) {
  const empty = rounds.filter((r) => (r.status === 'draft' || r.status === 'live') && !r.scored);
  if (!empty.length) return rounds;
  const played = rounds.filter((r) => r.scored);
  const ids = [...empty, ...played].map((r) => r.id);
  const { results } = await db.prepare(`SELECT event_id, team_name, players_json FROM teams WHERE event_id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all();
  const who = new Map(ids.map((id) => [id, new Set()]));
  for (const t of results || []) for (const e of rematchEntries([t])) for (const x of [e.team_name, ...e.players]) who.get(t.event_id).add(normalizeName(x));
  const later = (r) => played.filter((p) => String(p.created_at) > String(r.created_at) && [...who.get(p.id)].some((x) => who.get(r.id).has(x)));
  const over = (r) => dayOf(r) && dayOf(r) < todayCT(new Date(at)) && at - Date.parse(r.created_at) > DAY;
  const gone = new Set(empty.filter((r) => over(r) && (dayOf(r) <= todayCT(new Date(at - WAITS_DAYS * DAY)) || later(r).length)).map((r) => r.id));
  const aside = new Set(empty.filter((r) => !gone.has(r.id) && dayOf(r) && dayOf(r) <= todayCT(new Date(at)) && later(r).some((p) => p.status === 'completed')).map((r) => r.id));
  return rounds.map((r) => ({ ...r, gone: gone.has(r.id), aside: aside.has(r.id) }));
}
const idle = (r) => r.gone || (r.status === 'completed' && !r.scored); // taken off, or its day went by

// Is there a score on this round? Best ball: one player's score is one too,
// long before the team has a full score. For a query on events.
export const HAS_SCORE = `(EXISTS (SELECT 1 FROM teams t JOIN hole_scores hs ON hs.team_id = t.id WHERE t.event_id = events.id)
  OR EXISTS (SELECT 1 FROM teams t JOIN player_hole_scores ps ON ps.team_id = t.id WHERE t.event_id = events.id))`;

// The group's rounds, the one to open first at the top: live, then waiting,
// then the newest finished one, and rounds that were never played last.
// /login opens the same one. Each carries scored, gone and aside.
export async function groupRounds(db, orgId, plan, limit = 60) {
  const { results } = await db.prepare(
    `SELECT *, ${HAS_SCORE} AS scored
       FROM events WHERE org_id = ? AND scorer_token IS NOT NULL
      ORDER BY CASE status WHEN 'live' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END, created_at DESC LIMIT ?`
  ).bind(orgId, limit).all();
  let rounds = (results || []).map((r) => ({ ...r, scored: !!r.scored, gone: false, aside: false }));
  if (!plan.trip) rounds = await markStray(db, rounds);
  rounds = [...rounds.filter((r) => !idle(r) && !r.aside), ...rounds.filter((r) => r.aside), ...rounds.filter(idle)];
  // FL-86: days added ahead of time open in playing order.
  if (plan.trip) rounds.sort((a, b) => (a.status === 'draft' && b.status === 'draft' ? (a.round_number || 1) - (b.round_number || 1) : 0));
  if (plan.id !== 'group_free') return rounds;
  const keep = []; // FL-19: a Free round past its 72 hours is gone
  for (const r of rounds) {
    let st = { free: false };
    try { st = await freeStatus(db, r); } catch { st = { free: false }; }
    if (!(st.free && st.expired)) keep.push(r);
  }
  return keep;
}

// FL-101: rounds an organizer runs with team links have no group card, so the
// group's code can't open or start one: the organizer has today's links.
export const organizerRuns = async (db, orgId) => !!(await db.prepare('SELECT 1 AS yes FROM events WHERE org_id = ? LIMIT 1').bind(orgId).first());

// The organizer can end a round's links; those open nothing any more.
export const opens = (r) => !isEventTokenExpired(r);

const marks = (list) => list.map(() => '?').join(',');
const newestFirst = (rounds) => [...rounds].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
// What the next round is filled in from: the last one that counts first.
const latest = (rounds) => { const all = newestFirst(rounds); return [...all.filter((r) => !idle(r)), ...all.filter(idle)]; };

// Who plays in this group: everyone on its last rounds, the latest line-up
// first and marked as here.
export async function groupPeople(db, rounds) {
  const recent = latest(rounds).slice(0, RECENT);
  if (!recent.length) return [];
  const { results } = await db.prepare(
    `SELECT event_id, team_name, players_json, handicap_strokes FROM teams WHERE event_id IN (${marks(recent)}) ORDER BY created_at, team_name`
  ).bind(...recent.map((r) => r.id)).all();
  const last = recent.find((r) => (results || []).some((t) => t.event_id === r.id));
  const out = []; const seen = new Set();
  for (const r of recent) {
    for (const e of rematchEntries((results || []).filter((t) => t.event_id === r.id))) {
      const key = normalizeName(e.team_name);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ name: e.team_name, players: e.players, strokes: e.handicap_strokes, holes: Number(r.holes) || 18, here: r === last });
    }
  }
  return out;
}

async function cards(db, courseIds) {
  const ids = [...new Set(courseIds.filter(Boolean))].slice(0, 50);
  if (!ids.length) return new Map();
  const [{ results: names }, { results: holes }] = await Promise.all([
    db.prepare(`SELECT id, name FROM courses WHERE id IN (${marks(ids)})`).bind(...ids).all(),
    db.prepare(`SELECT course_id, hole_number, par, hcp_index FROM course_holes WHERE course_id IN (${marks(ids)}) ORDER BY hole_number`).bind(...ids).all(),
  ]);
  return new Map((names || []).map((c) => [c.id, { id: c.id, name: c.name, holes: (holes || []).filter((h) => h.course_id === c.id) }]));
}

const validCard = (holes) => (holes.length === 9 || holes.length === 18) && holes.every((h, i) => h.hole_number === i + 1 && h.par >= 3 && h.par <= 6);
const mayStart = (plan, held) => !plan.trip && rematchAllowed(plan, held);

// Everything the group's page shows. mine: the round whose link opened it.
export async function groupHome(db, org, mine = null) {
  const plan = planInfo(org.group_plan);
  const rounds = await groupRounds(db, org.id, plan);
  const held = plan.id === 'group_free' ? await holdUntil(db, org.id).catch(() => null) : null;
  const courses = await cards(db, rounds.map((r) => r.course_id));
  const link = (r) => roundLinks(org.slug, r.slug, r.scorer_token);

  // Every round that's on, or else the next one waiting. The round this phone
  // came from is first: with two fours out, "Keep scoring" must never open the
  // other group's card.
  const live = rounds.filter((r) => r.status === 'live' && !r.gone && !r.aside && opens(r));
  const waiting = rounds.filter((r) => r.status === 'draft' && !r.gone && !r.aside && opens(r));
  const own = (list) => [...list.filter((r) => r.id === mine), ...list.filter((r) => r.id !== mine)];
  const open = live.length ? own(live) : (plan.trip ? waiting : own(waiting)).slice(0, 1);
  const aside = rounds.filter((r) => r.aside && opens(r));
  const shown = []; const all = [...open, ...aside];
  for (let i = 0; i < all.length; i += 50) {
    const some = all.slice(i, i + 50); const ids = some.map((r) => r.id);
    const [{ results: teams }, { results: scores }, { results: holes }] = await Promise.all([
      db.prepare(`SELECT id, event_id, team_name, handicap_strokes FROM teams WHERE event_id IN (${marks(ids)}) ORDER BY team_name`).bind(...ids).all(),
      db.prepare(`SELECT hs.team_id, hs.hole_number, hs.strokes FROM hole_scores hs JOIN teams t ON t.id = hs.team_id WHERE t.event_id IN (${marks(ids)})`).bind(...ids).all(),
      db.prepare(`SELECT event_id, hole_number, par FROM event_holes WHERE event_id IN (${marks(ids)})`).bind(...ids).all(),
    ]);
    const scored = new Map((teams || []).map((t) => [t.id, {}]));
    for (const s of scores || []) scored.get(s.team_id)[s.hole_number] = s.strokes;
    shown.push(...some.map((r) => ({
      name: r.name, date: r.date, status: r.status, scored: r.scored, holes: r.holes, day: plan.trip ? r.round_number || 1 : null,
      course: courses.get(r.course_id)?.name || null, games: safeJsonArray(r.enabled_games_json, ['stroke_play']),
      pars: Object.fromEntries((holes || []).filter((h) => h.event_id === r.id).map((h) => [h.hole_number, h.par])),
      teams: (teams || []).filter((t) => t.event_id === r.id).map((t) => ({ name: t.team_name, strokes: Number(t.handicap_strokes) || 0, scores: scored.get(t.id) })),
      ...link(r),
    })));
  }

  const on = shown.slice(0, open.length);

  // Finished rounds with who won, and the season so far.
  const bySlug = new Map(rounds.map((r) => [r.slug, r]));
  let past = []; let season = null;
  const bundles = (await loadCompletedRounds(db, org.id, parseAliases(org.player_aliases_json))).filter((b) => plan.id !== 'group_free' || bySlug.has(b.event.slug));
  past = seasonView(bundles, {}).rounds.map((r) => ({
    slug: r.slug, name: r.name, date: r.date, course: courses.get(bySlug.get(r.slug)?.course_id)?.name || null,
    winners: r.entries.filter((e) => e.pos === 1 && !e.no_place).map((e) => e.team_name), field: r.field, ...(r.unit === 'matches' ? { matches: true } : {}),
    results_url: `/o/${org.slug}/e/${r.slug}/results`,
  }));
  if (Number(org.season_tracking) === 1 && !plan.trip) {
    const { results: seasons } = await db.prepare(
      'SELECT * FROM seasons WHERE org_id = ? AND is_public = 1 ORDER BY COALESCE(starts_on, created_at) DESC'
    ).bind(org.id).all();
    const leagueIds = await orgLeagueIds(db, org.id);
    const s = (seasons || []).find((x) => Number(x.picked_only) !== 1) || (seasons || [])[0];
    if (s) season = { name: s.name, url: `/o/${org.slug}/season`, top: seasonView(bundles, s, { leagueIds }).standings.slice(0, 3).map((p) => ({ name: p.name, points: p.points })) };
  }

  // What "start a round" is filled in with.
  let start = null;
  if (mayStart(plan, held)) {
    const people = await groupPeople(db, rounds);
    const last = latest(rounds)[0] || null;
    const games = last ? safeJsonArray(last.enabled_games_json, ['stroke_play']) : ['stroke_play'];
    const { results: lastTeams } = last ? await db.prepare('SELECT id, team_name FROM teams WHERE event_id = ?').bind(last.id).all() : { results: [] };
    start = {
      people, games: games.some(isPrivateGame) ? ['stroke_play'] : games,
      skins_carryover: last ? readSkinsCarryover(last) : true,
      sides: last && !games.some(isPrivateGame) && !sidesDenyBody(plan, games) ? sidesAsNames(last, lastTeams || []) : null, // FAIR-79: who played with whom last time
      switching: !!last && isSwitching(last), may_switch: !sidesDenyBody(plan, ['match_play'], true),
      side_games: ['match_play', 'nassau'].filter((g) => !sidesDenyBody(plan, [g])),
      course_id: courses.has(last?.course_id) ? last.course_id : null, holes: last?.holes === 9 ? 9 : 18,
      courses: [...courses.values()].filter((c) => validCard(c.holes)).map((c) => ({ id: c.id, name: c.name, holes: c.holes.length, par: c.holes.reduce((n, h) => n + h.par, 0) })),
      max_players: plan.players, groups: !!plan.features.play_groups,
    };
  }

  return {
    group: { slug: org.slug, name: org.name },
    plan: { id: plan.id, name: plan.name, players: plan.players, trip: !!plan.trip },
    today: todayCT(), on, aside: shown.slice(open.length), past, season, start, free_held_until: held || null,
    key: on[0]?.scorer_url || (rounds.find(opens) ? `/match/${rounds.find(opens).scorer_token}` : null),
  };
}

// The names on the start form: [{ error }] or { entries }.
export function cleanPeople(list, known, max) {
  if (!Array.isArray(list)) return { error: 'Pick who\u2019s here' };
  const byName = new Map(known.map((p) => [normalizeName(p.name), p]));
  const entries = []; const seen = new Set();
  for (const raw of list.slice(0, 200)) {
    const item = typeof raw === 'string' ? { name: raw } : raw && typeof raw === 'object' ? raw : {};
    const name = cleanText(item.name, 60);
    if (!name) continue;
    const key = normalizeName(name);
    if (seen.has(key)) return { error: `${name} is on the list twice. Each player needs a different name.` };
    seen.add(key);
    const p = byName.get(key);
    const strokes = item.strokes == null || item.strokes === '' ? Number(p?.strokes) || 0 : Number(item.strokes);
    if (!Number.isInteger(strokes) || strokes < -10 || strokes > Math.max(MAX_STROKES, 54)) return { error: `${name}: strokes must be a whole number.` };
    entries.push({ team_name: p?.name || name, players: p?.players || [name], handicap_strokes: strokes });
  }
  if (entries.length < 2) return { error: 'Pick at least two players.' };
  if (max != null && countPlayers(entries.map((e) => ({ team_name: e.team_name, players_json: JSON.stringify(e.players) }))) > max) return { over: true };
  return { entries };
}

// The games picked: a list the group card can score with this many entries.
export function cleanGames(input, n) {
  const g = normalizeGames(input);
  if (g.error) return { error: 'Pick stroke play or match play, not both.' };
  const mains = g.games.filter((x) => ['stroke_play', 'match_play', 'stableford'].includes(x));
  if (mains.length > 1) return { error: 'Pick one main game: stroke play, match play or Stableford.' };
  for (const id of g.games) {
    const rule = GAME_SIDES[id];
    if (rule && n < rule.min) return { error: `${GAME_GUIDE[guideKeyForGame(id)]?.title || id} needs at least ${rule.min} players. You have ${n}.` };
  }
  // Only side games is fine: the game they play decides the round (mainBoard
  // in _round_results.js), not strokes nobody was playing for (FL-108).
  return { games: g.games };
}

function tallyFor(source, games, sided) {
  const cfg = safeJsonObj(source?.bet_config_json, {});
  const kept = Object.fromEntries(Object.entries(cfg.values || {}).filter(([k]) => tallyGames(games, sided).includes(k)));
  const v = cleanValues(kept, games, sided); const u = cleanUnit(cfg.unit);
  return v.ok && Object.keys(v.values).length ? { values: v.values, unit: u.ok ? u.unit : null } : null;
}

export const hasGroups = async (db, eventId) => await playGroupsReady(db) && !!(await db.prepare('SELECT 1 AS yes FROM play_groups WHERE event_id = ? LIMIT 1').bind(eventId).first());

// Tapped twice, or the answer never reached the phone on the first tee: the
// round just made just like this is the one they want. Something put right
// (another game, nine holes, a name) is a new round. A rematch asks it too.
export async function justMade(db, orgId, { entries, games, courseId, pars, ties, split, sides = null, switching = false }) {
  const newest = await db.prepare('SELECT * FROM events WHERE org_id = ? AND scorer_token IS NOT NULL ORDER BY created_at DESC LIMIT 1').bind(orgId).first();
  if (newest?.status !== 'live' || !opens(newest) || !(Date.now() - Date.parse(newest.created_at) < 180000)) return null;
  const [{ results: there }, { results: card }, four] = await Promise.all([
    db.prepare('SELECT id, team_name, handicap_strokes FROM teams WHERE event_id = ?').bind(newest.id).all(),
    db.prepare('SELECT par FROM event_holes WHERE event_id = ? ORDER BY hole_number').bind(newest.id).all(),
    hasGroups(db, newest.id),
  ]);
  const all = (list) => list.map((t) => `${normalizeName(t.team_name)} ${Number(t.handicap_strokes) || 0}`).sort().join('|');
  const named = (list) => list?.map((s) => s.map(normalizeName)) || null;
  const same = all(there || []) === all(entries)
    && [...safeJsonArray(newest.enabled_games_json, [])].sort().join() === [...games].sort().join()
    && newest.course_id === courseId && (card || []).map((h) => h.par).join() === pars.join()
    && readSkinsCarryover(newest) === ties && four === split
    && sameSides(named(sidesAsNames(newest, there || [])), isSwitching(newest), named(sides?.map((s) => s.map((i) => entries[i].team_name))), switching);
  return same ? newest : null;
}

// Starts a round for the group with the people, games and course they picked.
// body: { players: [{ name, strokes }], sides: [[name, name], [name, name]], switching, games, skins_carryover, course_id | course: { name, pars }, holes, split }
export async function startGroupRound(db, org, body, ip) {
  const plan = planInfo(org.group_plan);
  if (plan.trip) return err('On a Trip pass, finish the day, then start the next day from your scorecard.', 403);
  const held = plan.id === 'group_free' ? await holdUntil(db, org.id) : null;
  if (!mayStart(plan, held)) return json({ error: featureNote(plan.name, 'rematch'), plan_limit: true, upgrade: true }, 403);

  const rounds = await groupRounds(db, org.id, plan);
  const who = cleanPeople(body?.players, await groupPeople(db, rounds), plan.players);
  if (who.over) return json(playersDenyBody(plan), 403);
  if (who.error) return err(who.error);
  const { entries } = who;
  const picked = cleanGames(body.games, entries.length);
  if (picked.error) return err(picked.error);
  const { games } = picked;
  // FAIR-79: who plays with whom, by name.
  const between = sidesFromNames(body.sides, entries.map((e) => e.team_name), games, { same: (a, b) => normalizeName(a) === normalizeName(b), sizes: entries.map((e) => e.players.length), switching: body.switching === true });
  if (between.error) return err(between.error);
  const { sides } = between, switching = !!sides && body.switching === true;
  const noSides = sides && sidesDenyBody(plan, games, switching);
  if (noSides) return json(noSides, 403);
  const largest = Math.max(...entries.map((e) => e.players.length));
  const fmt = { format_preset: null, team_size: largest, start_type: 'standard', games };
  const refused = checkFormat({ data: NOT_OWNER }, plan, fmt) || await checkPrivateGames({ data: NOT_OWNER }, db, org.id, fmt);
  if (refused) return refused;

  // The course: one of the group's own, a new one, or last time's.
  const last = latest(rounds)[0] || null;
  const fresh = cleanDayCourse(body.course);
  if (fresh.error) return err(fresh.error);
  let courseId = null; let pars = null; let hcp = null; const add = [];
  if (fresh.course) {
    const known = await db.prepare('SELECT id FROM courses WHERE org_id = ? AND name = ?').bind(org.id, fresh.course.name).first();
    courseId = known?.id || newId('crs_');
    pars = fresh.course.pars;
    if (!known) {
      add.push(db.prepare('INSERT INTO courses (id, org_id, name) VALUES (?, ?, ?)').bind(courseId, org.id, fresh.course.name),
        ...pars.map((par, i) => db.prepare('INSERT INTO course_holes (id, course_id, hole_number, par) VALUES (?, ?, ?, ?)').bind(newId('ch_'), courseId, i + 1, par)));
    }
  } else {
    // The group's own courses, and any its rounds were played on: the setup
    // can pick one from the shared list, and the page offers that one too.
    const want = body.course_id ? String(body.course_id) : last?.course_id || null;
    const played = rounds.some((r) => r.course_id === want);
    const mine = want && await db.prepare(`SELECT id FROM courses WHERE id = ?${played ? '' : ' AND org_id = ?'}`).bind(...(played ? [want] : [want, org.id])).first();
    if (body.course_id && !mine) return err('That course isn\u2019t on your list. Pick another one.', 404);
    courseId = mine?.id || null;
    // Last time's own card first: its pars may have been put right that day.
    const from = last && courseId === last.course_id ? ['event_holes', 'event_id', last.id] : courseId ? ['course_holes', 'course_id', courseId] : null;
    if (from) {
      const { results } = await db.prepare(`SELECT hole_number, par, hcp_index FROM ${from[0]} WHERE ${from[1]} = ? ORDER BY hole_number`).bind(from[2]).all();
      if (validCard(results || [])) { pars = results.map((h) => h.par); hcp = results.map((h) => h.hcp_index); }
    }
    // Nine last time and eighteen now: the course's own card has the rest.
    // The nine they played stay as they were that day.
    if (pars?.length === 9 && Number(body.holes) === 18) {
      const { results } = await db.prepare('SELECT hole_number, par, hcp_index FROM course_holes WHERE course_id = ? ORDER BY hole_number').bind(courseId).all();
      if (results?.length === 18 && validCard(results)) { pars = results.map((h, i) => pars[i] ?? h.par); hcp = results.map((h) => h.hcp_index); }
    }
    if (!pars && courseId) return err('This course is missing its pars. Pick another one or add it again.', 409);
    if (!pars) { // a group's very first round, with no course picked
      courseId = newId('crs_'); pars = STANDARD_PARS;
      add.push(db.prepare('INSERT INTO courses (id, org_id, name) VALUES (?, ?, ?)').bind(courseId, org.id, 'Our course'),
        ...pars.map((par, i) => db.prepare('INSERT INTO course_holes (id, course_id, hole_number, par) VALUES (?, ?, ?, ?)').bind(newId('ch_'), courseId, i + 1, par)));
    }
  }
  const holes = body.holes == null ? pars.length : Number(body.holes) === 9 ? 9 : 18;
  if (holes > pars.length) return err('That course has 9 holes on its card. Pick 9 holes, or add it again with 18.');
  hcp = hcp?.slice(0, holes) || null;
  if (hcp && (!hcp.every((x) => Number.isInteger(x)) || new Set(hcp).size !== hcp.length)) hcp = null;

  const ties = body.skins_carryover == null ? readSkinsCarryover(last || {}) : body.skins_carryover !== false;
  // More than four on the card: fours, each with a link of its own, when the
  // plan and the games allow it. The main link still sees everyone.
  const split = body.split !== false && entries.length > 4 && !!plan.features.play_groups && games.every((g) => FIELD_GAMES.includes(g)) && await playGroupsReady(db);

  const again = await justMade(db, org.id, { entries, games, courseId, pars: pars.slice(0, holes), ties, split, sides, switching });
  if (again) return json({ ok: true, existing: true, ...roundLinks(org.slug, again.slug, again.scorer_token) });

  // The same brakes as a rematch: a stuck button can't make a pile of rounds.
  const today = await db.prepare('SELECT COUNT(*) AS n FROM events WHERE org_id = ? AND date = ?').bind(org.id, todayCT()).first();
  if (Number(today?.n) >= DAY_ROUNDS) return err('That\u2019s plenty of rounds for one day. Start the next one tomorrow.', 429);
  const daily = await hit(db, `rematch:${ip}`, 12, 86400);
  if (!daily.allowed) return err('Too many new rounds from your network today.', 429);

  if (add.length) await db.batch(add);
  const round = await createGroupRound(db, {
    orgId: org.id, courseId, entries, holes, pars: pars.slice(0, holes), games, hcpIndex: hcp,
    skinsCarryover: ties,
    tally: tallyFor(last, games, !!sides), teamSize: largest, sides, switching,
  });
  if (last) await copyEventLeague(db, last, round.eventId);

  if (split) {
    const { results: teams } = await db.prepare('SELECT id, team_name FROM teams WHERE event_id = ?').bind(round.eventId).all();
    const order = new Map(entries.map((e, i) => [normalizeName(e.team_name), i]));
    const list = (teams || []).map((t) => ({ ...t, created_at: String(order.get(normalizeName(t.team_name)) ?? 999).padStart(4, '0') }));
    await db.batch(replaceStatements(db, round.eventId, autoGroups(list, 4, 'entry')));
  }
  await logAudit(db, {
    event_id: round.eventId, entity_type: 'event', entity_id: round.eventId, action: 'create',
    actor: 'match_scorer', before: null, after: { players: entries.length, games }, reason: 'Group started a round',
  });
  return json({ ok: true, ...roundLinks(org.slug, round.slug, round.scorerToken) }, 201);
}
