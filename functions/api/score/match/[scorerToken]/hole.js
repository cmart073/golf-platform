import { logScoreChange } from '../../../../_audit.js';
import { isEventTokenExpired } from '../../../../_tokens.js';
import { json, err } from '../../../../_shared.js';
import { holeCell } from '../../../../_cells.js';
import { writeScores, holeBox, boxSave, isScore, LOCKED } from '../../../../_typed.js';
import { validateHoleScores } from '../../../../_score_validate.js';
import { limitScoreWrite, readBody, BAD_BODY } from '../../../../_rate_limit.js';
import { freeExpiredReply, goneOrNotFound } from '../../../../_free_retention.js';
import { lockedWriteReply } from '../../../../_plan_hold.js';
import { loadScorer, groupTeamIds } from '../../../../_scorer.js';
import { datePlayedDay } from '../../../../_trip.js';

export async function onRequestPost(context) {
  const limited = await limitScoreWrite(context, context.params.scorerToken);
  if (limited) return limited;
  const db = context.env.DB;
  const scorerToken = context.params.scorerToken;
  const body = await readBody(context.request);
  if (!body) return err(BAD_BODY);
  const { hole_number, scores } = body;

  if (!hole_number || !Array.isArray(scores) || scores.length === 0) {
    return err('hole_number and scores[] required');
  }

  const holeNum = parseInt(hole_number);
  if (isNaN(holeNum)) return err('Invalid hole number');

  // Validate event via scorer_token
  const scorer = await loadScorer(db, scorerToken, (col) => `SELECT * FROM events WHERE ${col} = ?`);
  const event = scorer?.event || null;

  if (!event) return goneOrNotFound(db, { scorerToken: context.params.scorerToken }, 'Invalid scorer token');
  const freeGone = await freeExpiredReply(db, event);
  if (freeGone) return freeGone;
  // FL-70: a held group that wasn't approved is read-only.
  const lockedGone = await lockedWriteReply(db, event);
  if (lockedGone) return lockedGone;
  if (event.locked_at || event.status === 'completed') {
    return err(LOCKED, 403);
  }
  if (event.status !== 'live') {
    return err('Event is not live yet', 403);
  }
  if (isEventTokenExpired(event)) {
    return err('This scorer link has expired. Ask your organizer for a new link.', 410);
  }
  if (holeNum < 1 || holeNum > event.holes) {
    return err(`Hole must be between 1 and ${event.holes}`);
  }

  // Verify the hole exists
  const eventHole = await db.prepare(
    'SELECT par FROM event_holes WHERE event_id = ? AND hole_number = ?'
  ).bind(event.id, holeNum).first();
  if (!eventHole) return err('Hole not configured for this event');

  // Get all teams for this event to validate team_ids
  const { results: teams } = await db.prepare(
    'SELECT id, team_name FROM teams WHERE event_id = ?'
  ).bind(event.id).all();

  // FL-50: a group link writes only its own players.
  let allowedTeams = teams;
  if (scorer.group) {
    const mine = await groupTeamIds(db, scorer.group.id);
    allowedTeams = teams.filter(t => mine.has(t.id));
    const known = new Set(teams.map(t => t.id));
    if (scores.some(s => s && known.has(s.team_id) && !mine.has(s.team_id))) {
      return err('That player isn\u2019t in your group');
    }
  }

  // Check every score before writing any: a bad one fails the whole hole
  // instead of being skipped while the reply says "saved".
  const checked = validateHoleScores(scores, allowedTeams);
  if (!checked.ok) return err(checked.error);

  // When each box was typed (FL-84), and which tap it was (FL-93).
  const typed = new Map(scores.map((s) => [s.team_id, s]));
  const ids = checked.scores.map((s) => s.team_id);
  const { results: had } = await db.prepare(
    `SELECT team_id FROM hole_scores WHERE hole_number = ? AND team_id IN (${ids.map(() => '?').join(',')})`
  ).bind(holeNum, ...ids).all();
  const before = new Set((had || []).map((r) => r.team_id));

  // FL-86, FL-88: the round takes the date it's played.
  await datePlayedDay(db, event, ids.map((id) => typed.get(id).typed_at), checked.scores.some((s) => s.strokes !== null && !before.has(s.team_id) && isScore(typed.get(s.team_id))));
  const saved = await writeScores(db, event.id, checked.scores.map((s) => boxSave(holeBox(s.team_id, holeNum, 'match_scorer'), s.strokes, typed.get(s.team_id))));
  if (saved.closed) return err(LOCKED, 403);
  const { cells, changes } = saved;

  // Log after the batch lands, so a failed write leaves no history.
  for (const c of changes) {
    await logScoreChange(db, {
      event_id: event.id,
      team_id: ids.find((id) => holeCell(id, holeNum) === c.cell),
      hole_number: holeNum,
      ...(c.before === null ? {} : { before_strokes: c.before }),
      ...(c.after === null ? {} : { after_strokes: c.after }),
      actor: 'match_scorer',
      action: c.after === null ? 'delete' : c.before === null ? 'create' : 'update',
    });
  }

  // cells: what the server holds now for each box in this save.
  return json({ success: true, hole_number: holeNum, saved: changes.length, cells });
}
