import { newId, json, err, now } from '../../../../_shared.js';
import { gameCell } from '../../../../_cells.js';
import { writeTyped } from '../../../../_typed.js';
import { limitScoreWrite } from '../../../../_rate_limit.js';
import { freeExpiredReply, goneOrNotFound } from '../../../../_free_retention.js';
import { lockedWriteReply } from '../../../../_plan_hold.js';
import { loadScorer, mainLinkOnly } from '../../../../_scorer.js';

export async function onRequestPost(context) {
  const limited = await limitScoreWrite(context, context.params.scorerToken);
  if (limited) return limited;
  const db = context.env.DB;
  const scorerToken = context.params.scorerToken;
  const body = await context.request.json();
  const { hole_number, bingo, bango, bongo } = body;

  if (!hole_number) return err('hole_number required');
  const holeNum = parseInt(hole_number);
  if (isNaN(holeNum)) return err('Invalid hole number');

  // Validate event via scorer_token
  const scorer = await loadScorer(db, scorerToken, (col) => `SELECT id, holes, status, locked_at, enabled_games_json FROM events WHERE ${col} = ?`);
  const event = scorer?.event || null;
  if (scorer?.group) return mainLinkOnly();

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
  if (holeNum < 1 || holeNum > event.holes) {
    return err(`Hole must be between 1 and ${event.holes}`);
  }

  // Verify BBB is enabled
  let enabledGames = ['stroke_play'];
  try { enabledGames = JSON.parse(event.enabled_games_json); } catch {}
  const hasBBB = enabledGames.includes('bingo') && enabledGames.includes('bango') && enabledGames.includes('bongo');
  if (!hasBBB) return err('Bingo Bango Bongo is not enabled for this event');

  // Get valid team IDs
  const { results: teams } = await db.prepare(
    'SELECT id FROM teams WHERE event_id = ?'
  ).bind(event.id).all();
  const validTeamIds = new Set(teams.map(t => t.id));

  // FL-84: with typed_at: { bingo: time, ... }, only the games that have a
  // time were tapped, and typed last wins (functions/_typed.js). Without it
  // (a page loaded before this), all three are set as sent.
  const typedAt = body.typed_at && typeof body.typed_at === 'object' ? body.typed_at : null;
  const base = body.base && typeof body.base === 'object' ? body.base : {};
  const picks = { bingo, bango, bongo };
  const games = Object.keys(picks).filter((g) => !typedAt || typedAt[g] != null);
  if (games.length === 0) return err('Nothing to save');

  const timestamp = now();
  // The match scorer gives 1 point to one team per hole and game. No team
  // clears it.
  const { stamps } = await writeTyped(db, event.id, games.map((gameType) => ({
    cell: gameCell(holeNum, gameType),
    typed_at: typedAt?.[gameType],
    base: base[gameType],
    write: (g) => {
      const teamId = picks[gameType];
      const stmts = [db.prepare(
        `DELETE FROM game_points WHERE event_id = ? AND hole_number = ? AND game_type = ? AND ${g.sql}`
      ).bind(event.id, holeNum, gameType, ...g.binds)];
      if (teamId && validTeamIds.has(teamId)) {
        stmts.push(db.prepare(
          `INSERT INTO game_points (id, event_id, team_id, hole_number, game_type, points, created_at, updated_at)
           SELECT ?, ?, ?, ?, ?, 1, ?, ? WHERE ${g.sql}`
        ).bind(newId('gp_'), event.id, teamId, holeNum, gameType, timestamp, timestamp, ...g.binds));
      }
      return stmts;
    },
  })));

  const { results: rows } = await db.prepare(
    "SELECT game_type, team_id FROM game_points WHERE event_id = ? AND hole_number = ? AND points > 0 AND game_type IN ('bingo','bango','bongo')"
  ).bind(event.id, holeNum).all();
  const holds = Object.fromEntries((rows || []).map((r) => [r.game_type, r.team_id]));
  const cells = {};
  for (const g of games) {
    const c = gameCell(holeNum, g);
    cells[c] = { v: holds[g] ?? null, t: stamps[c] ?? null };
  }
  return json({ success: true, hole_number: holeNum, cells });
}
