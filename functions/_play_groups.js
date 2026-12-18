// FL-50: split one league round into playing groups (foursomes), each with
// its own scorer link. In a single-scorer round each player is a teams row,
// so a group is a set of teams rows (teams.play_group_id). The leaderboard,
// games and season table stay one event.
//
// "Group" is the word in every screen. "Flight" already means a division
// (teams.flight, A/B flight) and is a different thing.
import { safeJsonArray } from './_game_scoring.js';
import { newId, newToken, now } from './_shared.js';
import { playGroupsReady } from './_scorer.js';

export const MAX_GROUPS = 30;
export const LABEL_MAX = 30;
export const GROUPS_OFF = 'Groups aren\u2019t switched on yet.';

// Games that compare every player against the field, so each group can keep
// its own card. The rest need everyone on one card.
export const FIELD_GAMES = ['stroke_play', 'stableford', 'skins', 'net_skins', 'nine_points'];
export const ONE_CARD_NOTE = 'Wolf, match play, Nassau, bingo bango bongo and Jeff Martin need everyone on one card; turn those off to split into groups';

export function oneCardGames(enabledGamesJson) {
  const games = safeJsonArray(enabledGamesJson, ['stroke_play']);
  return games.filter(g => !FIELD_GAMES.includes(g));
}

const teeKey = (t) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t.tee_time || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : Infinity;
};
const holeKey = (t) => (Number.isInteger(Number(t.starting_hole)) && Number(t.starting_hole) > 0 ? Number(t.starting_hole) : Infinity);
const entryKey = (t) => String(t.created_at || '');

// Teams in the order groups are filled.
export function orderTeams(teams, order = 'tee_time') {
  const list = [...(teams || [])];
  const byEntry = (a, b) => entryKey(a).localeCompare(entryKey(b)) || String(a.team_name || '').localeCompare(String(b.team_name || ''));
  if (order === 'starting_hole') return list.sort((a, b) => holeKey(a) - holeKey(b) || byEntry(a, b));
  if (order === 'tee_time') return list.sort((a, b) => teeKey(a) - teeKey(b) || byEntry(a, b));
  return list.sort(byEntry);
}

// Fill groups of `size` in order; the last group may be short, and a last
// group of one joins the group before it. 40 by 4 -> ten 4s; 10 -> 4, 4, 2.
export function autoGroups(teams, size = 4, order = 'tee_time') {
  const n = Math.max(2, Math.min(6, Math.floor(Number(size) || 4)));
  const list = orderTeams(teams, order);
  const out = [];
  for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n));
  if (out.length > 1 && out[out.length - 1].length === 1) out[out.length - 2].push(...out.pop());
  return out.map((g, i) => ({ label: `Group ${i + 1}`, team_ids: g.map(t => t.id) }));
}

export function cleanLabel(raw) {
  return String(raw ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().replace(/\s+/g, ' ').slice(0, LABEL_MAX);
}

// Body from the admin: { mode: 'auto', size, order } or { assignments: [{ team_id, label }] }.
// Returns { groups: [{ label, team_ids }] } or { error }.
export function planGroups(body, teams) {
  const ids = new Set((teams || []).map(t => t.id));
  if (Array.isArray(body?.assignments)) {
    if (body.assignments.length > 1000) return { error: 'Too many players' };
    const byLabel = new Map();
    const seen = new Set();
    for (const a of body.assignments) {
      const tid = String(a?.team_id || '');
      if (!ids.has(tid)) return { error: 'Every player must be in this round' };
      if (seen.has(tid)) return { error: 'A player can be in one group only' };
      seen.add(tid);
      const label = cleanLabel(a?.label);
      if (!label) return { error: 'Give each group a name of 1 to 30 characters' };
      if (!byLabel.has(label)) byLabel.set(label, []);
      byLabel.get(label).push(tid);
    }
    if (byLabel.size === 0) return { error: 'Put at least one player in a group' };
    if (byLabel.size > MAX_GROUPS) return { error: `Up to ${MAX_GROUPS} groups` };
    return { groups: [...byLabel].map(([label, team_ids]) => ({ label, team_ids })) };
  }
  if (body?.mode === 'auto' || body?.mode === undefined) {
    const size = body?.size === undefined ? 4 : Number(body.size);
    if (!Number.isInteger(size) || size < 2 || size > 6) return { error: 'Group size must be 2 to 6' };
    const order = ['tee_time', 'starting_hole', 'entry'].includes(body?.order) ? body.order : 'tee_time';
    if ((teams || []).length < 2) return { error: 'Add at least two players first' };
    const groups = autoGroups(teams, size, order);
    if (groups.length > MAX_GROUPS) return { error: `Up to ${MAX_GROUPS} groups; try a bigger group size` };
    return { groups };
  }
  return { error: 'Send mode "auto" or a list of assignments' };
}

// Replace every group in one batch. A new split gets new rows and new links
// (old group links stop working). Moving players by hand passes `keep`, the
// current groups by label, so a group that keeps its name keeps its link.
export function replaceStatements(db, eventId, groups, stamp = now(), keep = new Map()) {
  const kept = groups.map(g => keep.get(g.label)).filter(Boolean).map(g => g.id);
  const stmts = [
    db.prepare('UPDATE teams SET play_group_id = NULL WHERE event_id = ?').bind(eventId),
    kept.length
      ? db.prepare(`DELETE FROM play_groups WHERE event_id = ? AND id NOT IN (${kept.map(() => '?').join(',')})`).bind(eventId, ...kept)
      : db.prepare('DELETE FROM play_groups WHERE event_id = ?').bind(eventId),
  ];
  groups.forEach((g, i) => {
    const old = keep.get(g.label);
    const id = old ? old.id : newId('pg_');
    stmts.push(old
      ? db.prepare('UPDATE play_groups SET sort = ? WHERE id = ? AND event_id = ?').bind(i, id, eventId)
      : db.prepare(
        'INSERT INTO play_groups (id, event_id, label, sort, scorer_token, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).bind(id, eventId, g.label, i, newToken(32), stamp));
    for (let k = 0; k < g.team_ids.length; k += 50) {
      const chunk = g.team_ids.slice(k, k + 50);
      stmts.push(db.prepare(
        `UPDATE teams SET play_group_id = ? WHERE event_id = ? AND id IN (${chunk.map(() => '?').join(',')})`
      ).bind(id, eventId, ...chunk));
    }
  });
  return stmts;
}

// A rematch or a copy with players keeps the same groups, with new links.
// Players are matched by name. Quietly does nothing before migration 0033
// or when the source round has no groups.
export async function copyPlayGroups(db, sourceEventId, newEventId) {
  if (!(await playGroupsReady(db))) return;
  const { results: groups } = await db.prepare(
    'SELECT id, label FROM play_groups WHERE event_id = ? ORDER BY sort, label'
  ).bind(sourceEventId).all();
  if (!groups || !groups.length) return;
  const [{ results: src }, { results: dst }] = await Promise.all([
    db.prepare('SELECT team_name, players_json, play_group_id FROM teams WHERE event_id = ?').bind(sourceEventId).all(),
    db.prepare('SELECT id, team_name, players_json FROM teams WHERE event_id = ?').bind(newEventId).all(),
  ]);
  const key = (t) => String(t.team_name || '').trim().toLowerCase();
  const free = new Map();
  for (const t of dst || []) { if (!free.has(key(t))) free.set(key(t), []); free.get(key(t)).push(t.id); }
  const planned = groups.map(g => ({ label: g.label, team_ids: [] }));
  const idx = new Map(groups.map((g, i) => [g.id, i]));
  for (const t of src || []) {
    if (!idx.has(t.play_group_id)) continue;
    const id = (free.get(key(t)) || []).shift();
    if (id) planned[idx.get(t.play_group_id)].team_ids.push(id);
  }
  const keep = planned.filter(g => g.team_ids.length);
  if (keep.length) await db.batch(replaceStatements(db, newEventId, keep));
}
