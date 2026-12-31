// FL-84: what a scorecard shows = the server's card, plus what is still
// waiting on this phone. Pure (no browser needed), so tests can load it.
//
// ctx is what /context answers: a team card (ctx.team) or the shared group
// card (ctx.teams). Rows are the phone's waiting taps (outbox.js).
import { holeCell, playerCell, yourHoleCell, gameCell, wolfCell, parseCell } from '../../functions/_cells.js';
import { teamScoreFromPlayers } from '../../functions/_setup_checks.js';

export { holeCell, playerCell, yourHoleCell, gameCell, wolfCell, parseCell };

const without = (obj, key) => { const o = { ...(obj || {}) }; delete o[key]; return o; };
const put = (obj, key, v) => (v == null ? without(obj, key) : { ...(obj || {}), [key]: v });

// Which of two waiting values for one box came later (see outbox.js).
export const orderOf = (c) => c.n ?? c.t;

// ctx with one box set to v (null clears it).
export function setCell(ctx, cell, v, { waiting = false, at = null } = {}) {
  const c = parseCell(cell);
  if (c.kind === 'game') {
    return { ...ctx, bbb: { ...(ctx.bbb || {}), [c.hole]: put(ctx.bbb?.[c.hole], c.game, v) } };
  }
  if (c.kind === 'wolf') {
    const rest = (ctx.wolf_picks || []).filter((w) => w.hole_number !== c.hole);
    return { ...ctx, wolf_picks: v ? [...rest, { hole_number: c.hole, ...v }] : rest };
  }
  if (ctx.teams) {
    return {
      ...ctx,
      teams: ctx.teams.map((t) => {
        if (t.id !== c.team) return t;
        if (c.kind === 'yourHole') return { ...t, your_holes: put(t.your_holes, c.hole, v) };
        if (c.kind !== 'hole') return t;
        return { ...t, scores: put(t.scores, c.hole, v), waiting: put(t.waiting, c.hole, waiting ? true : null) };
      }),
    };
  }
  if (c.kind === 'yourHole') return { ...ctx, your_holes: put(ctx.your_holes, c.hole, v) };
  if (c.kind === 'player') return { ...ctx, player_scores: { ...(ctx.player_scores || {}), [c.hole]: put(ctx.player_scores?.[c.hole], c.player, v) } };
  if (c.kind !== 'hole') return ctx;
  const score = v == null ? null : { strokes: v, updated_at: at || new Date().toISOString(), ...(waiting ? { waiting: true } : {}) };
  return { ...ctx, scores: put(ctx.scores, c.hole, score) };
}

// What a box shows now (null: blank).
export function getCell(ctx, cell) {
  const c = parseCell(cell);
  if (c.kind === 'player') return ctx?.player_scores?.[c.hole]?.[c.player] ?? null;
  if (c.kind !== 'hole') return null;
  if (ctx?.teams) return ctx.teams.find((t) => t.id === c.team)?.scores?.[c.hole] ?? null;
  return ctx?.scores?.[c.hole]?.strokes ?? null;
}

export const isOver = (ctx) => !!(ctx.event?.locked_at || ctx.event?.status === 'completed' || ctx.team?.locked_at);

// The best ball team score once a waiting player score is counted in. A
// player taken back with too few left takes the team score along.
function addUp(ctx, hole, at, cells) {
  const ps = ctx.player_scores?.[hole] || {};
  const team = teamScoreFromPlayers(Object.values(ps), Number(ctx.event?.balls_counted) || 0);
  if (team == null && !Object.values(cells).some((c) => c.v == null)) return ctx;
  return setCell(ctx, holeCell(ctx.team.id, hole), team, { waiting: true, at });
}

// The card with this phone's waiting taps on it. In a round that is over, a
// score the server refused is not shown as if it counted.
export function withWaiting(ctx, rows) {
  if (!ctx) return ctx;
  const over = isOver(ctx);
  let out = ctx;
  const shown = {}; // two rows can hold the same box (an old and a new link): newest shows
  for (const row of rows || []) {
    if (over && row.status === 'failed') continue;
    if (row.cells) {
      for (const [cell, c] of Object.entries(row.cells)) {
        if (shown[cell] > orderOf(c)) continue;
        shown[cell] = orderOf(c);
        out = setCell(out, cell, c.v, { waiting: true, at: new Date(c.only ? orderOf(c) : c.t).toISOString() });
      }
      if (row.api === 'players') out = addUp(out, row.hole, new Date(row.updated_at).toISOString(), row.cells);
    } else if (row.api === 'mulligan') out = addMulligan(out, row.body);
    else if (row.api === 'press') out = { ...out, presses: [...(out.presses || []), { ...row.body, id: row.body.op_id }] };
  }
  return out;
}

function addMulligan(ctx, b) {
  const edit = (all) => {
    const m = all?.[b.player_index] || { used_count: 0, holes_used: [] };
    const holes = [...(m.holes_used || [])];
    // The server allows 2 in each 6 holes, so don't count more here.
    const six = (h) => Math.ceil(h / 6);
    if (b.delta > 0 && holes.filter((h) => six(h) === six(b.hole_number)).length >= 2) return all;
    if (b.delta > 0) holes.push(b.hole_number);
    else { const i = holes.lastIndexOf(b.hole_number); if (i >= 0) holes.splice(i, 1); }
    return { ...(all || {}), [b.player_index]: { used_count: Math.max(0, m.used_count + b.delta), holes_used: holes } };
  };
  if (!ctx.teams) return { ...ctx, mulligans: edit(ctx.mulligans) };
  return { ...ctx, teams: ctx.teams.map((t) => (t.id === b.team_id ? { ...t, mulligans: edit(t.mulligans) } : t)) };
}

// The server answered a send: put what it holds now into the card. This is
// what keeps a score on screen when the next refresh is slow or fails.
// sent: { row, cells, res } from the outbox.
export function withAnswer(ctx, { row, cells, res }) {
  if (!ctx) return ctx;
  let out = ctx;
  if (cells) {
    const typed = { ...(ctx.typed || {}) };
    for (const [cell, c] of Object.entries(cells)) {
      const now = res?.cells?.[cell];
      out = setCell(out, cell, now ? now.v : c.v);
      if (now?.t) typed[cell] = now.t;
    }
    out = { ...out, typed };
    // Best ball: the team score the server worked out.
    if (row.api === 'players' && res?.scores) {
      out = { ...out, scores: put(out.scores, row.hole, res.scores[row.hole] || null) };
    }
    return out;
  }
  if (row.api === 'mulligan' && res?.mulligans) {
    if (!ctx.teams) return { ...ctx, mulligans: res.mulligans };
    return { ...ctx, teams: ctx.teams.map((t) => (t.id === row.body.team_id ? { ...t, mulligans: res.mulligans } : t)) };
  }
  if (row.api === 'press' && res?.id) {
    if ((ctx.presses || []).some((p) => p.id === res.id)) return ctx;
    const { op_id, ...press } = row.body;
    return { ...ctx, presses: [...(ctx.presses || []), { ...press, id: res.id }] };
  }
  return out;
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// Boxes where a later change from someone else stayed, not this phone's.
export function overruled({ cells, res }) {
  if (!cells || !res?.cells) return [];
  return Object.entries(cells)
    .filter(([cell, c]) => res.cells[cell] && !same(pick(res.cells[cell].v), pick(c.v)))
    .map(([cell, c]) => ({ ...parseCell(cell), now: res.cells[cell].v, ...(c.back ? { undo: true } : {}) }));
}
const pick = (v) => (v && typeof v === 'object' ? [v.wolf_team_id, v.partner_team_id || null] : v);

// Does a waiting row belong on this card, though it was made on another link
// to it? The organizer can hand out a new link mid-round, and a foursome's
// own link and the main one lead to the same scores.
export function sameCard(ctx, row) {
  if (!ctx) return false;
  if (ctx.team) return row.card?.event_id === ctx.event?.id && row.card.team_id === ctx.team.id;
  if (row.card ? row.card.event_id !== ctx.event?.id || row.card.team_id : !row.group) return false;
  // The main link has every player. (A row from before FL-84 doesn't say
  // which round it's for, but its players do.)
  if (row.card && !ctx.group) return true;
  const mine = new Set((ctx.teams || []).map((t) => t.id));
  return playersIn(row).some((id) => mine.has(id));
}

// The players or teams of a shared card that a row is about.
function playersIn(row) {
  if (!row.cells) return [row.body?.team_id].filter(Boolean);
  return Object.entries(row.cells).flatMap(([cell, c]) => {
    const { kind, team } = parseCell(cell);
    if (team) return [team];
    return kind === 'wolf' && c.v ? [c.v.wolf_team_id, c.v.partner_team_id].filter(Boolean) : [];
  });
}

// The organizer took this player off the card, so the score can never count.
// ctx: the server's card, read after the score was refused.
export function offCard(ctx, row) {
  if (!ctx || row.status !== 'failed') return false;
  if (ctx.teams) {
    const mine = new Set(ctx.teams.map((t) => t.id));
    const who = playersIn(row);
    const left = who.filter((id) => !mine.has(id)).length;
    // A Wolf pick needs both of its players.
    return !ctx.group && left > 0 && (row.api === 'wolf' || left === who.length);
  }
  const n = ctx.team?.players?.length || 0;
  return row.api === 'your-hole' && Object.values(row.cells || {}).every((c) => c.v >= n);
}

const GAMES = { bingo: 'Bingo', bango: 'Bango', bongo: 'Bongo' };

// One box in words, for the list of what didn't sync: "Hole 3, Ann: 5".
export function boxInWords(ctx, cell, v) {
  const c = parseCell(cell);
  const team = (id) => ctx?.teams?.find((t) => t.id === id)?.team_name || 'a player who left the card';
  const player = (id, i) => (ctx?.teams?.find((t) => t.id === id) || ctx?.team)?.players?.[i] || `player ${Number(i) + 1}`;
  const said = v == null ? 'cleared' : v;
  const hole = `Hole ${c.hole}`;
  if (c.kind === 'hole') return ctx?.teams ? `${hole}, ${team(c.team)}: ${said}` : `${hole}: ${said}`;
  if (c.kind === 'player') return `${hole}, ${player(c.team, c.player)}: ${said}`;
  if (c.kind === 'yourHole') return `${hole}, your hole: ${v == null ? said : player(c.team, v)}`;
  if (c.kind === 'game') return `${hole}, ${GAMES[c.game] || c.game}: ${v == null ? said : team(v)}`;
  return `${hole}, Wolf: ${v ? `${team(v.wolf_team_id)}${v.partner_team_id ? ` with ${team(v.partner_team_id)}` : ' alone'}` : said}`;
}

// ── What a row sends ──
// Returns { path, body } for the scorecard API.
export function toRequest(row, cells = row.cells) {
  const group = row.group ? 'match/' : '';
  const at = (p) => `${group}${row.token}/${p}`;
  if (!cells) return { path: at(row.api), body: row.body };
  const list = Object.entries(cells).map(([cell, c]) => ({
    ...parseCell(cell), v: c.v, t: c.t, n: orderOf(c),
    more: { tap: c.only ? undefined : c.id, undo: c.undo, before: c.before && { tap: c.before.id, strokes: c.before.v, typed_at: c.before.t } },
  }));
  const hole_number = row.hole;
  // One value a hole. (An old row and a new one can both be here: newest.)
  const one = list.reduce((a, b) => (b.n > a.n ? b : a));
  switch (row.api) {
    case 'hole':
      if (!row.group) return { path: at('hole'), body: { hole_number, strokes: one.v, typed_at: one.t, ...one.more } };
      return { path: at('hole'), body: { hole_number, scores: list.map((c) => ({ team_id: c.team, strokes: c.v, typed_at: c.t, ...c.more })) } };
    case 'players': {
      const size = Math.max(row.size || 0, ...list.map((c) => c.player + 1));
      const fill = () => Array.from({ length: size }, () => null);
      const body = { hole_number, strokes: fill(), typed_at: fill(), tap: fill(), undo: fill(), before: fill() };
      for (const c of list) { body.strokes[c.player] = c.v; body.typed_at[c.player] = c.t; for (const k of ['tap', 'undo', 'before']) body[k][c.player] = c.more[k] ?? null; }
      return { path: at('players-hole'), body };
    }
    case 'bbb': {
      const body = { hole_number, typed_at: {} };
      for (const c of list) { body[c.game] = c.v; body.typed_at[c.game] = c.t; }
      return { path: at('bbb'), body };
    }
    case 'wolf':
      return { path: at('wolf'), body: { hole_number, ...one.v, typed_at: one.t } };
    case 'your-hole':
      return { path: at('your-hole'), body: { hole_number, player_index: one.v, ...(row.group ? { team_id: one.team } : {}), typed_at: one.t } };
    default:
      return null;
  }
}
