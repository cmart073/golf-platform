// What each plan lets an organizer do, and the checks that hold them to it.
//
// The owner (Fairways Live) is never blocked: the owner sets up customers and
// may go past a plan on purpose. Organizers get a clear 403 that names the
// plan and what it covers, so they know to ask for a bigger plan.
//
// Plans come from GROUP_PLANS in _season.js. The features below match what
// the homepage promises for each plan.

import { planFor, entryPlayers, GROUP_PLANS } from './_season.js';
import { ctToday, longDate } from './_pricing.js';
import { isPrivateGame, isPrivatePreset } from './_game_guide.js';

export const PLAN_FEATURES = {
  full:       { branding: true,  sponsors: true,  double_points: true,  best_rounds: true,  custom_points: true,  rematch: true,  leagues: true, play_groups: true },
  group_free: { branding: false, sponsors: false, double_points: false, best_rounds: false, custom_points: false, rematch: false, leagues: false, play_groups: false },
  foursome:   { branding: false, sponsors: false, double_points: true,  best_rounds: false, custom_points: false, rematch: true,  leagues: false, play_groups: false },
  crew:       { branding: true,  sponsors: false, double_points: true,  best_rounds: true,  custom_points: false, rematch: true,  leagues: false, play_groups: true },
  league:     { branding: true,  sponsors: false, double_points: true,  best_rounds: true,  custom_points: true,  rematch: true,  leagues: true, play_groups: true },
  // FL-69: Trip pass. Play groups for a big trip; no sponsors or logos.
  trip:       { branding: false, sponsors: false, double_points: false, best_rounds: false, custom_points: false, rematch: false, leagues: false, play_groups: true },
  // FL-56: the outing and course plans have everything Full access has.
  outing:        { branding: true, sponsors: true, double_points: true, best_rounds: true, custom_points: true, rematch: true, leagues: true, play_groups: true },
  outing_onsite: { branding: true, sponsors: true, double_points: true, best_rounds: true, custom_points: true, rematch: true, leagues: true, play_groups: true },
  course_season: { branding: true, sponsors: true, double_points: true, best_rounds: true, custom_points: true, rematch: true, leagues: true, play_groups: true },
};

// Which plan first unlocks each feature, for the upgrade note.
const FIRST_PLAN = {
  branding: 'Crew', sponsors: 'Outing', double_points: 'Foursome',
  best_rounds: 'Crew', custom_points: 'League', rematch: 'Foursome',
  leagues: 'League',
  play_groups: 'Crew',
};

const FEATURE_LABEL = {
  branding: 'Your logo and colors',
  sponsors: 'Sponsor logos',
  double_points: 'Double-points rounds',
  best_rounds: 'Counting only best rounds',
  custom_points: 'Custom points by place',
  rematch: 'Rematches',
  leagues: 'More than one league table',
  play_groups: 'Groups with their own scorer links',
};

export function planInfo(groupPlan) {
  const plan = planFor(groupPlan);
  const features = PLAN_FEATURES[plan.id] || PLAN_FEATURES.full;
  return { ...plan, features };
}

// FL-62: may this group start a rematch from its scorer link? Paid group
// plans always; Free only while an open upgrade request holds the group
// (FL-36), so its next round sits in the group the upgrade will cover.
export function rematchAllowed(plan, heldUntil) {
  if (plan?.features?.rematch) return true;
  return plan?.id === 'group_free' && !!heldUntil;
}

// FAIR-79: which games a plan can play between sides (2 v 2, 1 v 2). A plan that
// isn't here can play them all, also with partners who switch. Chris picked "Paid only" on Jan 1, 2027: every
// partner game starts at Foursome, and Free stays as it is, so its pages don't
// show them.
export const SIDE_GAMES = { group_free: [] };

// The refusal when a plan doesn't have sides for one of these games, or null.
export function sidesDenyBody(plan, games, switching = false) {
  const p = planOf(plan), has = SIDE_GAMES[p.id];
  const not = has && ['match_play', 'nassau'].find((g) => games.includes(g) && !has.includes(g));
  if (!not && switching && has && !has.includes('switching')) return { error: `Switching partners comes with the Foursome plan. You're on ${p.name}.`, plan_limit: true, upgrade: 'foursome', current_plan: p.id };
  if (!not) return null;
  return { error: `${not === 'nassau' ? 'A Nassau' : 'Match play'} between sides comes with the Foursome plan. You're on ${p.name}.`, plan_limit: true, upgrade: 'foursome', current_plan: p.id };
}

export function featureNote(planName, feature) {
  return `${FEATURE_LABEL[feature]} come with the ${FIRST_PLAN[feature]} plan. You're on ${planName}.`;
}

export function playersNote(plan) {
  return `Your ${plan.name} plan covers up to ${plan.players} players in an event.`;
}

// ── FL-58: every gate offers the plan that unlocks it ────────────────
// Group plans move up a ladder (Free -> Foursome -> Crew -> League) by an
// upgrade request; sponsor logos and outing formats come with the Outing
// plan, which is booked. The reply carries plan ids only.
export const GROUP_LADDER = ['group_free', 'foursome', 'crew', 'league'];

export function nextGroupPlan(id) {
  const i = GROUP_LADDER.indexOf(id);
  return i >= 0 && i < GROUP_LADDER.length - 1 ? GROUP_LADDER[i + 1] : null;
}

// Fields for a feature gate's 403: where the organizer can get it.
export function featureUpgrade(plan, feature) {
  const p = planOf(plan);
  if (feature === 'sponsors') return { book_plan: 'outing', group_plan: !!p.group };
  // FL-86: a Trip pass is one trip, not a rung of the season ladder. Never
  // point its buyer at a season plan (Foursome costs less than they paid).
  if (!p.group || p.trip) return {};
  const i = GROUP_LADDER.indexOf(p.id);
  const up = GROUP_LADDER.slice(i + 1).find((id) => PLAN_FEATURES[id]?.[feature]);
  return up ? { upgrade: up, current_plan: p.id } : {};
}

// Fields for a player-cap 403: the first group plan with room for more.
export function playersUpgrade(plan) {
  const p = planOf(plan);
  if (!p.group || p.trip || p.players == null) return {};
  const i = GROUP_LADDER.indexOf(p.id);
  const up = GROUP_LADDER.slice(i + 1).find((id) => {
    const n = planFor(id).players;
    return n == null || n > p.players;
  });
  return up ? { upgrade: up, current_plan: p.id } : {};
}

export function featureDenyBody(plan, feature) {
  const p = planOf(plan);
  const label = FEATURE_LABEL[feature];
  const note = p.trip && feature !== 'sponsors'
    ? `The Trip pass doesn't include ${label.charAt(0).toLowerCase()}${label.slice(1)}.`
    : featureNote(p.name, feature);
  return { error: note, plan_limit: true, ...featureUpgrade(plan, feature) };
}

export function playersDenyBody(plan) {
  return { error: playersNote(planOf(plan)), plan_limit: true, ...playersUpgrade(plan) };
}

// Distinct players across a list of teams (rows with team_name, players_json).
export function countPlayers(teams) {
  const seen = new Set();
  for (const t of teams || []) for (const p of entryPlayers(t)) seen.add(p.key);
  return seen.size;
}

export function isOwner(context) {
  // The lock in front of both areas always says who is asking. Without that,
  // nobody is owner (FL-91).
  return context.data?.access?.owner === true;
}

export async function orgPlan(db, orgId) {
  const row = await db.prepare('SELECT group_plan FROM organizations WHERE id = ?').bind(orgId).first();
  return planInfo(row?.group_plan);
}

export async function eventPlan(db, eventId) {
  const row = await db.prepare(
    'SELECT o.group_plan FROM events e JOIN organizations o ON o.id = e.org_id WHERE e.id = ?'
  ).bind(eventId).first();
  return planInfo(row?.group_plan);
}

function denyBody(body) {
  return new Response(JSON.stringify(body), {
    status: 403, headers: { 'Content-Type': 'application/json' },
  });
}

// Returns a 403 Response when an organizer lacks the feature, else null.
export async function requireFeature(context, plan, feature) {
  if (isOwner(context)) return null;
  return plan.features[feature] ? null : denyBody(featureDenyBody(plan, feature));
}

// Checks the event roster after a change. `change(teams)` returns the teams
// as they would be. Returns a 403 Response when an organizer would go over.
export async function checkRoster(context, eventId, change) {
  if (isOwner(context)) return null;
  const db = context.env.DB;
  const plan = await eventPlan(db, eventId);
  if (plan.players == null && !plan.group) return null;
  const { results } = await db.prepare('SELECT id, team_name, players_json FROM teams WHERE event_id = ?').bind(eventId).all();
  const rows = results || [];
  const next = change(rows);
  // FL-57: group plans keep teams to 2 (Jeff Martin 4 on paid groups).
  // Only growth counts: a team already bigger may stay that size.
  if (plan.group) {
    const ev = await db.prepare('SELECT format_preset, enabled_games_json FROM events WHERE id = ?').bind(eventId).first();
    const cap = teamCapFor(plan, eventFormat(ev));
    const was = new Map(rows.map((t) => [t.id, entryPlayers(t).length]));
    for (const t of next || []) {
      const n = entryPlayers(t).length;
      const old = t.id != null && was.has(t.id) ? was.get(t.id) : 0;
      if (n > cap && n > old) return denyFormat(plan, 'team_size');
    }
  }
  if (plan.players == null) return null;
  const before = countPlayers(rows);
  const after = countPlayers(next);
  // Never block a change that does not add players (fixing a name, say).
  if (after <= plan.players || after <= before) return null;
  return denyBody(playersDenyBody(plan));
}

// Usage numbers for the organization dashboard.
export async function orgUsage(db, orgId) {
  const { results: events } = await db.prepare(
    'SELECT id, status FROM events WHERE org_id = ?'
  ).bind(orgId).all();
  const { results: teams } = await db.prepare(
    'SELECT t.event_id, t.team_name, t.players_json FROM teams t JOIN events e ON e.id = t.event_id WHERE e.org_id = ?'
  ).bind(orgId).all();
  const byEvent = new Map();
  for (const t of teams || []) {
    if (!byEvent.has(t.event_id)) byEvent.set(t.event_id, []);
    byEvent.get(t.event_id).push(t);
  }
  const playersByEvent = {};
  let largest = 0;
  for (const [id, list] of byEvent) {
    const n = countPlayers(list);
    playersByEvent[id] = n;
    if (n > largest) largest = n;
  }
  const courses = await db.prepare('SELECT COUNT(*) AS n FROM courses WHERE org_id = ?').bind(orgId).first();
  const all = events || [];
  return {
    events: all.length,
    live: all.filter((e) => e.status === 'live').length,
    completed: all.filter((e) => e.status === 'completed').length,
    largest_event_players: largest,
    players_by_event: playersByEvent,
    courses: Number(courses?.n || 0),
  };
}

// Season settings: custom points by place need League, best rounds need Crew.
// Only a change counts, so an organizer can still rename a season the owner
// set up past their plan. `before` is the saved season, or null for a new one.
export async function seasonPlanCheck(context, plan, next, before) {
  if (isOwner(context)) return null;
  const was = before || { points_mode: 'beat_field', best_rounds: 0, points_table_json: null };
  const pointsChanged = next.points_mode === 'place_table'
    && (was.points_mode !== 'place_table' || next.points_table_json !== was.points_table_json);
  if (pointsChanged && !plan.features.custom_points) return denyBody(featureDenyBody(plan, 'custom_points'));
  const bestChanged = next.best_rounds > 0 && Number(was.best_rounds || 0) !== next.best_rounds;
  if (bestChanged && !plan.features.best_rounds) return denyBody(featureDenyBody(plan, 'best_rounds'));
  // FL-51: turning a season into a league needs the League plan.
  const leagueOn = Number(next.picked_only) === 1 && Number(was.picked_only || 0) !== 1;
  if (leagueOn && !plan.features.leagues) return denyBody(featureDenyBody(plan, 'leagues'));
  return null;
}

// FL-56: event limits for the outing and course plans. `action` is 'create'
// (a new top-level event, a clone or a rematch) or 'live' (going live).
// Only top-level events count: round 2 and later of a multi-day event
// (parent_event_id set) are part of round 1's event.
//   Outing / Outing + On-site: one event, plus one test draft. A second
//     top-level event can't go live while another is live or completed.
//   Course Season: once plan_ends_on has passed (Central time), no new events
//     and nothing goes live. Everything already there stays viewable.
// The owner is never blocked. Returns a 403 Response or null.
export const OUTING_LIMIT_NOTE = 'Your Outing covers one event. Book another outing to run a second one.';

export const TRIP_LIMIT_NOTE = 'Your Trip pass covers one trip. Book another Trip pass for the next one.';

export function seasonEndedNote(endsOn) {
  return `Your Course Season ended on ${longDate(endsOn)}. Every event and result is still here. Renew to set up new events.`;
}

async function orgLimitRow(db, orgId) {
  try {
    return await db.prepare('SELECT group_plan, plan_ends_on FROM organizations WHERE id = ?').bind(orgId).first();
  } catch (e) {
    // Before the FL-56 migration runs there is no end date: no season limit.
    if (!/no such column|has no column/i.test(String(e?.message || e))) throw e;
    const row = await db.prepare('SELECT group_plan FROM organizations WHERE id = ?').bind(orgId).first();
    return row ? { ...row, plan_ends_on: null } : row;
  }
}

export async function checkEventLimit(context, orgId, action, eventId = null, now = new Date()) {
  if (isOwner(context)) return null;
  const db = context.env.DB;
  const row = await orgLimitRow(db, orgId);
  if (!row) return null;
  const plan = planFor(row.group_plan);

  if (plan.season_end && row.plan_ends_on && ctToday(now) > row.plan_ends_on) {
    return new Response(JSON.stringify({ error: seasonEndedNote(row.plan_ends_on), plan_limit: true, renew: true }), {
      status: 403, headers: { 'Content-Type': 'application/json' },
    });
  }

  if (plan.event_limit) {
    // FL-58: season_link adds the Course Season line under the note.
    // FL-86: a Trip pass says trip, and hears nothing about Course Season.
    const refuse = () => new Response(JSON.stringify(plan.trip
      ? { error: TRIP_LIMIT_NOTE, plan_limit: true }
      : { error: OUTING_LIMIT_NOTE, plan_limit: true, book_plan: plan.id, season_link: true }), {
      status: 403, headers: { 'Content-Type': 'application/json' },
    });
    if (action === 'create') {
      const n = await db.prepare('SELECT COUNT(*) AS n FROM events WHERE org_id = ? AND parent_event_id IS NULL').bind(orgId).first();
      // The event itself plus one test draft.
      if (Number(n?.n || 0) >= plan.event_limit + 1) return refuse();
    } else if (action === 'live') {
      // Another event counts as used once any of its rounds has gone live or
      // finished, or has a score. Putting a played event back to draft
      // doesn't free the Outing for a second one.
      const other = await db.prepare(
        `SELECT COUNT(*) AS n FROM events e
          WHERE e.org_id = ? AND e.parent_event_id IS NULL AND e.id != ?
            AND (
              EXISTS (SELECT 1 FROM events c WHERE (c.id = e.id OR c.parent_event_id = e.id) AND c.status IN ('live', 'completed'))
              OR EXISTS (SELECT 1 FROM events c JOIN teams t ON t.event_id = c.id JOIN hole_scores hs ON hs.team_id = t.id
                          WHERE c.id = e.id OR c.parent_event_id = e.id)
            )`
      ).bind(orgId, eventId || '').first();
      if (Number(other?.n || 0) >= plan.event_limit) return refuse();
    }
  }
  return null;
}

// FL-56: the Course Season end date and founding flag. Before the migration
// runs the columns don't exist: no end date, not founding.
// ── FL-69: a trip's days must fall within one week ───────────────────
export const TRIP_WINDOW_NOTE = 'A Trip pass covers up to 4 days, all within one week of the first day.';

// dates: every round's date (YYYY-MM-DD or null). Returns null or a reason.
export function tripDatesProblem(plan, dates, roundCount) {
  const p = planOf(plan);
  if (!p.trip) return null;
  if (roundCount > p.trip_days) return 'days';
  const ds = (dates || []).filter(Boolean).map((d) => Date.parse(`${d}T12:00:00Z`)).filter(Number.isFinite);
  if (ds.length < 2) return null;
  const span = (Math.max(...ds) - Math.min(...ds)) / 86400000;
  return span > p.trip_window_days - 1 ? 'window' : null;
}

// FL-86: the trip's next day, for the scorecard link. rounds: every day so
// far, [{ round_number, date }]. today: YYYY-MM-DD in Central time.
// Returns { day, date, min, max } (date is the suggested one: today, or
// tomorrow when the last day is today's) or { problem, message }.
const moveDate = (ymd, n) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

export function tripNextDay(plan, rounds, today) {
  const p = planOf(plan);
  if (rounds.length >= p.trip_days) {
    return { problem: 'days', message: `That's all ${p.trip_days} days of your Trip pass. Every day stays on the leaderboard.` };
  }
  const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
  const dates = rounds.map((r) => r.date).filter(isDate).sort();
  // The week starts on Day 1's date (the day it was played, see _trip.js).
  const day1 = rounds.find((r) => (Number(r.round_number) || 1) === 1)?.date;
  const first = isDate(day1) ? day1 : dates[0] || today;
  const last = dates[dates.length - 1] || today;
  const max = moveDate(first, p.trip_window_days - 1);
  if (today > max) {
    return { problem: 'window', message: `${TRIP_WINDOW_NOTE} This trip's week ended on ${longDate(max)}.` };
  }
  const next = today > last ? today : moveDate(last, 1);
  return { day: Math.max(...rounds.map((r) => Number(r.round_number) || 1)) + 1, date: next > max ? max : next, min: last, max };
}

// For the round routes: a 403 when a trip's rounds would break the window.
export async function checkTripDates(context, db, rootId, { addDate, addRound = false, changeId = null, changeDate } = {}) {
  if (isOwner(context)) return null;
  const plan = await eventPlan(db, rootId);
  if (!plan.trip) return null;
  const { results } = await db.prepare(
    `SELECT e.id, e.date, EXISTS (SELECT 1 FROM hole_scores hs JOIN teams t ON t.id = hs.team_id WHERE t.event_id = e.id) AS played
       FROM events e WHERE e.id = ? OR e.parent_event_id = ?`
  ).bind(rootId, rootId).all();
  const rows = results || [];
  // FL-86: a day that passed with no score hasn't been played, so its date
  // (the day the trip was set up) doesn't hold the others to that week.
  const today = ctToday();
  const dates = rows.map((r) => (changeId && r.id === changeId ? changeDate : !r.played && r.date < today ? null : r.date));
  if (addRound) dates.push(addDate || null);
  const problem = tripDatesProblem(plan, dates, rows.length + (addRound ? 1 : 0));
  return problem ? denyBody({ error: TRIP_WINDOW_NOTE, plan_limit: true }) : null;
}

export async function loadPlanTerms(db, orgId) {
  try {
    const row = await db.prepare('SELECT plan_ends_on, plan_founding FROM organizations WHERE id = ?').bind(orgId).first();
    return { plan_ends_on: row?.plan_ends_on || null, plan_founding: Number(row?.plan_founding || 0) === 1, ready: true };
  } catch (e) {
    if (!/no such column|has no column/i.test(String(e?.message || e))) throw e;
    return { plan_ends_on: null, plan_founding: false, ready: false };
  }
}

// ── FL-57: outing formats belong to the outing plans ─────────────────
// On the group plans (Free, Foursome, Crew, League) charity scrambles,
// Texas scrambles, shambles, teams of 3 or more and shotgun starts are
// refused; Free also has no multi-day rounds. Pairs formats, individual
// stroke play, Stableford and every friends game stay on all group plans.
// Jeff Martin Stableford keeps teams of 4 on the paid group plans.
// Only a change counts: an event already saved with an outing format keeps
// working. The owner is never blocked. Plan and reasons come from the
// database, never the request.
export const OUTING_PRESETS = ['charity_scramble', 'texas_scramble', 'shamble'];
export const GROUP_TEAM_CAP = 2;
export const JEFF_MARTIN_TEAM_CAP = 4;
export const TRIP_TEAM_CAP = 4;

function planOf(plan) {
  return plan && typeof plan === 'object' ? plan : planFor(plan);
}

function isJeffMartin(format) {
  if (!format) return false;
  if (format.format_preset === 'jeff_martin') return true;
  const games = Array.isArray(format.games) ? format.games : [];
  return games.includes('jeff_martin');
}

// Largest team a group plan allows for this format, or null (no cap).
export function teamCapFor(plan, format = {}) {
  const p = planOf(plan);
  if (!p.group) return null;
  if (p.trip) return TRIP_TEAM_CAP;
  if (p.id !== 'group_free' && isJeffMartin(format)) return JEFF_MARTIN_TEAM_CAP;
  return GROUP_TEAM_CAP;
}

// Every reason the format is not allowed on this plan ([] when it is).
// format: { format_preset, team_size, start_type, games, multi_day }
export function formatReasons(plan, format = {}) {
  const p = planOf(plan);
  if (!p.group || !format) return [];
  const out = [];
  // FL-69: the Trip pass runs scrambles, teams of 3-4, shotgun and multi-day.
  if (p.trip) {
    const n = Number(format.team_size);
    return Number.isFinite(n) && n > TRIP_TEAM_CAP ? ['team_size'] : [];
  }
  if (OUTING_PRESETS.includes(format.format_preset)) out.push('outing_preset');
  const size = Number(format.team_size);
  const cap = teamCapFor(p, format);
  if (Number.isFinite(size) && size >= 3 && size > cap) out.push('team_size');
  if (format.start_type === 'shotgun' || Number(format.shotgun_start) === 1) out.push('shotgun');
  if (format.multi_day && p.id === 'group_free') out.push('multi_day');
  return out;
}

export function formatCheck(plan, format = {}) {
  return formatReasons(plan, format)[0] || null;
}

// Second sentence of the outing refusal, worded for the plan the group is on
// (FL-63): a foursome doesn't run "league rounds". Takes a plan object, a plan
// id or a plan name.
const OUTING_PLAN_LINES = {
  group_free: 'Free covers one round for up to four players.',
  foursome: 'Your Foursome plan covers weekly rounds, group games and teams of up to 2.',
  crew: 'Your Crew plan covers weekly rounds, group games and teams of up to 2.',
  league: 'Your League plan covers league rounds, group games and teams of up to 2.',
};
const OUTING_PLAN_NAMES = { free: 'group_free', foursome: 'foursome', crew: 'crew', league: 'league' };

export function outingNote(plan) {
  const price = GROUP_PLANS.outing.price;
  let id = '';
  let name = '';
  if (plan && typeof plan === 'object') { id = String(plan.id || ''); name = String(plan.name || ''); }
  else { name = String(plan || ''); }
  if (!OUTING_PLAN_LINES[id]) id = OUTING_PLAN_LINES[name] ? name : (OUTING_PLAN_NAMES[name.toLowerCase()] || id);
  const line = OUTING_PLAN_LINES[id]
    || `Your ${name || 'group'} plan covers group rounds, group games and teams of up to 2.`;
  return `Charity scrambles and shotgun outings come with the Outing plan, $${price} for one event. ${line}`;
}

export const FREE_MULTI_DAY_NOTE = 'Rounds over more than one day come with a paid plan. Free covers one round.';

export const TRIP_TEAM_NOTE = `Teams on a Trip pass can have up to ${TRIP_TEAM_CAP} players.`;

export function denyFormat(plan, reason) {
  const p = planOf(plan);
  // FL-88: a Trip pass has scrambles and shotgun starts. Only the team size
  // has an end, and the Outing isn't what its buyer needs to hear about.
  const body = p.trip ? { error: TRIP_TEAM_NOTE, plan_limit: true } : reason === 'multi_day'
    ? { error: FREE_MULTI_DAY_NOTE, plan_limit: true, upgrade: 'foursome' }
    : { error: outingNote(p), plan_limit: true, book_plan: 'outing', group_plan: true };
  return new Response(JSON.stringify(body), { status: 403, headers: { 'Content-Type': 'application/json' } });
}

// Returns a 403 Response when the change brings in an outing format the
// plan doesn't cover, else null. `before` is the saved format (null for a
// new event, a clone or a rematch).
export function checkFormat(context, plan, next, before = null) {
  if (isOwner(context)) return null;
  const was = before ? formatReasons(plan, before) : [];
  const reason = formatReasons(plan, next).find((r) => !was.includes(r));
  return reason ? denyFormat(plan, reason) : null;
}

// ── Private games (Chris, Dec 21, 2026) ──────────────────────────────
// Jeff Martin is Chris's own family game. Nobody else can pick it: the
// owner can, and so can an org he already set it up in (the two family
// orgs below, or any org that already has an event using it, which only
// the owner can create). Events that already use it keep working; turning
// it off is always allowed. The reply never names the game.
export const PRIVATE_GAME_ORGS = ['org_6f2d74f216eb4c19a262', 'org_91ec711fac944598ac03'];
export const PRIVATE_GAME_NOTE = 'That game isn\u2019t available.';

export function usesPrivateGame(format) {
  if (!format) return false;
  if (format.format_preset && isPrivatePreset(format.format_preset)) return true;
  const games = Array.isArray(format.games) ? format.games : [];
  return games.some(isPrivateGame);
}

export async function privateGamesAllowed(context, db, orgId) {
  if (isOwner(context)) return true;
  if (!orgId) return false;
  if (PRIVATE_GAME_ORGS.includes(orgId)) return true;
  const row = await db.prepare(
    "SELECT 1 AS y FROM events WHERE org_id = ? AND (format_preset = 'jeff_martin' OR enabled_games_json LIKE '%\"jeff_martin\"%') LIMIT 1"
  ).bind(orgId).first();
  return !!row;
}

// Returns a 403 Response when the change brings in a private game for an
// org that can't use it, else null. `before` is the saved format (null for
// a new event); an event that already had it keeps it.
export async function checkPrivateGames(context, db, orgId, next, before = null) {
  if (!usesPrivateGame(next)) return null;
  if (before && usesPrivateGame(before)) return null;
  if (await privateGamesAllowed(context, db, orgId)) return null;
  return new Response(JSON.stringify({ error: PRIVATE_GAME_NOTE }), {
    status: 403, headers: { 'Content-Type': 'application/json' },
  });
}

// The format fields of a saved event row.
export function eventFormat(event) {
  let games = [];
  try { games = JSON.parse(event?.enabled_games_json || '[]'); } catch { games = []; }
  return {
    format_preset: event?.format_preset || null,
    team_size: event?.team_size ?? null,
    start_type: event?.start_type || null,
    shotgun_start: event?.shotgun_start ?? 0,
    games: Array.isArray(games) ? games : [],
  };
}

// Biggest team (distinct players) in a list of team rows.
export function largestTeam(teams) {
  let max = 0;
  for (const t of teams || []) max = Math.max(max, entryPlayers(t).length);
  return max;
}

// ── FL-60: starting holes on the group plans ─────────────────────────
// Giving each team its own starting hole is a shotgun start, which comes
// with the Outing plans (FL-57). On a group plan an organizer may only set
// hole 1 or clear it, unless the event is already a shotgun (grandfathered)
// or the round is split into play groups (FL-50, Crew and League), which use
// starting holes for two-tee starts. Only a change counts: keeping or
// clearing a saved hole never fails. The owner is never blocked. FL-88: nor is
// a Trip pass, which is sold with shotgun starts. Plan,
// event format and groups come from the database, never the request.
export function shotgunHoleNote(plan) {
  const p = planOf(plan);
  const base = 'Starting each team on a different hole is a shotgun start, which comes with the Outing plan.';
  return p.features?.play_groups || PLAN_FEATURES[p.id]?.play_groups
    ? `${base} Split the round into groups to use starting holes.`
    : base;
}

// True when this hole may be saved. `event` has start_type/shotgun_start;
// `saved` is the hole already on the team (undefined for a new team).
export function startingHoleAllowed(plan, event, hasGroups, hole, saved) {
  const p = planOf(plan);
  if (!p.group || p.trip) return true;
  if (hole == null || Number(hole) === 1) return true;
  if (saved != null && Number(saved) === Number(hole)) return true;
  if (event && (event.start_type === 'shotgun' || Number(event.shotgun_start) === 1)) return true;
  const features = p.features || PLAN_FEATURES[p.id] || {};
  if (features.play_groups && hasGroups) return true;
  return false;
}

export function shotgunHoleBody(plan, extra = '') {
  const p = planOf(plan);
  const features = p.features || PLAN_FEATURES[p.id] || {};
  const note = shotgunHoleNote(p) + (extra ? ` ${extra}` : '');
  const body = { error: note, plan_limit: true, book_plan: 'outing', group_plan: true };
  if (!features.play_groups) {
    const i = GROUP_LADDER.indexOf(p.id);
    const up = GROUP_LADDER.slice(i + 1).find((id) => PLAN_FEATURES[id]?.play_groups);
    if (up) Object.assign(body, { upgrade: up, current_plan: p.id });
  }
  return body;
}

async function eventHasGroups(db, eventId) {
  try {
    const row = await db.prepare('SELECT 1 AS x FROM play_groups WHERE event_id = ? LIMIT 1').bind(eventId).first();
    return !!row;
  } catch (e) {
    // Before migration 0036 there is no play_groups table: no groups.
    if (/no such table|no such column|has no column/i.test(String(e?.message || e))) return false;
    throw e;
  }
}

// changes: [{ hole, saved }]. Returns a 403 Response or null.
export async function checkStartingHoles(context, eventId, changes, extra = '') {
  if (isOwner(context)) return null;
  const list = (changes || []).filter((c) => c && c.hole != null && Number(c.hole) !== 1
    && !(c.saved != null && Number(c.saved) === Number(c.hole)));
  if (!list.length) return null;
  const db = context.env.DB;
  const plan = await eventPlan(db, eventId);
  if (!plan.group || plan.trip) return null;
  const event = await db.prepare('SELECT start_type, shotgun_start FROM events WHERE id = ?').bind(eventId).first();
  const hasGroups = plan.features.play_groups ? await eventHasGroups(db, eventId) : false;
  const bad = list.some((c) => !startingHoleAllowed(plan, event, hasGroups, c.hole, c.saved));
  return bad ? denyBody(shotgunHoleBody(plan, extra)) : null;
}

// Clone / rematch: the hole to copy onto a new team. A rematch never fails
// over this; a hole the plan wouldn't allow is dropped.
export function cloneStartingHole(plan, owner, sourceEvent, sourceHasGroups, hole) {
  if (hole == null) return null;
  if (owner) return hole;
  return startingHoleAllowed(plan, sourceEvent, sourceHasGroups, hole) ? hole : null;
}
