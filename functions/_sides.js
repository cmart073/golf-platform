// FAIR-79: who plays with whom, read from and written to the database. The rules
// are in _partners.js.
import { json, err } from './_shared.js';
import { logAudit } from './_audit.js';
import { safeJsonArray } from './_game_scoring.js';
import { sidesDenyBody } from './_plan_limits.js';
import { cardOrder } from './_round_results.js';
import { firstDone, isSwitching, partnersConfig, readPartners, sameSides, setSides, sideName, sidesFromNames, sidesStay } from './_partners.js';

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
  const p = partnersConfig(event);
  // Partners who switch: whoever plays together on this hole.
  let pair = p.sides[0];
  if (isSwitching(event)) {
    if (gameType !== 'match_play') return false; // no Nassau between sides then
    const { results: teams } = await db.prepare('SELECT id, starting_hole FROM teams WHERE event_id = ?').bind(event.id).all();
    const count = Number(event.holes) || 18, at = (cardOrder(event, teams || []) || Array.from({ length: count }, (_, i) => i + 1)).indexOf(Number(hole));
    pair = p.sides[Math.floor((at * 3) / count)] || pair;
  }
  const side = pair.find((s) => s.includes(teamId));
  if (!side) return false;
  const { results } = await db.prepare("SELECT team_id FROM event_bets WHERE event_id = ? AND bet_type = 'press' AND game_type = ? AND hole_number = ?").bind(event.id, gameType, Number(hole)).all();
  return (results || []).some((r) => side.includes(r.team_id)) || side.some((id) => (p.out?.[id]?.presses || []).some(([g, h]) => g === gameType && Number(h) === Number(hole)));
}
export const SIDE_PRESSED = 'Your side already pressed this.';

// Changes the sides, from the group's card or the event page.
// plan: null for the owner, who is never held to one.
export async function changeSides(db, event, body, { actor, plan }) {
  if (!body || typeof body !== 'object' || !('sides' in body)) return err('Invalid request');
  const switching = body.switching === true;
  const [{ results: teams }, { results: presses }, { results: scores }] = await Promise.all([
    db.prepare('SELECT id, team_name, players_json, starting_hole FROM teams WHERE event_id = ?').bind(event.id).all(),
    db.prepare("SELECT game_type FROM event_bets WHERE event_id = ? AND bet_type = 'press'").bind(event.id).all(),
    db.prepare('SELECT team_id, hole_number FROM hole_scores WHERE team_id IN (SELECT id FROM teams WHERE event_id = ?)').bind(event.id).all(),
  ]);
  const games = safeJsonArray(event.enabled_games_json, ['stroke_play']);
  const before = readPartners(event, teams)?.sides || null;
  const was = isSwitching(event), ids = teams.map((t) => t.id);
  const v = sidesFromNames(body.sides, ids, games, { sizes: teams.map((t) => safeJsonArray(t.players_json, []).length), switching });
  if (v.error) return err(v.error);
  const sides = v.sides && v.sides.map((s) => s.map((i) => ids[i]));
  if (sameSides(before, was, sides, switching)) return json({ ok: true, sides: before, switching: was }, 200, { 'Cache-Control': 'no-store' });
  // Partners who switch: once the first match is done, they stay.
  const count = Number(event.holes) || 18, order = cardOrder(event, teams);
  const stay = sidesStay(event, teams, presses || [], was && firstDone(ids, scores || [], count, order));
  if (stay) return err(stay, 409);
  const noSides = sides && plan && sidesDenyBody(plan, games, switching);
  if (noSides) return json(noSides, 403);
  const later = was ? (order || Array.from({ length: count }, (_, i) => i + 1)).slice(count / 3).map(Number) : [];

  // One step with the checks, so a press, a finish or a change from another
  // phone at the same moment wins.
  const r = await db.prepare(
    `UPDATE events SET bet_config_json = ?1 WHERE id = ?2 AND locked_at IS NULL AND status != 'completed' AND COALESCE(bet_config_json, '') = ?3
        AND NOT EXISTS (SELECT 1 FROM event_bets WHERE event_id = ?2 AND bet_type = 'press' AND (game_type = 'match_play' OR game_type LIKE 'nassau%'))
        AND NOT EXISTS (SELECT 1 FROM hole_scores WHERE hole_number IN (${later.join() || 'NULL'}) AND team_id IN (SELECT id FROM teams WHERE event_id = ?2))`
  ).bind(setSides(event.bet_config_json, sides, switching), event.id, event.bet_config_json || '').run();
  if (!Number(r?.meta?.changes)) return err('Somebody changed this round just now. Look at the card and try again.', 409);
  const name = Object.fromEntries(teams.map((t) => [t.id, t.team_name]));
  const words = (p, sw) => (p ? p.map((s) => sideName(s.map((id) => name[id]))).join(' v ') + (sw ? ', partners switch' : '') : 'Everyone for themselves');
  await logAudit(db, {
    event_id: event.id, entity_type: 'event', entity_id: event.id, action: 'partners', actor,
    before: { sides: words(before, was) }, after: { sides: words(sides, switching) },
  });
  return json({ ok: true, sides, switching: !!sides && switching }, 200, { 'Cache-Control': 'no-store' });
}
