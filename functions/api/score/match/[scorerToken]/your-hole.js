// POST /api/score/match/:scorerToken/your-hole
// Body: { team_id: string, hole_number: number, player_index: number | null }
// Match-scorer counterpart of /api/score/:accessToken/your-hole — sets
// (or clears) which teammate "owned" a hole for Jeff Martin scoring.

import { isEventTokenExpired } from '../../../../_tokens.js';
import { json, err, now, isText } from '../../../../_shared.js';
import { yourHoleCell } from '../../../../_cells.js';
import { writeTyped, setYourHole } from '../../../../_typed.js';
import { limitScoreWrite, readBody, BAD_BODY } from '../../../../_rate_limit.js';
import { freeExpiredReply, goneOrNotFound } from '../../../../_free_retention.js';
import { lockedWriteReply } from '../../../../_plan_hold.js';
import { loadScorer, mainLinkOnly } from '../../../../_scorer.js';

export async function onRequestPost(context) {
  const limited = await limitScoreWrite(context, context.params.scorerToken);
  if (limited) return limited;
  const db = context.env.DB;
  const scorerToken = context.params.scorerToken;
  const body = await readBody(context.request);
  if (!body) return err(BAD_BODY);
  const { team_id, hole_number, player_index } = body;

  if (!isText(team_id)) return err('team_id required');
  const holeNum = parseInt(hole_number);
  if (!Number.isFinite(holeNum)) return err('hole_number required');

  const scorer = await loadScorer(db, scorerToken, (col) => `SELECT * FROM events WHERE ${col} = ?`);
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
  if (isEventTokenExpired(event)) return err('Scorer link has expired', 410);
  if (holeNum < 1 || holeNum > event.holes) return err(`Hole must be 1-${event.holes}`);

  const team = await db.prepare(
    'SELECT id, event_id, players_json FROM teams WHERE id = ?',
  ).bind(team_id).first();
  if (!team || team.event_id !== event.id) return err('Team not found in this event', 404);

  const clearing = player_index === null || player_index === undefined || player_index === '';
  let playerIdx = null;
  if (!clearing) {
    playerIdx = parseInt(player_index);
    if (!Number.isFinite(playerIdx) || playerIdx < 0) return err('Invalid player_index');
    let roster = [];
    try { roster = JSON.parse(team.players_json || '[]'); } catch { roster = []; }
    if (playerIdx >= roster.length) return err('player_index out of range for team roster');
  }

  // FL-84: typed last wins (functions/_typed.js).
  const cell = yourHoleCell(team.id, holeNum);
  const { stamps } = await writeTyped(db, event.id, [{
    cell, typed_at: body.typed_at,
    write: (g) => [setYourHole(db, g, team.id, holeNum, playerIdx, now())],
  }]);

  const { results } = await db.prepare(
    'SELECT hole_number, player_index FROM hole_your_holes WHERE team_id = ?',
  ).bind(team.id).all();
  const your_holes = {};
  (results || []).forEach((r) => { your_holes[r.hole_number] = r.player_index; });

  return json({ success: true, team_id: team.id, your_holes, cells: { [cell]: { v: your_holes[holeNum] ?? null, t: stamps[cell] ?? null } } });
}
