import { logScoreChange } from '../../../../_audit.js';
import { isEventTokenExpired } from '../../../../_tokens.js';
import { newId, json, err, now } from '../../../../_shared.js';
import { validateHoleScores } from '../../../../_score_validate.js';
import { limitScoreWrite } from '../../../../_rate_limit.js';
import { freeExpiredReply, goneOrNotFound } from '../../../../_free_retention.js';
import { lockedWriteReply } from '../../../../_plan_hold.js';
import { loadScorer, groupTeamIds } from '../../../../_scorer.js';

export async function onRequestPost(context) {
  const limited = await limitScoreWrite(context, context.params.scorerToken);
  if (limited) return limited;
  const db = context.env.DB;
  const scorerToken = context.params.scorerToken;
  const body = await context.request.json();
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
    return err('Event is locked — scores cannot be changed', 403);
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

  const timestamp = now();
  const stmts = [];
  const auditPayloads = [];

  for (const s of checked.scores) {
    const strokes = s.strokes;

    const existing = await db.prepare(
      'SELECT id, strokes FROM hole_scores WHERE team_id = ? AND hole_number = ?'
    ).bind(s.team_id, holeNum).first();

    if (existing) {
      if (existing.strokes === strokes) continue;
      stmts.push(
        db.prepare(
          'UPDATE hole_scores SET strokes = ?, updated_at = ?, updated_by = ? WHERE id = ?'
        ).bind(strokes, timestamp, 'match_scorer', existing.id),
      );
      auditPayloads.push({
        team_id: s.team_id,
        hole_number: holeNum,
        before_strokes: existing.strokes,
        after_strokes: strokes,
        action: 'update',
      });
    } else {
      stmts.push(
        db.prepare(
          'INSERT INTO hole_scores (id, team_id, hole_number, strokes, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?)'
        ).bind(newId('hs_'), s.team_id, holeNum, strokes, timestamp, 'match_scorer'),
      );
      auditPayloads.push({
        team_id: s.team_id,
        hole_number: holeNum,
        after_strokes: strokes,
        action: 'create',
      });
    }
  }

  if (stmts.length > 0) {
    await db.batch(stmts);
    // Log audits after the batch lands so we don't pollute history on partial
    // failure. Each is logAudit-fire-and-forget so a missing audit table
    // can't break score writes.
    for (const a of auditPayloads) {
      await logScoreChange(db, {
        ...a,
        event_id: event.id,
        actor: 'match_scorer',
      });
    }
  }

  return json({ success: true, hole_number: holeNum, saved: stmts.length });
}
