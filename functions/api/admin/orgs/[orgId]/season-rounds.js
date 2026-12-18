// Per-round season settings: count it or not, double points, which game
// decides the finishing order, and (FL-51) which league the round is in.
// season_id: a league of this org, or null for none.
import { logAudit } from '../../../../_audit.js';
import { STANDINGS_GAMES } from '../../../../_season.js';
import { orgPlan, requireFeature } from '../../../../_plan_limits.js';
import { json, err } from '../../../../_shared.js';
import { checkLeague, setEventLeague } from '../../../../_leagues.js';

export async function onRequestPatch(context) {
  const db = context.env.DB;
  const orgId = context.params.orgId;
  const body = await context.request.json().catch(() => ({}));
  const ev = await db.prepare('SELECT id, season_counts, season_weight, standings_game FROM events WHERE id = ? AND org_id = ?')
    .bind(String(body.event_id || ''), orgId).first();
  if (!ev) return err('Round not found', 404);

  const next = {
    season_counts: body.counts === undefined ? ev.season_counts : (body.counts ? 1 : 0),
    season_weight: body.weight === undefined ? ev.season_weight : Number(body.weight),
    standings_game: body.standings_game === undefined ? ev.standings_game : (body.standings_game || null),
  };
  if (!(next.season_weight > 0 && next.season_weight <= 5)) return err('Weight must be between 0 and 5');
  if (next.season_weight > 1 && next.season_weight !== Number(ev.season_weight)) {
    const locked = await requireFeature(context, await orgPlan(db, orgId), 'double_points');
    if (locked) return locked;
  }
  if (next.standings_game && !STANDINGS_GAMES[next.standings_game]) return err('Unknown game');
  let league;
  if (body.season_id !== undefined) {
    league = await checkLeague(context, orgId, body.season_id);
    if (league.response) return league.response;
  }

  await db.prepare('UPDATE events SET season_counts = ?, season_weight = ?, standings_game = ? WHERE id = ?')
    .bind(next.season_counts, next.season_weight, next.standings_game, ev.id).run();
  let before_league;
  if (league) {
    const row = await db.prepare('SELECT season_id FROM events WHERE id = ?').bind(ev.id).first().catch(() => null);
    before_league = row?.season_id ?? null;
    const failed = await setEventLeague(db, ev.id, league.id);
    if (failed) return failed;
    next.season_id = league.id;
  }
  await logAudit(db, {
    event_id: ev.id, entity_type: 'event', entity_id: ev.id, action: 'season_settings', actor: 'admin',
    before: { season_counts: ev.season_counts, season_weight: ev.season_weight, standings_game: ev.standings_game, ...(league ? { season_id: before_league } : {}) },
    after: next, reason: null,
  });
  return json({ success: true, ...next });
}
