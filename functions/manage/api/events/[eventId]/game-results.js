import { json, err } from '../../../../_shared.js';
import { loadGameResults } from '../../../../_event_results.js';
import { buildTally } from '../../../../_settle.js';
import { boardNow } from '../../../../api/public/org/[orgSlug]/event/[eventSlug]/leaderboard.js';
import { settleAllowed, TALLY_TITLE, TALLY_DISCLAIMER } from '../../../../_settle_policy.js';

export async function onRequestGet(context) {
  const db = context.env.DB;
  const eventId = context.params.eventId;

  const event = await db.prepare(
    `SELECT e.*, o.group_plan AS org_group_plan
       FROM events e LEFT JOIN organizations o ON o.id = e.org_id WHERE e.id = ?`
  ).bind(eventId).first();
  if (!event) return err('Event not found', 404);

  const { results: scores } = await db.prepare(
    'SELECT team_id, hole_number, strokes, updated_at FROM hole_scores WHERE team_id IN (SELECT id FROM teams WHERE event_id = ?) ORDER BY updated_at DESC'
  ).bind(eventId).all();
  const [{ results, betConfig, teams, blanks, pickedUp, noPlace, sooner }, board] = await Promise.all([loadGameResults(db, event, { scores }), boardNow(db, event, scores)]);

  // FL-21: the organizer sees the same points tally the scorer sees, read-only.
  const tally = settleAllowed(betConfig, event.org_group_plan) ? buildTally(results, betConfig, teams) : null;

  return json({
    event_type: event.event_type || 'tournament', results, bet_config: betConfig, board,
    blanks, picked_up: pickedUp, no_place: noPlace, sooner, // what finishing now decides
    tally: tally ? { ...tally, title: TALLY_TITLE, disclaimer: TALLY_DISCLAIMER } : null,
  });
}
