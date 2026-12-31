// FL-50: POST /manage/api/events/:eventId/play-groups/:groupId/regen
// A new link for one group; its old link stops working at once. The main
// scorer link and the other groups' links are not touched.
import { newToken, json, err } from '../../../../../../_shared.js';
import { logAudit } from '../../../../../../_audit.js';
import { groupsGuard } from '../index.js';

export async function onRequestPost(context) {
  const db = context.env.DB;
  const { eventId, groupId } = context.params;
  const event = await db.prepare(
    'SELECT id, status, locked_at, scoring_mode, event_type, enabled_games_json FROM events WHERE id = ?'
  ).bind(eventId).first();
  const bad = await groupsGuard(context, event);
  if (bad) return bad;
  const group = await db.prepare('SELECT id, label FROM play_groups WHERE id = ? AND event_id = ?').bind(String(groupId), eventId).first();
  if (!group) return err('Group not found', 404);
  const token = newToken(32);
  await db.prepare('UPDATE play_groups SET scorer_token = ? WHERE id = ? AND event_id = ?').bind(token, group.id, eventId).run();
  await logAudit(db, {
    event_id: eventId, entity_type: 'event', entity_id: eventId, action: 'play_group_link', actor: 'admin',
    before: null, after: { group: group.label }, reason: 'New group link',
  });
  return json({ id: group.id, label: group.label, scorer_url: `/match/${token}` });
}
