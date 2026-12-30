import { json, err } from '../../../../_shared.js';
import { loadGameResults } from '../../../../_event_results.js';
import { buildTally } from '../../../../_settle.js';
import { settleAllowed, TALLY_TITLE, TALLY_DISCLAIMER } from '../../../../_settle_policy.js';

export async function onRequestGet(context) {
  const db = context.env.DB;
  const eventId = context.params.eventId;

  const event = await db.prepare(
    `SELECT e.id, e.holes, e.event_type, e.enabled_games_json, e.bet_config_json, e.shotgun_start,
            o.group_plan AS org_group_plan
       FROM events e LEFT JOIN organizations o ON o.id = e.org_id WHERE e.id = ?`
  ).bind(eventId).first();
  if (!event) return err('Event not found', 404);

  const { results, betConfig, teams } = await loadGameResults(db, event);

  // FL-21: the organizer sees the same points tally the scorer sees, read-only.
  const tally = settleAllowed(betConfig, event.org_group_plan) ? buildTally(results, betConfig, teams) : null;

  return json({
    event_type: event.event_type || 'tournament', results, bet_config: betConfig,
    tally: tally ? { ...tally, title: TALLY_TITLE, disclaimer: TALLY_DISCLAIMER } : null,
  });
}
