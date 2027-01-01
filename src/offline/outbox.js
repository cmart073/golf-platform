// FL-84: every tap on a scorecard goes through here.
//
// 1. It is stored on the phone first, then sent. Closing the page, losing
//    signal or a slow server can't lose it.
// 2. There is one row per card and hole, with one entry per box changed.
//    Changing a box again replaces that entry only, so an old number can
//    never go out after a newer one.
// 3. Rows go side by side, each with a time limit. A box changed while its
//    row is being sent stays, and goes next.
// 4. Trouble on the way (no signal, a busy server) is tried again for as
//    long as it takes. A real "no" from the server (the round is closed, the
//    link was replaced) is kept with its reason, tried again now and then,
//    and only removed if the scorer says so.
//
// A send that arrives twice or late does no harm: each box carries the time
// it was typed and the server keeps the one typed last (functions/_typed.js).
import { api } from '../api.js';
import { listRows, editRows, anyLoose } from './store.js';
import { serverNow, serverTime, clockKnown } from './clock.js';
import { toRequest, sameCard, holeCell, orderOf } from './card.js';

const AT_ONCE = 4;
const SEND_MS = 15_000; // time limit for a first try; later tries get longer
const SEND_MAX_MS = 45_000;
const WAIT_MS = 3_000; // how long a Save waits for the answer before moving on
const AGAIN_MS = 2_000;
const AGAIN_MAX_MS = 30_000;
const REFUSED_MS = 60_000;
const REFUSED_MAX_MS = 600_000;
const TICK_MS = 10_000;
const FORGET_MS = 60 * 86_400_000;
const LINK_GONE = [404, 410];
const UNDO_MOST = 20; // as many as the server reads (functions/_typed.js)

// ── News, for the pages and for other tabs ──
// { type: 'change' } the rows changed; 'sent' { row, cells, res };
// 'retry' { row }; 'failed' { row, message }; 'dropped' { row, message }.
const ears = new Set();
let channel = null;
try {
  channel = typeof BroadcastChannel === 'function' && typeof window !== 'undefined' ? new BroadcastChannel('fairways-outbox') : null;
  if (channel) channel.onmessage = (e) => hear(e.data);
} catch { /* one tab at a time, then */ }
function hear(msg) { if (msg.type === 'sent') remember(msg.cells, msg.res); for (const f of [...ears]) { try { f(msg); } catch (e) { console.error(e); } } }
function tell(msg) { hear(msg); try { channel?.postMessage(msg); } catch { /* not important */ } }
export function listen(f) { ears.add(f); return () => ears.delete(f); }

// Lately sent taps: when each was typed, and what it was put over on the
// server (what the card shows while an Undo is on its way).
const sent = new Map();
function remember(cells, res) {
  for (const [cell, c] of Object.entries(cells || {})) {
    const box = res?.cells?.[cell];
    if (!c.id || c.only || !box) continue;
    sent.set(c.id, { t: c.t, ...('was' in box ? { was: box.was } : {}) });
    if (sent.size > 60) sent.delete(sent.keys().next().value);
  }
}

// ── Saving ──

export function newId() {
  const b = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

// Which of two waiting values for one box came later: its number (n), or for
// one from before FL-93 the time it was typed.
const nextOf = (old) => Math.max(Date.now(), old ? orderOf(old) + 1 : 0);
// A waiting score as the one typed over it keeps it (before). null: the box
// only waits to take something back.
const scoreIn = (c) => (!c || c.only ? null : { id: c.id || newId(), v: c.v, t: c.t, ...(c.phone ? { phone: true } : {}) });
// Two waiting values for the same box (it waited on an old link and on the
// new one): the later stands, and nothing either of them says gets lost.
function join(a, b) {
  if (!a || !b) return a || b;
  const [first, then] = orderOf(a) > orderOf(b) ? [b, a] : [a, b];
  const undo = [...new Set([...(first.undo || []), ...(then.undo || [])])].slice(-UNDO_MOST);
  const under = [scoreIn(first), first.before].find((x) => x && !undo.includes(x.id));
  if (then.only && under) return { ...then, ...under, only: undefined, undo };
  return { ...then, ...(undo.length ? { undo } : {}), ...(then.before || !under ? {} : { before: under }) };
}

const fresh = (row) => ({ ...row, status: 'pending', attempts: 0, next_at: 0, tried_at: 0, last_error: null, code: null, updated_at: Date.now() });

// Store changed boxes of one hole and start sending.
//   card: { token, group, event_id, team_id }  the scorecard link and whose it is
//   api: 'hole' | 'players' | 'bbb' | 'wolf' | 'your-hole'
//   cells: { [cell]: { v, seen, say } }  seen: typed time of what was on
//   screen. This change came after it, so it always gets a later time, also
//   when this phone's clock is slow. say: the box in words. id: this tap's
//   own id, so Undo can name it (made here if not given). again: ids of taps
//   on this same number just before (a double tap): Undo takes those back too.
//   onStored(): called once it's on the phone.
// Answers within a few seconds, never throws:
//   { sent: true, res } | { waiting: true } | { refused: 'reason' }
// with loose: true when the phone could not store it (see store.js).
// (add() can also answer { dropped: 'reason' }: not allowed, and not kept.)
export async function save({ card, api: route, hole, cells, size, onStored }) {
  const key = `${route}:${card.token}:${hole}`;
  const row = await editRows((rows) => {
    let r = rows.find((x) => x.v === 2 && x.dedup_key === key);
    r = r || {
      v: 2, dedup_key: key, lane: key, api: route, token: card.token, group: !!card.group, hole,
      cells: {}, created_at: Date.now(),
    };
    const wrong = r.status === 'failed' && r.code === 400 ? Object.keys(r.cells) : []; // never was a score
    r = fresh({ ...r, size, card: { event_id: card.event_id, team_id: card.team_id || null }, cells: nameTeam(r.cells, card.team_id) });
    for (const [cell, c] of Object.entries(cells)) {
      const old = r.cells[cell];
      // What it is typed over, if the server may not have that yet: it goes
      // along with its own time, so an Undo of this one gives it back.
      const before = c.again?.includes(old?.id) ? old.before : wrong.includes(cell) ? null : scoreIn(old);
      r.cells[cell] = {
        v: c.v, t: Math.max(serverNow(), (old && !old.only ? old.t : 0) + 1, (c.seen || 0) + 1), n: nextOf(old), say: c.say, id: c.id || newId(),
        ...(before ? { before } : {}), ...(old?.undo ? { undo: old.undo } : {}),
      };
    }
    return { put: [r], out: r };
  });
  tell({ type: 'change' });
  const mine = Object.fromEntries(Object.keys(cells).map((c) => [c, row.cells[c].n]));
  onStored?.();
  const answer = answerFor(row, mine);
  drain();
  return answer;
}

// Undo (FL-93): take back one tap.
//
// It only names the tap. The server remembers every tap, and the box goes
// back to the newest score nobody took back, whoever typed it and whatever
// got there first (functions/_typed.js). An earlier number that is still
// waiting here goes along with the time it was typed.
//   ids: the tap (and the same number tapped just before it), was: what the
//   box held before, to show until the server has said what it holds.
// Nothing happens if the box was changed again on this phone since.
export async function takeBack({ card, api: route, hole, cell, ids, was, size, say, onStored }) {
  const key = `${route}:${card.token}:${hole}`;
  const row = await editRows((rows) => {
    let r = rows.find((x) => x.v === 2 && x.dedup_key === key);
    const now = r?.cells[cell];
    if (now && now.id !== ids.at(-1)) return { out: null };
    r = fresh({
      v: 2, dedup_key: key, lane: key, api: route, token: card.token, group: !!card.group, hole, cells: {}, created_at: Date.now(),
      ...r, size, card: { event_id: card.event_id, team_id: card.team_id || null },
    });
    const undo = [...(now?.undo || []), ...ids].slice(-UNDO_MOST);
    const over = sent.get(ids[0]) || {};
    r.cells[cell] = {
      // No score of its own: its time is the tap's with a minus, all that the
      // page from before FL-93 would send of it (functions/_typed.js).
      ...(now?.before || { v: 'was' in over ? over.was : was, t: -(now?.t || sent.get(ids.at(-1))?.t || 1), only: true }),
      n: nextOf(now), undo, back: ids[0], say,
    };
    return { put: [r], out: r };
  });
  onStored?.();
  if (!row) return { sent: true, res: null };
  tell({ type: 'change' });
  const answer = answerFor(row, { [cell]: row.cells[cell].n });
  drain();
  return answer;
}

// Store something that is added, not set: a press or a mulligan.
export async function add({ card, api: route, body, lane, say }) {
  const op = newId();
  const row = await editRows(() => {
    const r = fresh({
      v: 2, dedup_key: `op:${op}`, lane: `${route}:${card.token}:${lane ?? op}`, api: route, token: card.token, group: !!card.group, say,
      card: { event_id: card.event_id, team_id: card.team_id || null }, body: { ...body, op_id: op }, created_at: Date.now(),
    });
    return { put: [r], out: r };
  });
  tell({ type: 'change' });
  const answer = answerFor(row, null);
  drain();
  return answer;
}

function answerFor({ id, loose }, mine) {
  return new Promise((ok) => {
    const done = (v) => { clearTimeout(t); stop(); ok(loose ? { ...v, loose } : v); };
    const t = setTimeout(() => done({ waiting: true }), WAIT_MS);
    const stop = listen((m) => {
      if (m.row?.id !== id) return;
      if (m.type === 'sent') {
        if (!mine || Object.entries(mine).every(([c, n]) => m.cells?.[c] && orderOf(m.cells[c]) >= n)) done({ sent: true, res: m.res, cells: m.cells });
      } else if (m.type === 'retry') done({ waiting: true });
      else if (m.type === 'failed') done({ refused: m.message });
      else if (m.type === 'dropped') done({ dropped: m.message });
    });
  });
}

// ── Sending ──

const flying = new Set(); // row ids this tab is sending now
const hurry = new Set(); // row ids to try now, whatever their next time is

// Send what can go. now: also what is waiting for its next try.
// refused: also what the server said no to.
export async function drain({ now = false, refused = false } = {}) {
  const rows = await listRows();
  const at = Date.now();
  if (now || refused) {
    for (const r of rows) if (r.status === 'failed' ? refused : now) hurry.add(r.id);
  }
  const lanes = new Set();
  for (const r of rows) {
    if (r.v !== 2 || lanes.has(r.lane)) continue;
    lanes.add(r.lane); // the oldest in a lane goes first, the rest wait for it
    if (flying.has(r.id)) continue;
    if (flying.size >= AT_ONCE) break;
    if ((r.hold_until || 0) > at) continue; // the server asked for a pause
    if (!hurry.has(r.id) && (r.next_at || 0) > at) continue;
    hurry.delete(r.id);
    flying.add(r.id);
    fly(r.id).catch((e) => console.error(e)).finally(() => { flying.delete(r.id); tell({ type: 'change' }); drain(); });
  }
}

async function fly(id) {
  let row = (await listRows()).find((r) => r.id === id);
  if (!row) return; // sent by another tab a moment ago
  const timeout = Math.min(SEND_MS + 10_000 * (row.attempts || 0), SEND_MAX_MS);
  const post = (cells) => { const r = toRequest(row, cells); return api.postScore(r.path, r.body, timeout); };
  try {
    row = await inServerTime(row);
    if (!row) return;
    await landed(row, row.cells, await post(row.cells));
  } catch (e) {
    // One bad box fails a whole hole (a player the organizer removed). Send
    // the boxes one by one, so the good ones get in.
    if (e.fromServer && e.status === 400 && row.cells && Object.keys(row.cells).length > 1) {
      let last = null;
      for (const [cell, c] of Object.entries(row.cells)) {
        try { await landed(row, { [cell]: c }, await post({ [cell]: c })); } catch (err) { last = err; }
      }
      if (last) await missed(row, last);
    } else await missed(row, e);
  }
}

// Scores from the page before FL-84 were timed by the phone's own clock. Put
// that right before they're compared with anyone else's.
async function inServerTime(row) {
  if (!Object.values(row.cells || {}).some((c) => c.phone || c.before?.phone)) return row;
  if (!clockKnown()) {
    try { await api.loadCard(row.group ? 'group' : 'team', row.token); } catch (e) { if (!e.fromServer) throw e; }
    if (!clockKnown()) return row;
  }
  return editRows((rows) => {
    const r = rows.find((x) => x.id === row.id);
    if (!r) return { out: null };
    for (const c of Object.values(r.cells).flatMap((x) => [x, x.before])) if (c?.phone) { c.t = serverTime(c.t); delete c.phone; }
    return { put: [r], out: r };
  });
}

// The server has decided on these boxes. Take them off the phone, except one
// that was changed again since: that goes next, with the time it was typed.
async function landed(row, cells, res) {
  const named = cells && fullNames(cells, res);
  remember(named, res); // before the row changes: an Undo may be next
  await editRows((rows) => {
    const r = rows.find((x) => x.id === row.id);
    if (!r) return {};
    if (!cells) return { del: [r.id] };
    for (const [cell, c] of Object.entries(cells)) {
      const left = r.cells[cell];
      if (!left) continue;
      if (orderOf(left) === orderOf(c)) { delete r.cells[cell]; continue; }
      // This tap got in and is being taken back: until that is through, show
      // what it was put over there, which this phone may not have seen.
      const over = sent.get(c.id);
      if (left.only && left.back === c.id && over && 'was' in over) left.v = over.was;
    }
    return Object.keys(r.cells).length ? { put: [fresh(r)] } : { del: [r.id] };
  });
  tell({ type: 'sent', row, cells: named, res });
  drain({ now: true }); // signal is good: bring the rest forward
}

function isRefusal(e) {
  return !!e.fromServer && e.status >= 400 && e.status < 500 && ![408, 425, 429].includes(e.status);
}

async function missed(row, e) {
  const refused = isRefusal(e);
  const message = String(e?.message || e);
  // A press or mulligan the rules don't allow: say so and let it go.
  if (refused && !row.cells && e.status === 400) {
    await editRows(() => ({ del: [row.id] }));
    tell({ type: 'dropped', row, message });
    return;
  }
  const kept = await editRows((rows) => {
    const r = rows.find((x) => x.id === row.id);
    if (!r) return {};
    // Moved to the card's new link meanwhile: this "no" was about the old one.
    if (r.token !== row.token) return { out: r };
    const at = Date.now();
    r.tried_at = at;
    // Changed while it was on its way: this is a new score, so try it now.
    const changed = row.cells && Object.entries(r.cells).some(([cell, c]) => !row.cells[cell] || orderOf(row.cells[cell]) !== orderOf(c));
    if (changed) { r.tried_at = 0; return { put: [r], out: { ...r, status: 'pending' } }; }
    r.attempts = (r.attempts || 0) + 1;
    r.last_error = message;
    r.code = e.status || null;
    r.status = refused ? 'failed' : 'pending';
    const [first, most] = refused ? [REFUSED_MS, REFUSED_MAX_MS] : [AGAIN_MS, AGAIN_MAX_MS];
    r.next_at = at + Math.min(first * 2 ** Math.min(r.attempts - 1, 10), most);
    r.hold_until = e.status === 429 ? at + Math.min(e.retryAfter || 5, 60) * 1000 : 0;
    return { put: [r], out: r };
  });
  if (kept) tell(kept.status === 'failed' ? { type: 'failed', row: kept, message } : { type: 'retry', row: kept });
}

// What waits on this phone for a card: made on this link, or on another one
// that leads to the same card. ctx: the card, once it's known.
export async function rowsFor({ token, group, ctx = null }) {
  return (await listRows()).filter((r) => isFor(r, { token, group, ctx }));
}
export const isFor = (row, { token, group, ctx }) => row.v === 2
  && (row.token === token || (!!row.group === !!group && sameCard(ctx, row)));

// Send everything a card still holds, and say what is left. Used before a
// round is locked, and when the scorer taps "try again".
export async function flush(card, limit = 20_000) {
  const start = Date.now();
  await drain({ now: true, refused: true });
  for (;;) {
    const rows = await rowsFor(card);
    if (!rows.length) return { left: [] };
    const old = rows.some((r) => r.token !== card.token && r.status === 'failed' && LINK_GONE.includes(r.code));
    if (old && await adopt(card.ctx, card)) continue;
    const lanes = new Set();
    const heads = rows.filter((r) => !lanes.has(r.lane) && lanes.add(r.lane));
    const tried = heads.every((r) => !flying.has(r.id) && !hurry.has(r.id) && (r.tried_at || 0) >= start);
    if (tried || Date.now() - start > limit) return { left: rows };
    await new Promise((ok) => { const stop = listen(() => { stop(); ok(); }); setTimeout(() => { stop(); ok(); }, 400); });
  }
}

// The scorer said to drop it.
export async function discard(id) {
  await editRows(() => ({ del: [id] }));
  tell({ type: 'change' });
}

// The organizer gave this card a new link while the phone still held scores
// for the old one. The new link was opened here, for the same card, so what
// the old link refused goes with it. Answers how many holes moved.
export async function adopt(ctx, { token, group }) {
  const moved = await editRows((rows) => {
    const put = []; const del = [];
    for (const r of rows) {
      if (r.v !== 2 || r.token === token || !!r.group !== !!group) continue;
      if (r.status !== 'failed' || !LINK_GONE.includes(r.code) || !sameCard(ctx, r)) continue;
      const swap = (s) => s.replace(r.token, token);
      const next = fresh({ ...r, token, dedup_key: swap(r.dedup_key), lane: swap(r.lane) });
      const there = r.cells && [...rows, ...put].find((x) => x.v === 2 && x.id !== r.id && x.dedup_key === next.dedup_key);
      if (!there) { put.push(next); continue; }
      for (const [cell, c] of Object.entries(r.cells)) there.cells[cell] = join(there.cells[cell], c);
      Object.assign(there, fresh(there));
      if (!put.includes(there)) put.push(there);
      del.push(r.id);
    }
    return { put, del, out: put.length };
  });
  if (moved) { tell({ type: 'change' }); drain({ now: true }); }
  return moved;
}

// ── Rows from before FL-84 ──
// A phone can hold scores saved by the older page. Turn them into rows of
// today. The team's id isn't in an old team-card row, so it is "?" until the
// card is opened.
//
// When was it typed? The old page put the time of every try over the time of
// the last change. A row that was never tried since says when it was typed.
// For the others only the first save is sure, and that is the safe one: a
// score someone entered in between stays.
export function fromOldRow(r) {
  const p = r.payload || {};
  const group = r.type === 'match_hole';
  const token = group ? p.scorerToken : p.accessToken;
  const untouched = r.status === 'pending' && !r.last_error;
  const t = Number((untouched && r.updated_at) || r.created_at) || Date.now();
  const cells = {};
  if (r.type === 'team_hole') cells[holeCell('?', p.hole_number)] = { v: p.strokes, t, phone: true };
  else if (group) for (const s of p.scores || []) cells[holeCell(s.team_id, p.hole_number)] = { v: s.strokes, t, phone: true };
  // The old page sent every player's box: an empty one was not a change.
  else if (r.type === 'players_hole') (p.strokes || []).forEach((v, i) => { if (v != null) cells[`t:?:p:${p.hole_number}:${i}`] = { v, t, phone: true }; });
  if (!token || !Object.keys(cells).length) return null;
  const route = r.type === 'players_hole' ? 'players' : 'hole';
  const key = `${route}:${token}:${p.hole_number}`;
  return fresh({
    id: r.id, v: 2, dedup_key: key, lane: key, api: route, token, group, hole: p.hole_number,
    size: route === 'players' ? p.strokes.length : undefined, card: null, cells, created_at: t,
  });
}

// The answer names the team, so the card on screen can be put right.
function fullNames(cells, res) {
  const id = Object.keys(res?.cells || {}).map((k) => /^t:([^:]+):/.exec(k)?.[1]).find(Boolean);
  return nameTeam(cells, id);
}

function nameTeam(cells, teamId) {
  if (!teamId) return { ...cells };
  const out = {};
  for (const [cell, c] of Object.entries(cells)) {
    const name = cell.replace(/^t:\?:/, `t:${teamId}:`);
    out[name] = join(out[name], c);
  }
  return out;
}

export async function tidy() {
  await editRows((rows) => {
    const put = []; const del = [];
    const old = Date.now() - FORGET_MS;
    for (const r of rows) {
      if ((r.updated_at || r.created_at || 0) < old) { del.push(r.id); continue; }
      if (r.v === 2) continue;
      const next = fromOldRow(r);
      if (!next) { del.push(r.id); continue; }
      const there = [...rows.filter((x) => x.v === 2), ...put].find((x) => x.dedup_key === next.dedup_key);
      if (!there) { put.push(next); continue; }
      for (const [cell, c] of Object.entries(next.cells)) there.cells[cell] = join(there.cells[cell], c);
      if (!put.includes(there)) put.push(there);
      del.push(r.id);
    }
    return { put, del };
  });
}

// Runs on every page of the site, so scores left on the phone go out
// whichever page is opened next.
export function startOutbox() {
  if (typeof window === 'undefined') return;
  const all = () => drain({ now: true, refused: true });
  window.addEventListener('online', all);
  window.addEventListener('pageshow', (e) => { if (e.persisted) all(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') all(); });
  setInterval(() => drain(), TICK_MS);
  // Something the phone couldn't store: ask before the page is closed.
  window.addEventListener('beforeunload', (e) => { if (anyLoose()) { e.preventDefault(); e.returnValue = ''; } });
  tidy().catch((e) => console.error(e)).then(() => { tell({ type: 'change' }); all(); });
}
