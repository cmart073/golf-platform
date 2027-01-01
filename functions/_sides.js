// FAIR-79: who plays with whom, read from and written to the database. The rules
// are in _partners.js.
import { json, err } from './_shared.js';
import { logAudit } from './_audit.js';
import { safeJsonArray } from './_game_scoring.js';
import { sidesDenyBody } from './_plan_limits.js';
import { partnersConfig, readPartners, samePairing, setSides, sideName, sidesFromNames, sidesStay } from './_partners.js';

// Does this round have sides? event: its id and bet_config_json.
export async function hasSides(db, event) {
  if (!/"partners"/.test(event.bet_config_json || '')) return false;
  const { results } = await db.prepare('SELECT id, team_name FROM teams WHERE event_id = ?').bind(event.id).all();
  return !!readPartners(event, results || []);
}

// Has this golfer's side pressed this bet on this hole already? Both partners
// reach for the phone at once: that's one press. Skins is each for themselves.
export async function pressedBySide(db, event, teamId, gameType, hole) {
  if (gameType === 'skins' || !(await hasSides(db, event))) return false;
  const p = partnersConfig(event), side = p.sides[0].find((s) => s.includes(teamId));
  if (!side) return false;
  const { results } = await db.prepare("SELECT team_id FROM event_bets WHERE event_id = ? AND bet_type = 'press' AND game_type = ? AND hole_number = ?").bind(event.id, gameType, Number(hole)).all();
  return (results || []).some((r) => side.includes(r.team_id)) || side.some((id) => (p.out?.[id]?.presses || []).some(([g, h]) => g === gameType && Number(h) === Number(hole)));
}
export const SIDE_PRESSED = 'Your side already pressed this.';

// Changes the sides, from the group's card or the event page.
// plan: null for the owner, who is never held to one.
export async function changeSides(db, event, body, { actor, plan }) {
  if (!body || typeof body !== 'object' || !('sides' in body)) return err('Invalid request');
  const [{ results: teams }, { results: presses }] = await Promise.all([
    db.prepare('SELECT id, team_name, players_json FROM teams WHERE event_id = ?').bind(event.id).all(),
    db.prepare("SELECT game_type FROM event_bets WHERE event_id = ? AND bet_type = 'press'").bind(event.id).all(),
  ]);
  const games = safeJsonArray(event.enabled_games_json, ['stroke_play']);
  const before = readPartners(event, teams)?.sides || null;
  const ids = teams.map((t) => t.id);
  const v = sidesFromNames(body.sides, ids, games, { sizes: teams.map((t) => safeJsonArray(t.players_json, []).length) });
  if (v.error) return err(v.error);
  const sides = v.sides && v.sides.map((s) => s.map((i) => ids[i]));
  if (samePairing(before, sides)) return json({ ok: true, sides: before }, 200, { 'Cache-Control': 'no-store' });
  const stay = sidesStay(event, teams, presses || []);
  if (stay) return err(stay, 409);
  const noSides = sides && plan && sidesDenyBody(plan, games);
  if (noSides) return json(noSides, 403);

  // One step with the checks, so a press, a finish or a change from another
  // phone at the same moment wins.
  const r = await db.prepare(
    `UPDATE events SET bet_config_json = ?1 WHERE id = ?2 AND locked_at IS NULL AND status != 'completed' AND COALESCE(bet_config_json, '') = ?3
        AND NOT EXISTS (SELECT 1 FROM event_bets WHERE event_id = ?2 AND bet_type = 'press' AND (game_type = 'match_play' OR game_type LIKE 'nassau%'))`
  ).bind(setSides(event.bet_config_json, sides), event.id, event.bet_config_json || '').run();
  if (!Number(r?.meta?.changes)) return err('Somebody changed this round just now. Look at the card and try again.', 409);
  const name = Object.fromEntries(teams.map((t) => [t.id, t.team_name]));
  const words = (p) => (p ? p.map((s) => sideName(s.map((id) => name[id]))).join(' v ') : 'Everyone for themselves');
  await logAudit(db, {
    event_id: event.id, entity_type: 'event', entity_id: event.id, action: 'partners', actor,
    before: { sides: words(before) }, after: { sides: words(sides) },
  });
  return json({ ok: true, sides }, 200, { 'Cache-Control': 'no-store' });
}
