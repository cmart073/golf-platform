// Rounds of a multi-day event.
//   GET  — list every round in the event's group, round 1 first.
//   POST — add the next round. Body: { date?: 'YYYY-MM-DD' }
//          Copies round 1's setup, holes, sponsors and teams. Teams get new
//          scoring links. Scores never copy.

import {
  MAX_ROUNDS, roundRoot, roundNumber, nextRoundName, roundSlug, addRoundStatements,
} from '../../../../_multiday.js';
import { newId, newToken, json, err } from '../../../../_shared.js';
import { copyPlayGroups } from '../../../../_play_groups.js';
import { eventPlan, checkFormat, checkTripDates } from '../../../../_plan_limits.js';

async function loadGroup(db, eventId) {
  const event = await db.prepare('SELECT * FROM events WHERE id = ?').bind(eventId).first();
  if (!event) return null;
  const rootId = roundRoot(event);
  const root = rootId === event.id ? event : await db.prepare('SELECT * FROM events WHERE id = ?').bind(rootId).first();
  if (!root) return null;
  const { results } = await db.prepare(
    'SELECT id, slug, name, date, status, round_number FROM events WHERE id = ? OR parent_event_id = ?',
  ).bind(root.id, root.id).all();
  const rounds = (results || [])
    .map((r) => ({ ...r, round_number: roundNumber(r) }))
    .sort((a, b) => a.round_number - b.round_number);
  return { event, root, rounds };
}

export async function onRequestGet(context) {
  try {
    const g = await loadGroup(context.env.DB, context.params.eventId);
    if (!g) return err('Event not found', 404);
    return json({ root_id: g.root.id, current_id: g.event.id, rounds: g.rounds });
  } catch (e) {
    console.error('[rounds]', e?.message || e);
    return err('Could not load the rounds. Please try again.', 500);
  }
}

export async function onRequestPost(context) {
  try {
    const db = context.env.DB;
    const body = await context.request.json().catch(() => ({}));
    const g = await loadGroup(db, context.params.eventId);
    if (!g) return err('Event not found', 404);
    const { root, rounds } = g;

    // FL-57: Free has a 72-hour life, so no round 2 (owner never blocked).
    const multiDayRefused = checkFormat(context, await eventPlan(db, root.id), { multi_day: true });
    if (multiDayRefused) return multiDayRefused;

    if (rounds.length >= MAX_ROUNDS) return err(`An event can have ${MAX_ROUNDS} rounds at most.`);
    const date = body.date == null || body.date === '' ? null : String(body.date);
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return err('Use a date like 2027-06-12.');
    // FL-69: a Trip pass has up to 4 days, all within one week.
    const tripRefused = await checkTripDates(context, db, root.id, { addDate: date, addRound: true });
    if (tripRefused) return tripRefused;

    const n = Math.max(...rounds.map((r) => r.round_number)) + 1;
    const { results: slugRows } = await db.prepare('SELECT slug FROM events WHERE org_id = ?').bind(root.org_id).all();
    const slug = roundSlug(root.slug, n, new Set((slugRows || []).map((r) => r.slug)));
    const id = newId('evt_');
    const { eventRow, teams, statements } = await addRoundStatements(db, {
      source: root, rootId: root.id, id, slug, name: nextRoundName(root.name, n, date), date, round: n,
      newId, newToken, createdAt: new Date().toISOString(),
    });
    await db.batch(statements);
    // FL-86: play groups come along with new links, like a rematch.
    await copyPlayGroups(db, root.id, id);
    return json({
      id, slug, name: eventRow.name, date, round_number: n, status: 'draft',
      teams_copied: teams,
    }, 201);
  } catch (e) {
    console.error('[rounds]', e?.message || e);
    return err('Could not add the round. Please try again.', 500);
  }
}
