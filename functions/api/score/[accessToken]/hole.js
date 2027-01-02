import { logScoreChange } from '../../../_audit.js';
import { isEventTokenExpired } from '../../../_tokens.js';
import { json, err } from '../../../_shared.js';
import { holeCell } from '../../../_cells.js';
import { writeScores, holeBox, boxSave, isScore, LOCKED } from '../../../_typed.js';
import { parseStrokes } from '../../../_score_validate.js';
import { limitScoreWrite, readBody, BAD_BODY } from '../../../_rate_limit.js';
import { freeExpiredReply } from '../../../_free_retention.js';
import { lockedWriteReply } from '../../../_plan_hold.js';
import { datePlayedDay } from '../../../_trip.js';

export async function onRequestPost(context) {
  const limited = await limitScoreWrite(context, context.params.accessToken);
  if (limited) return limited;
  const db = context.env.DB;
  const accessToken = context.params.accessToken;
  const body = await readBody(context.request);
  if (!body) return err(BAD_BODY);
  const { hole_number, strokes } = body;

  // FL-93: null with a typed time beside it clears the hole.
  const clears = strokes === null && body.typed_at != null;
  if (!hole_number || (!clears && (strokes == null || strokes === ''))) return err('hole_number and strokes required');
  const holeNum = parseInt(hole_number);
  if (isNaN(holeNum)) return err('Invalid numbers');
  const strokesNum = clears ? null : parseStrokes(strokes);
  if (!clears && strokesNum == null) return err('Strokes must be 1-20');

  const team = await db.prepare(
    'SELECT id, event_id, locked_at FROM teams WHERE access_token = ?'
  ).bind(accessToken).first();
  if (!team) return err('Invalid access token', 404);

  // Check TEAM lock (golfer submitted)
  if (team.locked_at) {
    return err('Your scores have been submitted and are locked', 403);
  }

  const event = await db.prepare(
    'SELECT * FROM events WHERE id = ?'
  ).bind(team.event_id).first();
  if (!event) return err('Event not found', 404);
  const freeGone = await freeExpiredReply(db, event);
  if (freeGone) return freeGone;
  // FL-70: a held group that wasn't approved is read-only.
  const lockedGone = await lockedWriteReply(db, event);
  if (lockedGone) return lockedGone;

  // Check EVENT lock
  if (event.locked_at || event.status === 'completed') {
    return err(LOCKED, 403);
  }

  // Check token expiry (V2). Pre-0009 events have token_expires_at undefined
  // and isEventTokenExpired returns false, so legacy behavior is unchanged.
  if (isEventTokenExpired(event)) {
    return err('This scorecard link has expired. Ask your organizer for a new link.', 410);
  }

  // Check event is live
  if (event.status !== 'live') {
    return err('Event is not live yet', 403);
  }

  if (holeNum < 1 || holeNum > event.holes) {
    return err(`Hole must be between 1 and ${event.holes}`);
  }

  const eventHole = await db.prepare(
    'SELECT par FROM event_holes WHERE event_id = ? AND hole_number = ?'
  ).bind(event.id, holeNum).first();
  if (!eventHole) return err('Hole not configured for this event');

  const existing = await db.prepare(
    'SELECT id FROM hole_scores WHERE team_id = ? AND hole_number = ?'
  ).bind(team.id, holeNum).first();

  // FL-84: typed last wins. FL-93: Undo (functions/_typed.js).
  const cell = holeCell(team.id, holeNum);
  // FL-86, FL-88: the round takes the date it's played.
  await datePlayedDay(db, event, [body.typed_at], !existing && !clears && isScore(body));
  const saved = await writeScores(db, event.id, [boxSave(holeBox(team.id, holeNum, 'team'), strokesNum, body)]);
  if (saved.closed) return err(LOCKED, 403);
  const { cells, changes } = saved;
  for (const c of changes) {
    await logScoreChange(db, {
      event_id: event.id,
      team_id: team.id,
      hole_number: holeNum,
      ...(c.before === null ? {} : { before_strokes: c.before }),
      ...(c.after === null ? {} : { after_strokes: c.after }),
      actor: 'team',
      action: c.after === null ? 'delete' : c.before === null ? 'create' : 'update',
    });
  }

  const { results: scores } = await db.prepare(
    'SELECT hole_number, strokes, updated_at FROM hole_scores WHERE team_id = ? ORDER BY hole_number'
  ).bind(team.id).all();

  const scoresMap = {};
  scores.forEach(s => {
    scoresMap[s.hole_number] = { strokes: s.strokes, updated_at: s.updated_at };
  });

  // cells: what the server holds now for the box this save was about.
  return json({
    success: true,
    scores: scoresMap,
    cells: { [cell]: cells[cell] },
  });
}
