import { logScoreChange } from '../../../_audit.js';
import { isEventTokenExpired } from '../../../_tokens.js';
import { json, err, now } from '../../../_shared.js';
import { holeCell } from '../../../_cells.js';
import { writeTyped, upsertHoleScore, clearHoleScore, savedHole, cleanTap, cleanUndo, boxAnswer } from '../../../_typed.js';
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
    return err('Event is locked — scores cannot be changed', 403);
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

  const timestamp = now();

  const existing = await db.prepare(
    'SELECT id, strokes FROM hole_scores WHERE team_id = ? AND hole_number = ?'
  ).bind(team.id, holeNum).first();

  // FL-84: typed last wins (functions/_typed.js).
  const cell = holeCell(team.id, holeNum);
  // FL-86: a trip's day takes the date it's played.
  await datePlayedDay(db, event, [body.typed_at], !existing && !clears);
  const wrote = await writeTyped(db, event.id, [{
    cell, typed_at: body.typed_at, since: savedHole(team.id, holeNum), tap: cleanTap(body.tap), undo: cleanUndo(body.undo),
    was: db.prepare('SELECT strokes AS v FROM hole_scores WHERE team_id = ? AND hole_number = ?').bind(team.id, holeNum),
    write: (g) => [clears ? clearHoleScore(db, g, team.id, holeNum) : upsertHoleScore(db, g, team.id, holeNum, strokesNum, timestamp, 'team')],
  }]);
  if (wrote.won.has(cell) && (existing?.strokes ?? null) !== strokesNum) {
    await logScoreChange(db, {
      event_id: event.id,
      team_id: team.id,
      hole_number: holeNum,
      ...(existing ? { before_strokes: existing.strokes } : {}),
      ...(clears ? {} : { after_strokes: strokesNum }),
      actor: 'team',
      action: clears ? 'delete' : existing ? 'update' : 'create',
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
    cells: { [cell]: boxAnswer(cell, scoresMap[holeNum]?.strokes, wrote) },
  });
}
