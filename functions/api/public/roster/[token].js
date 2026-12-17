// GET /api/public/roster/:token  what a team captain sees on the roster page
// PUT /api/public/roster/:token  { names: [...] } saves the player names
// FL-6: the organizer sends this link to a team that is missing names. It
// shows only this team's name and players, never ids, scoring links or other
// teams. It closes once the team has a score or the event is finished, and an
// unknown or closed link gets the same answer, so links can't be probed.

import { replyWith } from '../../../_shared.js';
import { hit, clientIp, sameOrigin, readJson } from '../../../_rate_limit.js';
import { logAudit } from '../../../_audit.js';
import { checkRoster, eventPlan } from '../../../_plan_limits.js';
import { parseNames, slotsFor, cleanNames, rosterOpen, teamHasScores } from '../../../_roster.js';

const { json, err } = replyWith({ 'Cache-Control': 'no-store' });
const CLOSED = 'This link is closed. Ask your organizer for a new one.';
const TOKEN_RE = /^[A-Za-z0-9]{16,64}$/;

async function find(db, token) {
  if (!TOKEN_RE.test(String(token || ''))) return null;
  let team;
  try {
    team = await db.prepare(
      'SELECT id, event_id, team_name, players_json, roster_token FROM teams WHERE roster_token = ?'
    ).bind(token).first();
  } catch {
    return null; // column not there yet
  }
  if (!team) return null;
  const event = await db.prepare(
    'SELECT e.id, e.name, e.date, e.status, e.team_size, c.name AS course_name FROM events e LEFT JOIN courses c ON c.id = e.course_id WHERE e.id = ?'
  ).bind(team.event_id).first();
  if (!event) return null;
  const plan = await eventPlan(db, event.id);
  if (plan.id === 'group_free') return null;
  if (!rosterOpen(event, team, await teamHasScores(db, team.id))) return null;
  return { team, event };
}

export async function onRequestGet(context) {
  const { env, request, params } = context;
  const lim = await hit(env.DB, `roster:g:${clientIp(request)}`, 120, 3600);
  if (!lim.allowed) return err('Too many tries. Please wait a bit and try again.', 429);
  const found = await find(env.DB, params.token);
  if (!found) return err(CLOSED, 404);
  const { team, event } = found;
  const names = parseNames(team.players_json);
  return json({
    event: { name: event.name, date: event.date || null, course: event.course_name || null },
    team_name: team.team_name,
    names,
    slots: slotsFor(event, names),
    open: true,
  });
}

export async function onRequestPut(context) {
  const { env, request, params } = context;
  if (!sameOrigin(request)) return err('Please save from the Fairways Live page.', 403);
  const ip = clientIp(request);
  const byIp = await hit(env.DB, `roster:h:${ip}`, 20, 3600);
  if (!byIp.allowed) return err('Too many tries. Please wait a bit and try again.', 429);
  const byToken = await hit(env.DB, `roster:t:${String(params.token || '').slice(0, 64)}`, 30, 86400);
  if (!byToken.allowed) return err('Too many saves on this link today. Ask your organizer.', 429);

  const body = await readJson(request, 4000);
  if (!body || typeof body !== 'object') return err('The names could not be read. Please try again.', 400);

  const found = await find(env.DB, params.token);
  if (!found) return err(CLOSED, 404);
  const { team, event } = found;
  const existing = parseNames(team.players_json);
  const result = cleanNames(body.names, existing, slotsFor(event, existing));
  if (result.error) return err(result.error, 400);
  const players = JSON.stringify(result.names);

  // A captain is never the owner, so plan player limits always apply here.
  const asOrganizer = { env, data: { access: { owner: false } } };
  const overLimit = await checkRoster(asOrganizer, event.id, (teams) => teams.map((t) => (
    t.id === team.id ? { ...t, players_json: players } : t
  )));
  if (overLimit) return err('This event is full for its plan, so no more players can be added. Ask your organizer.', 403);

  await env.DB.prepare('UPDATE teams SET players_json = ? WHERE id = ? AND roster_token = ?')
    .bind(players, team.id, team.roster_token).run();
  await logAudit(env.DB, {
    event_id: event.id, entity_type: 'team', entity_id: team.id, action: 'roster_fill', actor: 'team',
    actor_label: team.team_name, before: { players: existing }, after: { players: result.names },
  });
  return json({ success: true, team_name: team.team_name, names: result.names, slots: slotsFor(event, result.names) });
}
