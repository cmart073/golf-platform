// FL-86: a Trip pass runs its own days from the main scorer link. Day 2 to 4
// are rounds of one multi-day event (parent_event_id = Day 1), so the
// leaderboard keeps one total for the whole trip and the pass still counts
// as one event. The rules (4 days, one week) are in tripNextDay.
import { newId, newToken, json, err, now } from './_shared.js';
import { roundRoot, roundNumber, roundSlug, nextRoundName, redatedName, addRoundStatements } from './_multiday.js';
import { tripNextDay, TRIP_WINDOW_NOTE } from './_plan_limits.js';
import { cleanText, todayCT, roundLinks } from './_free_start.js';
import { copyPlayGroups } from './_play_groups.js';
import { logAudit } from './_audit.js';
import { shortDate } from './_pricing.js';
import { typedTime } from './_typed.js';

// Every round of the group, read at once: the trip's own days in order, and
// the web addresses already taken.
async function loadDays(db, event) {
  const { results } = await db.prepare(
    'SELECT id, slug, name, date, status, round_number, parent_event_id, scorer_token FROM events WHERE org_id = ?'
  ).bind(event.org_id).all();
  const root = roundRoot(event);
  const days = (results || []).filter((r) => r.id === root || r.parent_event_id === root)
    .map((r) => ({ ...r, round_number: roundNumber(r) }))
    .sort((a, b) => a.round_number - b.round_number);
  return { days, root: days.find((d) => d.id === root) || null, slugs: new Set((results || []).map((r) => r.slug)) };
}

// The day to open from an earlier day's card: the first later one still to
// be played, else the last one.
function laterDay(days, n) {
  const later = days.filter((d) => d.round_number > n && d.scorer_token);
  return later.find((d) => d.status !== 'completed') || later[later.length - 1] || null;
}

// What the main scorer link shows: which day this is, and what comes next.
export async function tripState(db, event, plan, today = todayCT()) {
  const { days } = await loadDays(db, event);
  const day = roundNumber(event);
  const open = laterDay(days, day);
  return {
    day,
    days: plan.trip_days,
    next: open
      ? { day: open.round_number, status: open.status, date: open.date, scorer_url: `/match/${open.scorer_token}` }
      : tripNextDay(plan, days, today),
  };
}

// Another course for the day: { name, pars } with 9 or 18 pars, or nothing.
export function cleanDayCourse(v) {
  if (v == null) return { course: null };
  if (typeof v !== 'object' || Array.isArray(v)) return { error: 'Invalid request' };
  const name = cleanText(v.name, 80);
  if (!name) return { error: 'Add the course name' };
  const pars = Array.isArray(v.pars) ? v.pars.map(Number) : [];
  if (pars.length !== 9 && pars.length !== 18) return { error: 'Give a par for each of the 9 or 18 holes' };
  if (!pars.every((p) => Number.isInteger(p) && p >= 3 && p <= 6)) return { error: 'Each par must be 3, 4, 5 or 6' };
  return { course: { name, pars } };
}

// { team id: whole number } for the next day, or null when one isn't.
function cleanStrokes(v) {
  if (v == null) return {};
  if (typeof v !== 'object' || Array.isArray(v)) return null;
  const list = Object.entries(v).slice(0, 200);
  return list.every(([, n]) => Number.isInteger(n) && n >= -10 && n <= 54) ? Object.fromEntries(list) : null;
}

// A trip is often set up days before it's played, and Day 1 is made with that
// day's date. So the trip's week starts when play does: a day whose date has
// passed takes the date its first score was typed. Until Day 1 is finished, a
// new hole two days or more later moves it again, so trying one hole at home
// doesn't use up the week. Only forward, never once a later day has scores.
// A later day keeps the date it was given, unless that's before Day 1.
//
// FL-88: the same for a round a group started itself (Free, Foursome, Crew,
// League): made on booking day or by a Rematch right after the last round, it
// counts on the day it's played. SITE_DATED: we gave that round its date. One
// an organizer set up has an address of its own and keeps the day they picked. So
// does a round whose date somebody changed by hand: its date isn't the one in its
// address any more, and the history has no move of ours to it (OUR_DATE).
// It moves again only while less than half of it is played, so a hole filled in
// later in the week leaves a played round where it is.
//
// Call before the save. typedAts: when each score was typed (this phone's
// word, see _typed.js). newHole: a box with no score yet is in the save.
// Never throws: a date must not stop a score.
const SITE_DATED = "events.slug GLOB 'round-20[0-9][0-9]-[0-9][0-9]-[0-9][0-9]*'";
const MOVED = 'Round dated the day it was played';
const OUR_DATE = `(date IS NULL OR date = substr(events.slug, 7, 10) OR EXISTS (SELECT 1 FROM audit_log a
  WHERE a.event_id = events.id AND a.reason = '${MOVED}' AND json_extract(a.after_json, '$.date') = events.date))`;
// An organizer's event called "Round 2027-01-09" gets an address like ours.
const THEIR_NAME = /^\s*round\W+20\d\d\W\d\d\W\d\d/i;
export async function datePlayedDay(db, event, typedAts, newHole, nowMs = Date.now()) {
  try {
    const day = todayCT(new Date(Math.min(...typedAts.map((t) => typedTime(t, nowMs)))));
    if (!newHole || (event.date && event.date >= day)) return;
    const scored = (where) => `EXISTS (SELECT 1 FROM hole_scores hs JOIN teams t ON t.id = hs.team_id JOIN events d ON d.id = t.event_id WHERE ${where})`;
    const r = await db.prepare(
      `UPDATE events SET date = ?1, name = ?2
        WHERE id = ?3 AND (date IS NULL OR date < ?1)
          AND ((EXISTS (SELECT 1 FROM organizations o WHERE o.id = events.org_id AND o.group_plan = 'trip')
                AND (parent_event_id IS NULL OR date IS NULL OR date < (SELECT p.date FROM events p WHERE p.id = events.parent_event_id))
                AND NOT ${scored('d.parent_event_id = ?3')})
            OR (${THEIR_NAME.test(event.name || '') ? '0' : SITE_DATED} AND ${OUR_DATE} AND EXISTS (SELECT 1 FROM organizations o WHERE o.id = events.org_id AND o.group_plan IN ('group_free', 'foursome', 'crew', 'league'))
                AND parent_event_id IS NULL AND NOT EXISTS (SELECT 1 FROM events c WHERE c.parent_event_id = ?3)
                AND (SELECT COUNT(DISTINCT hs.hole_number) FROM hole_scores hs JOIN teams t ON t.id = hs.team_id WHERE t.event_id = ?3) * 2 < COALESCE(holes, 18)))
          AND (NOT ${scored('d.id = ?3')} OR julianday(?1) - julianday(date) >= 2)`
    ).bind(day, redatedName(event.name, day), event.id).run();
    if (!Number(r?.meta?.changes)) return;
    await logAudit(db, {
      event_id: event.id, entity_type: 'event', entity_id: event.id, action: 'update',
      actor: 'match_scorer', before: { date: event.date }, after: { date: day }, reason: MOVED,
    });
  } catch (e) {
    console.error('[trip] date', String(e?.message || e));
  }
}

const refuse = (message) => json({ error: message, plan_limit: true }, 403);
const answer = (event, day, more, status) => json({ ok: true, day: day.round_number, ...more, ...roundLinks(event.org_slug, day.slug, day.scorer_token) }, status);

// POST { action: 'next_day', date?, course?: { name, pars }, strokes?: { team:
// n } } on a finished day. Same players, teams and games; the strokes too,
// unless they change them for a day with another number of holes. Tapped twice, or on two phones, or on
// an earlier day's card: answers the day that's already there.
export async function startNextDay(db, event, plan, body, today = todayCT()) {
  const n = roundNumber(event);
  const { days, root, slugs } = await loadDays(db, event);
  const open = laterDay(days, n);
  if (open) return answer(event, open, { existing: true }, 200);
  if (event.status !== 'completed') return err(`Finish Day ${n} first.`, 409);

  const next = tripNextDay(plan, days, today);
  if (next.problem) return refuse(next.message);
  const date = body.date == null || body.date === '' ? next.date : String(body.date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) return err('Pick a date for the next day.');
  if (date > next.max) return refuse(`${TRIP_WINDOW_NOTE} The last day you can pick is ${shortDate(next.max)}.`);
  if (date < next.min) return err(`Day ${next.day} can't be before Day ${n} (${shortDate(next.min)}).`);
  const c = cleanDayCourse(body.course);
  if (c.error) return err(c.error);

  const strokes = cleanStrokes(body.strokes);
  if (!strokes) return err('Strokes must be a whole number.');

  // The event's own columns only (the scorer's row also carries the group's).
  const source = await db.prepare('SELECT * FROM events WHERE id = ?').bind(event.id).first();
  const id = newId('evt_');
  const base = root || source;
  const extra = { announcement: null, announcement_updated_at: null, start_time: null };
  for (const k of Object.keys(extra)) if (!(k in source)) delete extra[k]; // before migrations 0025, 0026
  const courseStatements = [];
  if (c.course) {
    const known = await db.prepare('SELECT id FROM courses WHERE org_id = ? AND name = ?').bind(event.org_id, c.course.name).first();
    extra.course_id = known?.id || newId('crs_');
    extra.holes = c.course.pars.length;
    if (!known) {
      courseStatements.push(
        db.prepare('INSERT INTO courses (id, org_id, name) VALUES (?, ?, ?)').bind(extra.course_id, event.org_id, c.course.name),
        ...c.course.pars.map((par, i) => db.prepare('INSERT INTO course_holes (id, course_id, hole_number, par) VALUES (?, ?, ?, ?)')
          .bind(newId('ch_'), extra.course_id, i + 1, par)),
      );
    }
  }
  const { eventRow, statements } = await addRoundStatements(db, {
    source, rootId: roundRoot(event), id, date, round: next.day, status: 'live',
    // Two phones at once pick the same address, and the database takes one.
    slug: roundSlug(base.slug, next.day, slugs), name: nextRoundName(base.name, next.day, date),
    event: extra, holes: c.course ? c.course.pars.map((par, i) => ({ hole_number: i + 1, par })) : null,
    newId, newToken, createdAt: now(), strokes,
  });
  try {
    await db.batch([...courseStatements, ...statements]);
  } catch (e) {
    const other = laterDay((await loadDays(db, event)).days, n);
    if (other) return answer(event, other, { existing: true }, 200);
    throw e;
  }
  await copyPlayGroups(db, event.id, id);
  await logAudit(db, {
    event_id: id, entity_type: 'event', entity_id: id, action: 'create',
    actor: 'match_scorer', before: null, after: { next_day_of: event.id, round_number: next.day, date }, reason: 'Trip started its next day',
  });
  return answer(event, { ...eventRow, round_number: next.day }, {}, 201);
}
