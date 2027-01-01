import { newId, json, err, now, isText } from '../../../../_shared.js';
import { addOnce, cleanOpId, opDone } from '../../../../_typed.js';
import { limitScoreWrite, readBody, BAD_BODY } from '../../../../_rate_limit.js';
import { freeExpiredReply, goneOrNotFound } from '../../../../_free_retention.js';
import { lockedWriteReply } from '../../../../_plan_hold.js';
import { pressProblem } from '../../../../_game_scoring.js';
import { pressedBySide, SIDE_PRESSED } from '../../../../_sides.js';
import { loadScorer, mainLinkOnly } from '../../../../_scorer.js';

export async function onRequestPost(context) {
  const limited = await limitScoreWrite(context, context.params.scorerToken);
  if (limited) return limited;
  const db = context.env.DB;
  const scorerToken = context.params.scorerToken;
  const body = await readBody(context.request);
  if (!body) return err(BAD_BODY);
  const { team_id, game_type, hole_number } = body;

  if (!isText(team_id) || !isText(game_type, 40) || !hole_number) return err('team_id, game_type, hole_number required');

  const scorer = await loadScorer(db, scorerToken, (col) => `SELECT id, holes, status, locked_at, enabled_games_json, bet_config_json FROM events WHERE ${col} = ?`);
  const event = scorer?.event || null;
  if (scorer?.group) return mainLinkOnly();
  if (!event) return goneOrNotFound(db, { scorerToken: context.params.scorerToken }, 'Invalid scorer token');
  const freeGone = await freeExpiredReply(db, event);
  if (freeGone) return freeGone;
  // FL-70: a held group that wasn't approved is read-only.
  const lockedGone = await lockedWriteReply(db, event);
  if (lockedGone) return lockedGone;
  if (event.locked_at || event.status === 'completed') return err('Event is locked', 403);
  if (event.status !== 'live') return err('Event is not live yet', 403);

  const problem = pressProblem(event, game_type, hole_number);
  if (problem) return err(problem);

  const team = await db.prepare('SELECT id FROM teams WHERE id = ? AND event_id = ?').bind(team_id, event.id).first();
  if (!team) return err('Team not found in event', 404);

  // FAIR-79: one press for a side, also from two phones. This phone's own press
  // sent again after a lost answer is the same one.
  if (await pressedBySide(db, event, team_id, game_type, hole_number)) {
    const mine = await opDone(db, event.id, cleanOpId(body.op_id));
    return json({ success: true, action: 'press', game_type, hole_number: Number(hole_number), ...(mine ? {} : { already: true, note: SIDE_PRESSED }) });
  }

  const ts = now();
  const betId = newId('bet_');
  // FL-84: op_id comes from the phone, so a press sent twice counts once.
  await addOnce(db, event.id, cleanOpId(body.op_id), [db.prepare(
    `INSERT INTO event_bets (id, event_id, bet_type, game_type, team_id, hole_number, value, created_at, updated_at)
     VALUES (?, ?, 'press', ?, ?, ?, 1, ?, ?)`
  ).bind(betId, event.id, game_type, team_id, Number(hole_number), ts, ts)]);

  return json({ success: true, id: betId, action: 'press', game_type, hole_number: Number(hole_number) });
}
