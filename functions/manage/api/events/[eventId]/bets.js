import { newId, json, err, now } from '../../../../_shared.js';
import { settleAllowed } from '../../../../_settle_policy.js';
import { logAudit } from '../../../../_audit.js';
import { cleanValues, cleanUnit } from '../../../../_settle.js';
import { hasSides, pressedBySide, SIDE_PRESSED } from '../../../../_sides.js';
import { pressProblem, safeJsonArray } from '../../../../_game_scoring.js';

async function groupPlanOf(db, eventId) {
  const row = await db.prepare(
    'SELECT o.group_plan FROM events e JOIN organizations o ON o.id = e.org_id WHERE e.id = ?'
  ).bind(eventId).first();
  return row?.group_plan;
}

// GET — list all presses and bet config for this event
export async function onRequestGet(context) {
  const db = context.env.DB;
  const eventId = context.params.eventId;

  const event = await db.prepare('SELECT id, bet_config_json FROM events WHERE id = ?').bind(eventId).first();
  if (!event) return err('Event not found', 404);

  let presses = [];
  try {
    const { results } = await db.prepare(
      "SELECT id, team_id, game_type, hole_number, value, created_at FROM event_bets WHERE event_id = ? AND bet_type = 'press' ORDER BY created_at"
    ).bind(eventId).all();
    presses = results || [];
  } catch { /* table may not exist */ }

  let betConfig = {};
  try { betConfig = JSON.parse(event.bet_config_json || '{}'); } catch {}

  const settle_allowed = settleAllowed(betConfig, await groupPlanOf(db, eventId));
  return json({ presses, bet_config: betConfig, settle_allowed });
}

// POST — add press, set multiplier, or update bet config
export async function onRequestPost(context) {
  const db = context.env.DB;
  const eventId = context.params.eventId;
  let body;
  try { body = await context.request.json(); } catch { return err('Invalid JSON'); }
  if (!body || typeof body !== 'object') return err('Invalid JSON');
  const { action } = body;

  const event = await db.prepare('SELECT id, holes, enabled_games_json, bet_config_json FROM events WHERE id = ?').bind(eventId).first();
  if (!event) return err('Event not found', 404);

  // ── PRESS: Create a new press bet ──
  if (action === 'press') {
    const { team_id, game_type, hole_number } = body;
    if (!team_id || !game_type || !hole_number) return err('team_id, game_type, hole_number required');
    const problem = pressProblem(event, game_type, hole_number);
    if (problem) return err(problem);

    const team = await db.prepare('SELECT id FROM teams WHERE id = ? AND event_id = ?').bind(team_id, eventId).first();
    if (!team) return err('Team not found in event', 404);
    if (await pressedBySide(db, event, team_id, game_type, hole_number)) return err(SIDE_PRESSED, 409);

    const ts = now();
    await db.prepare(
      `INSERT INTO event_bets (id, event_id, bet_type, game_type, team_id, hole_number, value, created_at, updated_at)
       VALUES (?, ?, 'press', ?, ?, ?, 1, ?, ?)`
    ).bind(newId('bet_'), eventId, game_type, team_id, Number(hole_number), ts, ts).run();

    return json({ success: true, action: 'press' });
  }

  // ── MULTIPLIER: Set a point multiplier for a game ──
  if (action === 'set_multiplier') {
    const { game_type, multiplier } = body;
    if (!game_type) return err('game_type required');
    const m = Number(multiplier);
    if (!Number.isFinite(m) || m < 1) return err('multiplier must be >= 1');

    let config = {};
    try { config = JSON.parse(event.bet_config_json || '{}'); } catch {}
    if (!config.multipliers) config.multipliers = {};
    config.multipliers[game_type] = m;

    await db.prepare('UPDATE events SET bet_config_json = ? WHERE id = ?')
      .bind(JSON.stringify(config), eventId).run();

    return json({ success: true, action: 'set_multiplier', bet_config: config });
  }

  // ── BET CONFIG: Update per-unit values (e.g. $2 nassau, $1 skins) ──
  if (action === 'set_values') {
    // FL-21: same checks as the scorer's tally values (games in this round,
    // 0 to 1000, at most 2 decimals; unit up to 3 letters or $ € £).
    const ev = await db.prepare('SELECT enabled_games_json FROM events WHERE id = ?').bind(eventId).first();
    const v = cleanValues(body.values, safeJsonArray(ev?.enabled_games_json, []), await hasSides(db, event));
    if (!v.ok) return err(v.error);
    const u = cleanUnit(body.unit);
    if (!u.ok) return err(u.error);

    let config = {};
    try { config = JSON.parse(event.bet_config_json || '{}'); } catch {}
    if (!config || typeof config !== 'object' || Array.isArray(config)) config = {};
    if (Object.keys(v.values).length) config.values = v.values; else delete config.values;
    if (u.unit) config.unit = u.unit; else delete config.unit;

    await db.prepare('UPDATE events SET bet_config_json = ? WHERE id = ?')
      .bind(JSON.stringify(config), eventId).run();

    return json({ success: true, action: 'set_values', bet_config: config });
  }

  // ── FL-29: show or hide the points tally (settle-up) for this event ──
  if (action === 'set_settle') {
    const { enabled } = body;
    if (typeof enabled !== 'boolean') return err('enabled must be true or false');

    let config = {};
    try { config = JSON.parse(event.bet_config_json || '{}'); } catch {}
    if (!config || typeof config !== 'object' || Array.isArray(config)) config = {};
    const before = settleAllowed(config, await groupPlanOf(db, eventId));
    config.settle_enabled = enabled;

    await db.prepare('UPDATE events SET bet_config_json = ? WHERE id = ?')
      .bind(JSON.stringify(config), eventId).run();
    await logAudit(db, {
      event_id: eventId, entity_type: 'event', entity_id: eventId,
      action: 'settle_switch', actor: 'admin', before, after: enabled,
    });

    return json({ success: true, action: 'set_settle', settle_allowed: enabled, bet_config: config });
  }

  // ── DELETE PRESS ──
  if (action === 'delete_press') {
    const { press_id } = body;
    if (!press_id) return err('press_id required');
    await db.prepare('DELETE FROM event_bets WHERE id = ? AND event_id = ?').bind(press_id, eventId).run();
    return json({ success: true, action: 'delete_press' });
  }

  return err('Unknown action. Use: press, set_multiplier, set_values, set_settle, delete_press');
}
