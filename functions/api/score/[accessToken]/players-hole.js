// POST /api/score/:accessToken/players-hole
// Body: { hole_number, strokes: [player0, player1, ...] } (null = no score)
//   FL-84: with typed_at: [time or null, ...] beside it, only the players
//   that have a time were changed; the others are left alone. See
//   functions/_typed.js. FL-93: tap, undo and before are lists beside them too.
//
// Best ball and shamble. Stores each player's score, then writes the team
// score for the hole: the sum of the lowest `balls_counted` scores. The team
// row in hole_scores is what every leaderboard and game reads, so nothing
// else changes. Same locks and checks as /hole.
import { logScoreChange } from '../../../_audit.js';
import { isEventTokenExpired } from '../../../_tokens.js';
import { teamScoreFromPlayers } from '../../../_setup_checks.js';
import { json, err } from '../../../_shared.js';
import { playerCell } from '../../../_cells.js';
import { writeScores, bestBallTeam, holeBox, playerBox, boxSave, isScore, LOCKED } from '../../../_typed.js';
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
  if (event.locked_at || event.status === 'completed') return err(LOCKED, 403);
  if (isEventTokenExpired(event)) return err('This scorecard link has expired. Ask your organizer for a new link.', 410);
  if (event.status !== 'live') return err('Event is not live yet', 403);
  if (holeNum < 1 || holeNum > event.holes) return err(`Hole must be between 1 and ${event.holes}`);
  const count = Number(event.balls_counted) || 0;
  if (!count) return err('This event uses one score per team');

  const eventHole = await db.prepare('SELECT par FROM event_holes WHERE event_id = ? AND hole_number = ?').bind(event.id, holeNum).first();
  if (!eventHole) return err('Hole not configured for this event');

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
  const sent = (i) => ({ typed_at: typedAt?.[i], tap: body.tap?.[i], undo: body.undo?.[i], before: body.before?.[i] });
  const typedNow = changed.filter((i) => isScore(sent(i))); // the others only take a tap back
  // Refuse a total the scorecard can't hold before anything is saved.
  const had = await readPlayers();
  const merged = [...had];
  for (const i of typedNow) merged[i] = strokes[i];
  const wouldBe = teamScoreFromPlayers(merged, count);
  if (wouldBe !== null && wouldBe > 20) return err('The team score for this hole is more than 20. Check the player scores.');

  const readTeam = () => db.prepare('SELECT strokes FROM hole_scores WHERE team_id = ? AND hole_number = ?').bind(team.id, holeNum).first();
  const existing = await readTeam();

  // FL-86, FL-88: the round takes the date it's played.
  await datePlayedDay(db, event, changed.map((i) => typedAt?.[i]), !existing && typedNow.some((i) => strokes[i] !== null));
  const saved = await writeScores(db, event.id, [
    // An organizer's own team score is remembered too, and so are the other
    // players' scores from before FL-93, to know which was typed last.
    { box: holeBox(team.id, holeNum, 'team', " AND updated_by = 'admin'") },
    ...had.flatMap((v, i) => (v == null || changed.includes(i) ? [] : [{ box: playerBox(team.id, holeNum, i) }])),
    ...changed.map((i) => boxSave(playerBox(team.id, holeNum, i), strokes[i], sent(i))),
  ], (on) => bestBallTeam(db, event.id, team.id, holeNum, count, changed.map((i) => playerCell(team.id, holeNum, i)), on));
  if (saved.closed) return err(LOCKED, 403);
  const { cells } = saved;

  const now = await readTeam();
  if (now?.strokes !== existing?.strokes) {
    await logScoreChange(db, {
      event_id: event.id, team_id: team.id, hole_number: holeNum,
      ...(existing ? { before_strokes: existing.strokes } : {}), ...(now ? { after_strokes: now.strokes } : {}),
      actor: 'team', action: !now ? 'delete' : existing ? 'update' : 'create',
    });
  }

  const players = await readPlayers();
  const { results: scores } = await db.prepare('SELECT hole_number, strokes, updated_at FROM hole_scores WHERE team_id = ? ORDER BY hole_number').bind(team.id).all();
  const scoresMap = {};
  scores.forEach((s) => { scoresMap[s.hole_number] = { strokes: s.strokes, updated_at: s.updated_at }; });
  return json({ success: true, team_score: teamScoreFromPlayers(players, count), scores: scoresMap, cells });
}
