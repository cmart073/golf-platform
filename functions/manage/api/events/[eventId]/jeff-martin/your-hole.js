// POST /manage/api/events/:eventId/jeff-martin/your-hole
// Body: { team_id: string, hole_number: number, player_index: number | null }
// Admin override — ignores team/event locks.
import { json, err, now } from '../../../../../_shared.js';
import { yourHoleCell } from '../../../../../_cells.js';
import { writeAsNow, setYourHole, OPEN } from '../../../../../_typed.js';

export async function onRequestPost(context) {
  const db = context.env.DB;
  const eventId = context.params.eventId;
  const body = await context.request.json();
  const { team_id, hole_number, player_index } = body;

  if (!team_id) return err('team_id required');
  const holeNum = parseInt(hole_number);
  if (!Number.isFinite(holeNum)) return err('hole_number required');

  // Verify team belongs to this event
  const team = await db.prepare(
    'SELECT id, players_json FROM teams WHERE id = ? AND event_id = ?'
  ).bind(team_id, eventId).first();
  if (!team) return err('Team not found for this event', 404);

  let clearing = player_index === null || player_index === undefined || player_index === '';
  let playerIdx = null;
  if (!clearing) {
    playerIdx = parseInt(player_index);
    if (!Number.isFinite(playerIdx) || playerIdx < 0) return err('Invalid player_index');
    let roster = [];
    try { roster = JSON.parse(team.players_json || '[]'); } catch { roster = []; }
    if (playerIdx >= roster.length) return err('player_index out of range for team roster');
  }

  const timestamp = now();

  // FL-84: with its time, so an older tap from a phone can't undo it.
  await writeAsNow(db, eventId, yourHoleCell(team.id, holeNum), [
    setYourHole(db, OPEN, team.id, holeNum, clearing ? null : playerIdx, timestamp),
  ]);

  return json({ success: true });
}
