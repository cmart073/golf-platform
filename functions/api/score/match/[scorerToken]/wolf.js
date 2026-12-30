import { newId, json, err, now } from '../../../../_shared.js';
import { wolfCell } from '../../../../_cells.js';
import { writeTyped } from '../../../../_typed.js';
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
  const { hole_number, wolf_team_id, partner_team_id } = body;

  if (!hole_number || !wolf_team_id) return err('hole_number and wolf_team_id required');
  const holeNum = parseInt(hole_number);
  if (isNaN(holeNum)) return err('Invalid hole number');

  const scorer = await loadScorer(db, scorerToken, (col) => `SELECT id, holes, status, locked_at FROM events WHERE ${col} = ?`);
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
  if (holeNum < 1 || holeNum > event.holes) return err(`Hole must be 1-${event.holes}`);

  // Validate teams belong to this event
  const { results: teams } = await db.prepare('SELECT id FROM teams WHERE event_id = ?').bind(event.id).all();
  const validIds = new Set(teams.map(t => t.id));
  if (!validIds.has(wolf_team_id)) return err('Invalid wolf team');
  if (partner_team_id && !validIds.has(partner_team_id)) return err('Invalid partner team');
  if (partner_team_id === wolf_team_id) return err('Wolf cannot be their own partner');

  const ts = now();
  // FL-84: typed last wins (functions/_typed.js).
  const cell = wolfCell(holeNum);
  const { stamps } = await writeTyped(db, event.id, [{
    cell, typed_at: body.typed_at,
    write: (g) => [db.prepare(
      `INSERT INTO wolf_picks (id, event_id, hole_number, wolf_team_id, partner_team_id, created_at, updated_at)
       SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${g.sql}
       ON CONFLICT(event_id, hole_number) DO UPDATE SET
         wolf_team_id = excluded.wolf_team_id, partner_team_id = excluded.partner_team_id, updated_at = excluded.updated_at`
    ).bind(newId('wp_'), event.id, holeNum, wolf_team_id, partner_team_id || null, ts, ts, ...g.binds)],
  }]);
  const pick = await db.prepare('SELECT wolf_team_id, partner_team_id FROM wolf_picks WHERE event_id = ? AND hole_number = ?').bind(event.id, holeNum).first();

  return json({ success: true, hole_number: holeNum, cells: { [cell]: { v: pick || null, t: stamps[cell] ?? null } } });
}
