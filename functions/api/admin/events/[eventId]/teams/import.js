// POST /api/admin/events/:eventId/teams/import
// Structured roster import used by the setup wizard.
// Body: { teams: [{ team_name, players?: string[], handicap_strokes?, flight?,
//                   starting_hole?, tee_time? }] }
// All rows are checked first; nothing is written unless every row is valid.

import { checkRoster } from '../../../../../_plan_limits.js';

function newId(prefix = '') { return prefix + crypto.randomUUID().replace(/-/g, '').slice(0, 20); }
function newToken(length = 32) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const arr = new Uint8Array(length);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => chars[b % chars.length]).join('');
}
function json(data, status = 200) { return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } }); }
function err(message, status = 400) { return json({ error: message }, status); }

export async function onRequestPost(context) {
  const db = context.env.DB;
  const { eventId } = context.params;
  const body = await context.request.json().catch(() => ({}));
  const rows = Array.isArray(body.teams) ? body.teams : null;
  if (!rows || rows.length === 0) return err('teams array required');
  if (rows.length > 200) return err('Import up to 200 teams at a time');

  const event = await db.prepare('SELECT id, holes FROM events WHERE id = ?').bind(eventId).first();
  if (!event) return err('Event not found', 404);

  const { results: existing } = await db.prepare('SELECT team_name FROM teams WHERE event_id = ?').bind(eventId).all();
  const names = new Set(existing.map((t) => t.team_name.trim().toLowerCase()));

  const clean = [];
  for (const [i, r] of rows.entries()) {
    const label = `Row ${i + 1}`;
    const team_name = String(r?.team_name || '').trim().slice(0, 80);
    if (!team_name) return err(`${label}: name required`);
    const key = team_name.toLowerCase();
    if (names.has(key)) return err(`"${team_name}" is already on this event`);
    names.add(key);

    const players = Array.isArray(r.players)
      ? r.players.map((p) => String(p || '').trim().slice(0, 60)).filter(Boolean).slice(0, 8)
      : [];
    const hcp = r.handicap_strokes == null || r.handicap_strokes === '' ? 0 : Math.round(Number(r.handicap_strokes));
    if (!Number.isFinite(hcp) || hcp < -10 || hcp > 54) return err(`${team_name}: handicap must be -10 to 54`);

    let starting_hole = null;
    if (r.starting_hole != null && r.starting_hole !== '') {
      const n = parseInt(r.starting_hole);
      if (!(n >= 1 && n <= event.holes)) return err(`${team_name}: starting hole must be 1 to ${event.holes}`);
      starting_hole = n;
    }
    let tee_time = null;
    if (r.tee_time) {
      const m = String(r.tee_time).match(/^(\d{2}):(\d{2})$/);
      if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return err(`${team_name}: tee time must look like 08:10`);
      tee_time = r.tee_time;
    }
    const flight = r.flight ? String(r.flight).trim().slice(0, 30) || null : null;
    clean.push({ team_name, players, hcp, starting_hole, tee_time, flight });
  }

  const overLimit = await checkRoster(context, eventId, (teams) => [
    ...teams, ...clean.map((t) => ({ team_name: t.team_name, players_json: t.players.length ? JSON.stringify(t.players) : null })),
  ]);
  if (overLimit) return overLimit;

  const created = [];
  const stmts = clean.map((t, i) => {
    const id = newId('tm_');
    const access_token = newToken(32);
    // Stagger created_at by row so the roster keeps its pasted order (wolf
    // order and default sorting read created_at).
    const ts = new Date(Date.now() + i).toISOString();
    created.push({ id, team_name: t.team_name, access_token });
    return db.prepare(
      `INSERT INTO teams (id, event_id, team_name, players_json, access_token, handicap_strokes,
                          starting_hole, tee_time, flight, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(id, eventId, t.team_name, t.players.length ? JSON.stringify(t.players) : null,
      access_token, t.hcp, t.starting_hole, t.tee_time, t.flight, ts);
  });
  await db.batch(stmts);
  return json({ created, count: created.length }, 201);
}
