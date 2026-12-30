// POST /api/score/:accessToken/your-hole
// Body: { hole_number: number, player_index: number | null }
// Sets or clears which teammate "owned" the hole in Jeff Martin.
// player_index = null clears the selection.
import { json, err, now } from '../../../_shared.js';
import { yourHoleCell } from '../../../_cells.js';
import { writeTyped, setYourHole } from '../../../_typed.js';
import { limitScoreWrite, readBody, BAD_BODY } from '../../../_rate_limit.js';
import { freeExpiredReply } from '../../../_free_retention.js';
import { lockedWriteReply } from '../../../_plan_hold.js';

export async function onRequestPost(context) {
  const limited = await limitScoreWrite(context, context.params.accessToken);
  if (limited) return limited;
  const db = context.env.DB;
  const accessToken = context.params.accessToken;
  const body = await readBody(context.request);
  if (!body) return err(BAD_BODY);
  const { hole_number, player_index } = body;

  const holeNum = parseInt(hole_number);
  if (!Number.isFinite(holeNum)) return err('hole_number required');

  const team = await db.prepare(
    'SELECT id, event_id, locked_at, players_json FROM teams WHERE access_token = ?'
  ).bind(accessToken).first();
  if (!team) return err('Invalid access token', 404);
  if (team.locked_at) return err('Your scores have been submitted and are locked', 403);

  const event = await db.prepare(
    'SELECT id, holes, status, locked_at FROM events WHERE id = ?'
  ).bind(team.event_id).first();
  if (!event) return err('Event not found', 404);
  const freeGone = await freeExpiredReply(db, event);
  if (freeGone) return freeGone;
  // FL-70: a held group that wasn't approved is read-only.
  const lockedGone = await lockedWriteReply(db, event);
  if (lockedGone) return lockedGone;
  if (event.locked_at || event.status === 'completed') {
    return err('Event is locked', 403);
  }
  if (event.status !== 'live') return err('Event is not live yet', 403);
  if (holeNum < 1 || holeNum > event.holes) return err(`Hole must be between 1 and ${event.holes}`);

  // Validate player_index against team's players_json roster
  let clearing = player_index === null || player_index === undefined || player_index === '';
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

  // Return updated map of hole -> player_index
  const { results } = await db.prepare(
    'SELECT hole_number, player_index FROM hole_your_holes WHERE team_id = ?'
  ).bind(team.id).all();
  const your_holes = {};
  (results || []).forEach(r => { your_holes[r.hole_number] = r.player_index; });

  return json({ success: true, your_holes, cells: { [cell]: { v: your_holes[holeNum] ?? null, t: stamps[cell] ?? null } } });
}
