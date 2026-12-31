import { checkRoster, checkStartingHoles } from '../../../../../_plan_limits.js';
import { newId, newToken, json, err, now } from '../../../../../_shared.js';

export async function onRequestGet(context) {
  const db = context.env.DB;
  const eventId = context.params.eventId;
  const { results } = await db.prepare(
    'SELECT * FROM teams WHERE event_id = ? ORDER BY created_at'
  ).bind(eventId).all();
  return json(results);
}

export async function onRequestPost(context) {
  const db = context.env.DB;
  const eventId = context.params.eventId;
  const body = await context.request.json();
  const { team_name, players, handicap_strokes, starting_hole } = body;

  if (!team_name) return err('team_name required');

  const event = await db.prepare('SELECT id FROM events WHERE id = ?').bind(eventId).first();
  if (!event) return err('Event not found', 404);

  const overLimit = await checkRoster(context, eventId, (teams) => [...teams, { team_name, players_json: players && players.length ? JSON.stringify(players) : null }]);
  if (overLimit) return overLimit;

  const handicap = Number.isFinite(Number(handicap_strokes)) ? parseInt(handicap_strokes) : 0;

  // Validate starting_hole if provided (1–18)
  let startHole = null;
  if (starting_hole != null) {
    const n = parseInt(starting_hole);
    if (isNaN(n) || n < 1 || n > 18) return err('starting_hole must be 1–18');
    startHole = n;
  }
  const holeRefused = await checkStartingHoles(context, eventId, [{ hole: startHole }]);
  if (holeRefused) return holeRefused;

  const id = newId('tm_');
  const access_token = newToken(32);
  const players_json = players && players.length > 0 ? JSON.stringify(players) : null;

  await db.prepare(
    'INSERT INTO teams (id, event_id, team_name, players_json, access_token, handicap_strokes, starting_hole, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(id, eventId, team_name, players_json, access_token, handicap, startHole, now()).run();

  return json({ id, team_name, players, access_token, handicap_strokes: handicap, starting_hole: startHole }, 201);
}
