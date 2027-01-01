// DELETE /manage/api/events/:eventId/teams/:teamId
// Removes a team and all associated scores, game points, and mulligan data.
import { json, err } from '../../../../../../_shared.js';
import { logAudit } from '../../../../../../_audit.js';
import { keepGolfer, readPartners, setSides } from '../../../../../../_partners.js';

export async function onRequestDelete(context) {
  const db = context.env.DB;
  const { eventId, teamId } = context.params;

  const team = await db.prepare(
    `SELECT id, team_name, players_json, handicap_strokes, (SELECT COUNT(*) FROM hole_scores WHERE team_id = teams.id) AS scores
       FROM teams WHERE id = ? AND event_id = ?`
  ).bind(teamId, eventId).first();
  if (!team) return err('Team not found', 404);

  // FAIR-79: a match between sides goes on without a golfer. What they scored,
  // their strokes and their presses stay in it (R&A Rules, Appendix C); every
  // other game drops them, as before. Nobody has a score yet: no sides then, and
  // the card asks again.
  const event = await db.prepare('SELECT id, bet_config_json FROM events WHERE id = ?').bind(eventId).first();
  const { results: all } = await db.prepare('SELECT id, team_name, (SELECT COUNT(*) FROM hole_scores WHERE team_id = teams.id) AS scores FROM teams WHERE event_id = ?').bind(eventId).all();
  const sides = readPartners(event, all || []);
  let config = null;
  if (sides?.golfers.some((g) => g.id === teamId)) {
    if (all.some((t) => t.scores) || sides.golfers.some((g) => g.gone)) {
      const [{ results: scores }, { results: presses }] = await Promise.all([
        db.prepare('SELECT hole_number, strokes FROM hole_scores WHERE team_id = ?').bind(teamId).all(),
        db.prepare("SELECT game_type, hole_number FROM event_bets WHERE event_id = ? AND team_id = ? AND bet_type = 'press'").bind(eventId, teamId).all(),
      ]);
      config = keepGolfer(event.bet_config_json, team, scores || [], presses || []);
    } else config = setSides(event.bet_config_json, null);
  }

  // Delete all associated data then the team itself
  await db.batch([
    ...(config ? [db.prepare('UPDATE events SET bet_config_json = ? WHERE id = ?').bind(config, eventId)] : []),
    db.prepare('DELETE FROM hole_scores WHERE team_id = ?').bind(teamId),
    db.prepare('DELETE FROM game_points WHERE team_id = ? AND event_id = ?').bind(teamId, eventId),
    db.prepare('DELETE FROM hole_your_holes WHERE team_id = ?').bind(teamId),
    db.prepare('DELETE FROM team_mulligans WHERE team_id = ?').bind(teamId),
    db.prepare('DELETE FROM teams WHERE id = ?').bind(teamId),
  ]);

  // FL-84: and the typed times of its boxes, and its taps (FL-93).
  try {
    await db.batch(['', 'op:b:'].map((p) => db.prepare('DELETE FROM score_stamps WHERE event_id = ? AND cell >= ? AND cell < ?').bind(eventId, `${p}t:${teamId}:`, `${p}t:${teamId};`)));
  } catch { /* table not there yet */ }

  // FL-100: it can't be undone, so "Who changed what" keeps who and how much.
  let players = [];
  try { players = JSON.parse(team.players_json || '[]'); } catch { /* an old row */ }
  await logAudit(db, {
    event_id: eventId, entity_type: 'team', entity_id: teamId, action: 'delete', actor: 'admin', actor_label: team.team_name,
    before: { team_name: team.team_name, players, scores: team.scores },
  });

  return json({ success: true, deleted_team: team.team_name });
}
