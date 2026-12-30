// POST /api/score/match/:scorerToken/mulligan
// Body: { team_id, player_index, hole_number?, delta?: 1 | -1 }
// Match-scorer counterpart of /api/score/:accessToken/mulligan. Same
// per-block cap rules; just keyed by team_id from the body so a single
// scorer can manage every team's mulligans.

import { isEventTokenExpired } from '../../../../_tokens.js';
import { newId, json, err, now, isText } from '../../../../_shared.js';
import { addOnce, cleanOpId, opDone } from '../../../../_typed.js';
import { limitScoreWrite, readBody, BAD_BODY } from '../../../../_rate_limit.js';
import { freeExpiredReply, goneOrNotFound } from '../../../../_free_retention.js';
import { lockedWriteReply } from '../../../../_plan_hold.js';
import { loadScorer, groupTeamIds } from '../../../../_scorer.js';

function blockOf(hole) {
  if (hole <= 6) return 1;
  if (hole <= 12) return 2;
  return 3;
}

export async function onRequestPost(context) {
  const limited = await limitScoreWrite(context, context.params.scorerToken);
  if (limited) return limited;
  const db = context.env.DB;
  const scorerToken = context.params.scorerToken;
  const body = await readBody(context.request);
  if (!body) return err(BAD_BODY);
  const { team_id, player_index, hole_number, delta } = body;

  if (!isText(team_id)) return err('team_id required');
  const playerIdx = parseInt(player_index);
  if (!Number.isFinite(playerIdx) || playerIdx < 0) return err('player_index required');

  const d = delta === -1 ? -1 : 1;
  const holeNum = hole_number != null ? parseInt(hole_number) : null;

  const scorer = await loadScorer(db, scorerToken, (col) => `SELECT * FROM events WHERE ${col} = ?`);
  const event = scorer?.event || null;
  if (!event) return goneOrNotFound(db, { scorerToken: context.params.scorerToken }, 'Invalid scorer token');
  const freeGone = await freeExpiredReply(db, event);
  if (freeGone) return freeGone;
  // FL-70: a held group that wasn't approved is read-only.
  const lockedGone = await lockedWriteReply(db, event);
  if (lockedGone) return lockedGone;
  if (event.locked_at || event.status === 'completed') return err('Event is locked', 403);
  if (event.status !== 'live') return err('Event is not live yet', 403);
  if (isEventTokenExpired(event)) return err('Scorer link has expired', 410);

  const team = await db.prepare(
    'SELECT id, event_id, players_json FROM teams WHERE id = ?',
  ).bind(team_id).first();
  if (!team || team.event_id !== event.id) return err('Team not found in this event', 404);
  if (scorer.group && !(await groupTeamIds(db, scorer.group.id)).has(team.id)) {
    return err('That player isn\u2019t in your group');
  }

  let roster = [];
  try { roster = JSON.parse(team.players_json || '[]'); } catch { roster = []; }
  if (playerIdx >= roster.length) return err('player_index out of range for team roster');

  const timestamp = now();

  const existing = await db.prepare(
    'SELECT id, used_count, holes_used_json FROM team_mulligans WHERE team_id = ? AND player_index = ?',
  ).bind(team.id, playerIdx).first();

  let usedCount = existing?.used_count ?? 0;
  let holesUsed = [];
  if (existing?.holes_used_json) {
    try { holesUsed = JSON.parse(existing.holes_used_json); } catch { holesUsed = []; }
  }

  // FL-84: op_id comes from the phone, so a mulligan sent twice (the answer
  // to the first send was lost) counts once.
  const opId = cleanOpId(body.op_id);
  if (!(await opDone(db, event.id, opId))) {
    if (d === 1) {
      if (holeNum != null) {
        if (holeNum < 1 || holeNum > event.holes) return err(`Hole must be 1-${event.holes}`);
        const thisBlock = blockOf(holeNum);
        const blockCount = holesUsed.filter((h) => blockOf(h) === thisBlock).length;
        if (blockCount >= 2) {
          return err(`Player is already at the limit of 2 mulligans for holes ${thisBlock === 1 ? '1-6' : thisBlock === 2 ? '7-12' : '13-18'}`);
        }
        holesUsed = [...holesUsed, holeNum];
      } else {
        if (usedCount >= 6) return err('Player is already at the season cap of 6 mulligans');
      }
      usedCount += 1;
    } else {
      if (usedCount <= 0) return err('No mulligans to remove');
      usedCount -= 1;
      if (holeNum != null) {
        const idx = holesUsed.lastIndexOf(holeNum);
        if (idx >= 0) holesUsed.splice(idx, 1);
      } else if (holesUsed.length > 0) {
        holesUsed.pop();
      }
    }

    await addOnce(db, event.id, opId, [existing
      ? db.prepare(
        'UPDATE team_mulligans SET used_count = ?, holes_used_json = ?, updated_at = ? WHERE id = ?'
      ).bind(usedCount, JSON.stringify(holesUsed), timestamp, existing.id)
      : db.prepare(
        'INSERT INTO team_mulligans (id, team_id, player_index, used_count, holes_used_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).bind(newId('mul_'), team.id, playerIdx, usedCount, JSON.stringify(holesUsed), timestamp, timestamp)]);
  }

  const { results } = await db.prepare(
    'SELECT player_index, used_count, holes_used_json FROM team_mulligans WHERE team_id = ?',
  ).bind(team.id).all();
  const mulligans = {};
  (results || []).forEach((r) => {
    let holes = [];
    try { holes = JSON.parse(r.holes_used_json || '[]'); } catch { holes = []; }
    mulligans[r.player_index] = { used_count: r.used_count, holes_used: holes };
  });

  return json({ success: true, team_id: team.id, mulligans });
}
