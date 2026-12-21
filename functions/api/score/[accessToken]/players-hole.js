// POST /api/score/:accessToken/players-hole
// Body: { hole_number, strokes: [player0, player1, ...] } (null = no score)
//
// Best ball and shamble. Stores each player's score, then writes the team
// score for the hole: the sum of the lowest `balls_counted` scores. The team
// row in hole_scores is what every leaderboard and game reads, so nothing
// else changes. Same locks and checks as /hole.
import { logScoreChange } from '../../../_audit.js';
import { isEventTokenExpired } from '../../../_tokens.js';
import { teamScoreFromPlayers } from '../../../_setup_checks.js';
import { newId, json, err } from '../../../_shared.js';
import { limitScoreWrite } from '../../../_rate_limit.js';
import { freeExpiredReply } from '../../../_free_retention.js';
import { lockedWriteReply } from '../../../_plan_hold.js';

export async function onRequestPost(context) {
  const limited = await limitScoreWrite(context, context.params.accessToken);
  if (limited) return limited;
  const db = context.env.DB;
  const accessToken = context.params.accessToken;
  let body;
  try { body = await context.request.json(); } catch { return err('Invalid JSON'); }
  const holeNum = parseInt(body.hole_number);
  if (isNaN(holeNum)) return err('hole_number required');
  if (!Array.isArray(body.strokes) || body.strokes.length === 0 || body.strokes.length > 8) return err('strokes must be a list of player scores');
  const strokes = body.strokes.map((s) => (s === null || s === '' || s === undefined ? null : parseInt(s)));
  if (strokes.some((s) => s !== null && (isNaN(s) || s < 1 || s > 20))) return err('Strokes must be 1-20');

  const team = await db.prepare('SELECT id, event_id, locked_at FROM teams WHERE access_token = ?').bind(accessToken).first();
  if (!team) return err('Invalid access token', 404);
  if (team.locked_at) return err('Your scores have been submitted and are locked', 403);

  const event = await db.prepare('SELECT * FROM events WHERE id = ?').bind(team.event_id).first();
  if (!event) return err('Event not found', 404);
  const freeGone = await freeExpiredReply(db, event);
  if (freeGone) return freeGone;
  // FL-70: a held group that wasn't approved is read-only.
  const lockedGone = await lockedWriteReply(db, event);
  if (lockedGone) return lockedGone;
  if (event.locked_at || event.status === 'completed') return err('Event is locked — scores cannot be changed', 403);
  if (isEventTokenExpired(event)) return err('This scorecard link has expired. Ask your organizer for a new link.', 410);
  if (event.status !== 'live') return err('Event is not live yet', 403);
  if (holeNum < 1 || holeNum > event.holes) return err(`Hole must be between 1 and ${event.holes}`);
  const count = Number(event.balls_counted) || 0;
  if (!count) return err('This event uses one score per team');

  const eventHole = await db.prepare('SELECT par FROM event_holes WHERE event_id = ? AND hole_number = ?').bind(event.id, holeNum).first();
  if (!eventHole) return err('Hole not configured for this event');

  const ts = new Date().toISOString();
  const stmts = [];
  strokes.forEach((s, i) => {
    if (s === null) {
      stmts.push(db.prepare('DELETE FROM player_hole_scores WHERE team_id = ? AND hole_number = ? AND player_index = ?').bind(team.id, holeNum, i));
    } else {
      stmts.push(db.prepare(
        `INSERT INTO player_hole_scores (id, team_id, hole_number, player_index, strokes, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(team_id, hole_number, player_index) DO UPDATE SET strokes = excluded.strokes, updated_at = excluded.updated_at`
      ).bind(newId('ps_'), team.id, holeNum, i, s, ts));
    }
  });
  await db.batch(stmts);

  // Not enough player scores yet: keep them, leave the team score alone.
  const teamScore = teamScoreFromPlayers(strokes, count);
  if (teamScore !== null && teamScore > 20) return err('The team score for this hole is more than 20. Check the player scores.');
  const existing = await db.prepare('SELECT id, strokes FROM hole_scores WHERE team_id = ? AND hole_number = ?').bind(team.id, holeNum).first();
  if (teamScore === null) {
    // nothing to write for the team yet
  } else if (existing) {
    if (existing.strokes !== teamScore) {
      await db.prepare('UPDATE hole_scores SET strokes = ?, updated_at = ?, updated_by = ? WHERE id = ?').bind(teamScore, ts, 'team', existing.id).run();
      await logScoreChange(db, { event_id: event.id, team_id: team.id, hole_number: holeNum, before_strokes: existing.strokes, after_strokes: teamScore, actor: 'team', action: 'update' });
    }
  } else {
    await db.prepare('INSERT INTO hole_scores (id, team_id, hole_number, strokes, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?)').bind(newId('hs_'), team.id, holeNum, teamScore, ts, 'team').run();
    await logScoreChange(db, { event_id: event.id, team_id: team.id, hole_number: holeNum, after_strokes: teamScore, actor: 'team', action: 'create' });
  }

  const { results: scores } = await db.prepare('SELECT hole_number, strokes, updated_at FROM hole_scores WHERE team_id = ? ORDER BY hole_number').bind(team.id).all();
  const scoresMap = {};
  scores.forEach((s) => { scoresMap[s.hole_number] = { strokes: s.strokes, updated_at: s.updated_at }; });
  return json({ success: true, team_score: teamScore, scores: scoresMap });
}
