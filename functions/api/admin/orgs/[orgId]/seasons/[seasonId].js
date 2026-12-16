// Edit or remove one season's settings. Removing a season never touches
// rounds or scores; the rounds simply stop showing under that season.
import { cleanSeason } from '../../../../../_season.js';
import { orgPlan, seasonPlanCheck } from '../../../../../_plan_limits.js';

function json(data, status = 200) { return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } }); }
function err(message, status = 400) { return json({ error: message }, status); }

async function find(db, orgId, seasonId) {
  return db.prepare('SELECT * FROM seasons WHERE id = ? AND org_id = ?').bind(seasonId, orgId).first();
}

export async function onRequestPatch(context) {
  const db = context.env.DB;
  const { orgId, seasonId } = context.params;
  const cur = await find(db, orgId, seasonId);
  if (!cur) return err('Season not found', 404);
  const body = await context.request.json().catch(() => ({}));
  let s;
  try { s = cleanSeason({ ...cur, ...body }); } catch { return err('Points must be numbers, like 5, 3, 2, 1'); }
  if (s.error) return err(s.error);
  const locked = await seasonPlanCheck(context, await orgPlan(db, orgId), s, cur);
  if (locked) return locked;
  await db.prepare(
    "UPDATE seasons SET name = ?, starts_on = ?, ends_on = ?, points_mode = ?, points_table_json = ?, show_up_points = ?, best_rounds = ?, is_public = ?, updated_at = datetime('now') WHERE id = ?"
  ).bind(s.name, s.starts_on, s.ends_on, s.points_mode, s.points_table_json, s.show_up_points, s.best_rounds, s.is_public, seasonId).run();
  return json({ id: seasonId, ...s });
}

export async function onRequestDelete(context) {
  const db = context.env.DB;
  const { orgId, seasonId } = context.params;
  const cur = await find(db, orgId, seasonId);
  if (!cur) return err('Season not found', 404);
  await db.prepare('DELETE FROM seasons WHERE id = ?').bind(seasonId).run();
  return json({ success: true });
}
