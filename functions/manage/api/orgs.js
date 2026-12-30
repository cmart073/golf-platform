// GET /manage/api/orgs → the organizations this person organizes, with the
// fields the customer screens use and nothing else.
import { json } from '../../_shared.js';

const FIELDS = ['id', 'slug', 'name', 'logo_url', 'brand_color', 'group_plan', 'season_tracking', 'plan_ends_on', 'created_at'];

export async function onRequestGet(context) {
  const { results } = await context.env.DB.prepare('SELECT * FROM organizations ORDER BY created_at DESC').all();
  const mine = context.data?.access?.orgIds || [];
  return json(results.filter((o) => mine.includes(o.id))
    .map((o) => Object.fromEntries(FIELDS.filter((f) => f in o).map((f) => [f, o[f]]))));
}
