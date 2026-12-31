// FL-101: a golf group's own page. Whoever holds the group's main scorecard
// link (or its code, which leads to that link) sees the round that's on, the
// rounds before it and the season, and starts the next round with whoever is
// here today. Playing-group links (FL-50) never get this far.
import { json, err, newId } from './_shared.js';
import { hit } from './_rate_limit.js';
import { logAudit } from './_audit.js';
import { cleanText, createGroupRound, rematchEntries, roundLinks, todayCT, STANDARD_PARS, MAX_STROKES } from './_free_start.js';
import { safeJsonArray, safeJsonObj, readSkinsCarryover } from './_game_scoring.js';
import { TALLY_GAMES, cleanValues, cleanUnit } from './_settle.js';
import { planInfo, featureNote, playersDenyBody, countPlayers, checkFormat, checkPrivateGames, rematchAllowed } from './_plan_limits.js';
import { normalizeGames } from './_format_registry.js';
import { GAME_GUIDE, GAME_SIDES, guideKeyForGame, isPrivateGame } from './_game_guide.js';
import { loadCompletedRounds, seasonView, parseAliases, normalizeName } from './_season.js';
import { orgLeagueIds, copyEventLeague } from './_leagues.js';
import { FIELD_GAMES, autoGroups, replaceStatements } from './_play_groups.js';
import { playGroupsReady } from './_scorer.js';
import { cleanDayCourse } from './_trip.js';
import { freeStatus, holdUntil } from './_free_retention.js';

const NOT_OWNER = { access: { owner: false } }; // a scorecard link is never the owner
const RECENT = 12; // rounds looked at for regulars
const DAY_ROUNDS = 6; // same as a rematch

// The group's rounds, the one to open first at the top: live, then waiting,
// then the newest finished one. /login opens the same one.
export async function groupRounds(db, orgId, plan, limit = 60) {
  const { results } = await db.prepare(
    `SELECT * FROM events WHERE org_id = ? AND scorer_token IS NOT NULL
      ORDER BY CASE status WHEN 'live' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END, created_at DESC LIMIT ?`
  ).bind(orgId, limit).all();
  const rounds = results || [];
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

const marks = (list) => list.map(() => '?').join(',');
const newestFirst = (rounds) => [...rounds].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));

// Who plays in this group: everyone on its last rounds, the latest line-up
// first and marked as here.
export async function groupPeople(db, rounds) {
  const recent = newestFirst(rounds).slice(0, RECENT);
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
      out.push({ name: e.team_name, players: e.players, strokes: e.handicap_strokes, here: r === last });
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

// Everything the group's page shows. `token` is the link it was opened with.
export async function groupHome(db, org) {
  const plan = planInfo(org.group_plan);
  const rounds = await groupRounds(db, org.id, plan);
  const held = plan.id === 'group_free' ? await holdUntil(db, org.id).catch(() => null) : null;
  const courses = await cards(db, rounds.map((r) => r.course_id));
  const link = (r) => roundLinks(org.slug, r.slug, r.scorer_token);

  // The round that's on, or the next one waiting.
  let now = null;
  const open = rounds.find((r) => r.status === 'live') || rounds.find((r) => r.status === 'draft') || null;
  if (open) {
    const [{ results: teams }, { results: scores }, { results: holes }] = await Promise.all([
      db.prepare('SELECT id, team_name, handicap_strokes FROM teams WHERE event_id = ? ORDER BY team_name').bind(open.id).all(),
      db.prepare('SELECT hs.team_id, hs.hole_number, hs.strokes FROM hole_scores hs JOIN teams t ON t.id = hs.team_id WHERE t.event_id = ?').bind(open.id).all(),
      db.prepare('SELECT hole_number, par FROM event_holes WHERE event_id = ?').bind(open.id).all(),
    ]);
    now = {
      name: open.name, date: open.date, status: open.status, holes: open.holes, day: plan.trip ? open.round_number || 1 : null,
      course: courses.get(open.course_id)?.name || null, games: safeJsonArray(open.enabled_games_json, ['stroke_play']),
      pars: Object.fromEntries((holes || []).map((h) => [h.hole_number, h.par])),
      teams: (teams || []).map((t) => ({ name: t.team_name, strokes: Number(t.handicap_strokes) || 0, scores: Object.fromEntries((scores || []).filter((s) => s.team_id === t.id).map((s) => [s.hole_number, s.strokes])) })),
      ...link(open),
    };
  }

  // Finished rounds with who won, and the season so far.
  const bySlug = new Map(rounds.map((r) => [r.slug, r]));
  let past = []; let season = null;
  const bundles = (await loadCompletedRounds(db, org.id, parseAliases(org.player_aliases_json))).filter((b) => plan.id !== 'group_free' || bySlug.has(b.event.slug));
  past = seasonView(bundles, {}).rounds.map((r) => ({
    slug: r.slug, name: r.name, date: r.date, course: courses.get(bySlug.get(r.slug)?.course_id)?.name || null,
    winners: r.entries.filter((e) => e.pos === 1).map((e) => e.team_name), field: r.field,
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
    const last = newestFirst(rounds)[0] || null;
    const games = last ? safeJsonArray(last.enabled_games_json, ['stroke_play']) : ['stroke_play'];
    start = {
      people, games: games.some(isPrivateGame) ? ['stroke_play'] : games,
      skins_carryover: last ? readSkinsCarryover(last) : true,
      course_id: courses.has(last?.course_id) ? last.course_id : null, holes: last?.holes === 9 ? 9 : 18,
      courses: [...courses.values()].filter((c) => validCard(c.holes)).map((c) => ({ id: c.id, name: c.name, holes: c.holes.length, par: c.holes.reduce((n, h) => n + h.par, 0) })),
      max_players: plan.players, groups: !!plan.features.play_groups,
    };
  }

  return {
    group: { slug: org.slug, name: org.name },
    plan: { id: plan.id, name: plan.name, players: plan.players, trip: !!plan.trip },
    now, past, season, start, free_held_until: held || null,
    key: rounds[0] ? `/match/${rounds[0].scorer_token}` : null,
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
  // Only side games: total strokes give the leaderboard its order.
  return { games: mains.length || g.games.includes('jeff_martin') ? g.games : ['stroke_play', ...g.games] };
}

function tallyFor(source, games) {
  const cfg = safeJsonObj(source?.bet_config_json, {});
  const kept = Object.fromEntries(Object.entries(cfg.values || {}).filter(([k]) => TALLY_GAMES.includes(k) && games.includes(k)));
  const v = cleanValues(kept, games); const u = cleanUnit(cfg.unit);
  return v.ok && Object.keys(v.values).length ? { values: v.values, unit: u.ok ? u.unit : null } : null;
}

// Starts a round for the group with the people, games and course they picked.
// body: { players: [{ name, strokes }], games, skins_carryover, course_id | course: { name, pars }, holes, split }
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
  const largest = Math.max(...entries.map((e) => e.players.length));
  const fmt = { format_preset: null, team_size: largest, start_type: 'standard', games };
  const refused = checkFormat({ data: NOT_OWNER }, plan, fmt) || await checkPrivateGames({ data: NOT_OWNER }, db, org.id, fmt);
  if (refused) return refused;

  // The course: one of the group's own, a new one, or last time's.
  const last = newestFirst(rounds)[0] || null;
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
    const want = body.course_id || last?.course_id || null;
    const mine = want && await db.prepare('SELECT id FROM courses WHERE id = ? AND org_id = ?').bind(String(want), org.id).first();
    if (body.course_id && !mine) return err('That course isn\u2019t on your list. Pick another one.', 404);
    courseId = mine?.id || null;
    // Last time's own card first: its pars may have been put right that day.
    const from = last && courseId === last.course_id ? ['event_holes', 'event_id', last.id] : courseId ? ['course_holes', 'course_id', courseId] : null;
    if (from) {
      const { results } = await db.prepare(`SELECT hole_number, par, hcp_index FROM ${from[0]} WHERE ${from[1]} = ? ORDER BY hole_number`).bind(from[2]).all();
      if (validCard(results || [])) { pars = results.map((h) => h.par); hcp = results.map((h) => h.hcp_index); }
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

  // Tapped twice, or the answer never reached the phone on the first tee: the
  // round just made with these same players is the one they want.
  const newest = newestFirst(rounds)[0];
  if (newest?.status === 'live' && Date.now() - Date.parse(newest.created_at) < 180000) {
    const { results: there } = await db.prepare('SELECT team_name FROM teams WHERE event_id = ?').bind(newest.id).all();
    const names = (list) => list.map((t) => normalizeName(t.team_name)).sort().join('|');
    if (names(there || []) === names(entries)) return json({ ok: true, existing: true, ...roundLinks(org.slug, newest.slug, newest.scorer_token) });
  }

  // The same brakes as a rematch: a stuck button can't make a pile of rounds.
  const today = await db.prepare('SELECT COUNT(*) AS n FROM events WHERE org_id = ? AND date = ?').bind(org.id, todayCT()).first();
  if (Number(today?.n) >= DAY_ROUNDS) return err('That\u2019s plenty of rounds for one day. Start the next one tomorrow.', 429);
  const daily = await hit(db, `rematch:${ip}`, 12, 86400);
  if (!daily.allowed) return err('Too many new rounds from your network today.', 429);

  if (add.length) await db.batch(add);
  const round = await createGroupRound(db, {
    orgId: org.id, courseId, entries, holes, pars: pars.slice(0, holes), games, hcpIndex: hcp,
    skinsCarryover: body.skins_carryover == null ? readSkinsCarryover(last || {}) : body.skins_carryover !== false,
    tally: tallyFor(last, games), teamSize: largest,
  });
  if (last) await copyEventLeague(db, last, round.eventId);

  // More than four on the card: fours, each with a link of its own, when the
  // plan and the games allow it. The main link still sees everyone.
  if (body.split !== false && entries.length > 4 && plan.features.play_groups && games.every((g) => FIELD_GAMES.includes(g)) && await playGroupsReady(db)) {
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
