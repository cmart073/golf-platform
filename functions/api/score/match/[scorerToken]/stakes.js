// FL-21: the group's value per point for the points tally, set from the
// scorer link. Paid group plans only (the FL-29 switch decides); Free gets
// 403 with upgrade: true. Values only change what the tally shows; no money
// is held, collected or moved, and nothing here reaches a public page.
//
//   GET  -> { values, unit, games, settle_allowed, upgrade }
//   PUT  { values: { skins: 1, nassau: 5 }, unit: "$" } -> same shape
//
// Allowed after the round is finished too, so a group can fix a typo.
import { json, err } from '../../../../_shared.js';
import { hit, sameOrigin, readJson } from '../../../../_rate_limit.js';
import { isEventTokenExpired } from '../../../../_tokens.js';
import { safeJsonArray, safeJsonObj } from '../../../../_game_scoring.js';
import { settleAllowed } from '../../../../_settle_policy.js';
import { tallyGames, cleanValues, cleanUnit } from '../../../../_settle.js';
import { hasSides } from '../../../../_sides.js';
import { planInfo } from '../../../../_plan_limits.js';
import { logAudit } from '../../../../_audit.js';
import { freeExpiredReply, goneOrNotFound } from '../../../../_free_retention.js';
import { lockedWriteReply } from '../../../../_plan_hold.js';
import { loadScorer, mainLinkOnly } from '../../../../_scorer.js';

const UPGRADE_NOTE = 'The points tally comes with Foursome and up.';

// FL-50: returns { event, group } or null; group links can't change stakes.
async function loadEvent(db, token) {
  return loadScorer(db, token, (col) => `SELECT e.*, o.group_plan
       FROM events e JOIN organizations o ON o.id = e.org_id
      WHERE e.${col} = ?`);
}

function view(event, cfg, sided) {
  const games = tallyGames(safeJsonArray(event.enabled_games_json, []), sided);
  const allowed = settleAllowed(cfg, event.group_plan);
  const free = planInfo(event.group_plan).id === 'group_free';
  return {
    games,
    values: allowed ? (cfg.values && typeof cfg.values === 'object' ? cfg.values : {}) : {},
    unit: allowed ? (cfg.unit || null) : null,
    settle_allowed: allowed,
    upgrade: free,
  };
}

export async function onRequestGet(context) {
  const db = context.env.DB;
  const scorer = await loadEvent(db, context.params.scorerToken);
  if (scorer?.group) return mainLinkOnly();
  const event = scorer?.event || null;
  if (!event) return goneOrNotFound(db, { scorerToken: context.params.scorerToken }, 'Invalid scorer token');
  const freeGone = await freeExpiredReply(db, event);
  if (freeGone) return freeGone;
  return json(view(event, safeJsonObj(event.bet_config_json, {}), await hasSides(db, event)), 200, { 'Cache-Control': 'no-store' });
}

export async function onRequestPut(context) {
  const { request, env } = context;
  const db = env.DB;
  const token = context.params.scorerToken;
  if (!sameOrigin(request)) return err('Forbidden', 403);

  const limit = await hit(db, `stakes:${token}`, 60, 3600);
  if (!limit.allowed) return err('Too many changes at once. Please wait a minute and try again.', 429);

  const scorer = await loadEvent(db, token);
  if (scorer?.group) return mainLinkOnly();
  const event = scorer?.event || null;
  if (!event) return goneOrNotFound(db, { scorerToken: context.params.scorerToken }, 'Invalid scorer token');
  const freeGone = await freeExpiredReply(db, event);
  if (freeGone) return freeGone;
  // FL-70: a held group that wasn't approved is read-only.
  const lockedGone = await lockedWriteReply(db, event);
  if (lockedGone) return lockedGone;
  if (isEventTokenExpired(event)) return err('This scorer link has expired.', 410);

  const cfg = safeJsonObj(event.bet_config_json, {});
  if (!settleAllowed(cfg, event.group_plan)) {
    if (planInfo(event.group_plan).id === 'group_free') {
      return json({ error: UPGRADE_NOTE, plan_limit: true, upgrade: true }, 403);
    }
    return err('The points tally is switched off for this round.', 403);
  }

  const body = await readJson(request, 2000);
  if (!body || typeof body !== 'object') return err('Invalid JSON');
  const enabled = safeJsonArray(event.enabled_games_json, []);
  const sided = await hasSides(db, event);
  const v = cleanValues(body.values, enabled, sided);
  if (!v.ok) return err(v.error, 400);
  const u = cleanUnit(body.unit);
  if (!u.ok) return err(u.error, 400);

  const before = { values: cfg.values || {}, unit: cfg.unit || null };
  if (Object.keys(v.values).length) cfg.values = v.values; else delete cfg.values;
  if (u.unit) cfg.unit = u.unit; else delete cfg.unit;

  await db.prepare('UPDATE events SET bet_config_json = ? WHERE id = ?')
    .bind(JSON.stringify(cfg), event.id).run();
  await logAudit(db, {
    event_id: event.id, entity_type: 'event', entity_id: event.id,
    action: 'tally_values', actor: 'match_scorer', before, after: { values: v.values, unit: u.unit },
  });
  return json(view(event, cfg, sided), 200, { 'Cache-Control': 'no-store' });
}
