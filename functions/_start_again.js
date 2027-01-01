// FL-102: a start whose answer got lost. The same phone presses again with the
// same key (functions/_once.js) and gets the round the first press made.
import { rematchEntries, roundLinks } from './_free_start.js';
import { isSwitching, sidesAsNames } from './_partners.js';
import { codeForKey, hashCode } from './_group_code.js';
import { holdUntilIso } from './_plan_hold.js';
import { isFresh } from './_once.js';

export const CODE_TRIES = 3; // codes to try before giving up; one is nearly always enough

// What the first press with this key made, as its answer said it, or
// null. { gone } when that group is there but its round isn't any more, or
// after a day.
export async function startedWithKey(db, orgId, key) {
  const org = await db.prepare('SELECT id, slug, name, group_plan, plan_pending, plan_hold_until, access_code_hash, created_at FROM organizations WHERE id = ?').bind(orgId).first();
  if (!org) return null;
  const event = await db.prepare('SELECT id, slug, scorer_token, team_size, bet_config_json FROM events WHERE org_id = ? AND scorer_token IS NOT NULL ORDER BY created_at, rowid LIMIT 1').bind(orgId).first();
  if (!event || !isFresh(org.created_at)) return { gone: true };
  const { results } = await db.prepare('SELECT id, team_name, players_json FROM teams WHERE event_id = ? ORDER BY rowid').bind(event.id).all();
  const entries = rematchEntries(results);
  // The code it got then. Not when the group has another one by now.
  let code = null;
  for (let n = 0; n < CODE_TRIES && !code && org.access_code_hash; n++) {
    const c = await codeForKey(key, n);
    if (await hashCode(c) === org.access_code_hash) code = c;
  }
  const sides = sidesAsNames(event, results); // FAIR-79: who plays with whom, as that press had it
  const paid = org.group_plan !== 'group_free';
  return {
    ok: true,
    existing: true,
    group: org.name,
    ...(paid ? { plan: org.plan_pending || org.group_plan, held_until: org.plan_hold_until || holdUntilIso(Date.parse(org.created_at)) } : {}),
    players: entries.flatMap((e) => e.players),
    ...(Number(event.team_size) > 1 ? { teams: entries.map((e) => ({ name: e.team_name, players: e.players })) } : {}),
    ...(sides ? { sides, switching: isSwitching(event) } : {}),
    group_code: code,
    ...roundLinks(org.slug, event.slug, event.scorer_token),
  };
}
