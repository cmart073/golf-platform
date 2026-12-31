// POST /api/score/:accessToken/players-hole
// Body: { hole_number, strokes: [player0, player1, ...] } (null = no score)
//   FL-84: with typed_at: [time or null, ...] beside it, only the players
//   that have a time were changed; the others are left alone. See
//   functions/_typed.js. FL-93: tap and undo are lists beside them too.
//
// Best ball and shamble. Stores each player's score, then writes the team
// score for the hole: the sum of the lowest `balls_counted` scores. The team
// row in hole_scores is what every leaderboard and game reads, so nothing
// else changes. Same locks and checks as /hole.
import { logScoreChange } from '../../../_audit.js';
import { isEventTokenExpired } from '../../../_tokens.js';
import { teamScoreFromPlayers } from '../../../_setup_checks.js';
import { newId, json, err } from '../../../_shared.js';
import { holeCell, playerCell } from '../../../_cells.js';
import { writeTyped, typedTime, savedHole, savedPlayer, cleanTap, cleanUndo, boxAnswer } from '../../../_typed.js';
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
  const typedAt = Array.isArray(body.typed_at) ? body.typed_at : null;
  // A blank with times beside it is "not changed here"; without times (a
  // page from before FL-84) it still means "clear this player".
  const changed = strokes.map((_, i) => i).filter((i) => !typedAt || typedAt[i] != null);
  if (changed.length === 0) return err('No player score to save');

  const readPlayers = async () => {
    const { results } = await db.prepare('SELECT player_index, strokes FROM player_hole_scores WHERE team_id = ? AND hole_number = ?').bind(team.id, holeNum).all();
    const list = [];
    for (const r of results || []) list[r.player_index] = r.strokes;
    return list;
  };
  // Refuse a total the scorecard can't hold before anything is saved.
  const merged = await readPlayers();
  for (const i of changed) merged[i] = strokes[i];
  const wouldBe = teamScoreFromPlayers(merged, count);
  if (wouldBe !== null && wouldBe > 20) return err('The team score for this hole is more than 20. Check the player scores.');

  const readTeam = () => db.prepare('SELECT strokes FROM hole_scores WHERE team_id = ? AND hole_number = ?').bind(team.id, holeNum).first();
  const existing = await readTeam();
  const lastTyped = Math.max(...changed.map((i) => typedTime(typedAt?.[i])));

  // FL-86: a trip's day takes the date it's played.
  await datePlayedDay(db, event, changed.map((i) => typedAt?.[i]), !existing && changed.some((i) => strokes[i] !== null));
  const clears = changed.some((i) => strokes[i] === null);
  const wrote = await writeTyped(db, event.id, [{
    // An organizer's fix of the team score from before FL-84 has its time too.
    cell: holeCell(team.id, holeNum), since: savedHole(team.id, holeNum, " AND updated_by = 'admin'"),
  }, ...changed.map((i) => ({
    cell: playerCell(team.id, holeNum, i),
    typed_at: typedAt?.[i],
    since: savedPlayer(team.id, holeNum, i),
    tap: cleanTap(body.tap?.[i]), undo: cleanUndo(body.undo?.[i]),
    was: db.prepare('SELECT strokes AS v FROM player_hole_scores WHERE team_id = ? AND hole_number = ? AND player_index = ?').bind(team.id, holeNum, i),
    write: (g) => [strokes[i] === null
      ? db.prepare(`DELETE FROM player_hole_scores WHERE team_id = ? AND hole_number = ? AND player_index = ? AND ${g.sql}`).bind(team.id, holeNum, i, ...g.binds)
      : db.prepare(
        `INSERT INTO player_hole_scores (id, team_id, hole_number, player_index, strokes, updated_at)
         SELECT ?, ?, ?, ?, ?, ? WHERE ${g.sql}
         ON CONFLICT(team_id, hole_number, player_index) DO UPDATE SET strokes = excluded.strokes, updated_at = excluded.updated_at`
      ).bind(newId('ps_'), team.id, holeNum, i, strokes[i], ts, ...g.binds)],
  }))], ({ stamps: on }) => [
    // The team score comes from every player's score as saved now, so two
    // phones that each enter a player add up right. Not enough scores yet:
    // leave the team score alone. An organizer's later fix stays.
    db.prepare(
      `INSERT INTO hole_scores (id, team_id, hole_number, strokes, updated_at, updated_by)
       SELECT ?1, ?2, ?3, t, ?4, 'team' FROM (
         SELECT SUM(s) AS t, COUNT(*) AS n FROM (
           SELECT strokes AS s FROM player_hole_scores WHERE team_id = ?2 AND hole_number = ?3 ORDER BY strokes LIMIT ?5))
       WHERE n = ?5 AND t <= 20
         ${on ? 'AND NOT EXISTS (SELECT 1 FROM score_stamps WHERE event_id = ?6 AND cell = ?7 AND typed_at > ?8)' : ''}
       ON CONFLICT(team_id, hole_number) DO UPDATE SET strokes = excluded.strokes, updated_at = excluded.updated_at, updated_by = excluded.updated_by
       WHERE hole_scores.strokes != excluded.strokes`
    ).bind(newId('hs_'), team.id, holeNum, ts, count, ...(on ? [event.id, holeCell(team.id, holeNum), lastTyped] : [])),
    // A player was cleared and too few are left to count (Undo, FL-93): the
    // team score they made goes too. An organizer's own score stays.
    ...(clears ? [db.prepare(
      `DELETE FROM hole_scores WHERE team_id = ?1 AND hole_number = ?2 AND updated_by = 'team'
         AND (SELECT COUNT(*) FROM player_hole_scores WHERE team_id = ?1 AND hole_number = ?2) < ?3`
    ).bind(team.id, holeNum, count)] : []),
  ]);

  const now = await readTeam();
  if (now?.strokes !== existing?.strokes) {
    await logScoreChange(db, {
      event_id: event.id, team_id: team.id, hole_number: holeNum,
      ...(existing ? { before_strokes: existing.strokes } : {}), ...(now ? { after_strokes: now.strokes } : {}),
      actor: 'team', action: !now ? 'delete' : existing ? 'update' : 'create',
    });
  }

  const players = await readPlayers();
  const cells = {};
  for (const i of changed) {
    const c = playerCell(team.id, holeNum, i);
    cells[c] = boxAnswer(c, players[i], wrote);
  }
  const { results: scores } = await db.prepare('SELECT hole_number, strokes, updated_at FROM hole_scores WHERE team_id = ? ORDER BY hole_number').bind(team.id).all();
  const scoresMap = {};
  scores.forEach((s) => { scoresMap[s.hole_number] = { strokes: s.strokes, updated_at: s.updated_at }; });
  return json({ success: true, team_score: teamScoreFromPlayers(players, count), scores: scoresMap, cells });
}
