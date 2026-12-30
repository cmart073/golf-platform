// The monitor's phone alerts: send now, keep what ntfy refuses, send it
// again on every 5-minute run until ntfy takes it (FL-87). Rows and why:
// functions/_alert_queue.js.
//
// - One waiting row per check. If a check goes down and comes back before
//   ntfy answers, the phone gets one message with both lines, so "down" is
//   never the last word.
// - Waiting site errors go together in one message, server errors first.
// - A try is written down before it is sent, and what this copy of the
//   Worker sent is remembered, so a database that can't save never makes an
//   alert repeat. If ntfy took it but its answer got lost, or Cloudflare
//   restarts the Worker in between, it can arrive twice; never zero times.
// - After 3 days an alert is given up, and the row 'alert_queue' says so.
import { alertTopic } from '../../functions/_secrets.js';
import { pushNtfy, accepted, whyNot, centralTime, fitBytes, MAX_BODY_BYTES } from '../../functions/_alert_queue.js';
import { short } from './checks.js';

export const GIVE_UP_MS = 72 * 3600 * 1000;
export const LOST_SHOWN_MS = 7 * 24 * 3600 * 1000;
const SITE_PER_MESSAGE = 5;
const LATE = 'Sent late: ntfy did not take it at first.';

const memory = new Map();   // check -> held alert, only while the database can't keep it
const sentHere = new Set(); // rows this copy got accepted but could not remove

export function _resetPush() { memory.clear(); sentHere.clear(); }

const tagsFor = (a) => a.tags || (/(back up|alerts on)$/.test(a.title) ? 'white_check_mark,golf' : 'warning,golf');

export async function pushAlert(env, alert, fetcher = fetch) {
  console.log(`[fairways-ops] ${alert.title}: ${alert.body}`);
  const r = await pushNtfy(env, { ...alert, tags: tagsFor(alert) }, fetcher);
  if (!r.skipped && !accepted(r)) console.error('[fairways-ops] ntfy did not take an alert:', short(r.ntfy_error || whyNot(r)));
  return r;
}

const parse = (text) => { try { const d = JSON.parse(text); return Array.isArray(d?.lines) ? d : null; } catch { return null; } };

function add(held, alert, nowIso) {
  const lines = [...(held?.lines || []), `${centralTime(nowIso)} ${alert.body}`];
  return {
    title: alert.title, priority: alert.priority || 'high', tags: tagsFor(alert),
    lines: lines.length > 8 ? [lines[0], ...lines.slice(-7)] : lines, why: held?.why || '',
  };
}

const message = (d) => ({ title: d.title, priority: d.priority, tags: d.tags, body: [...d.lines, LATE].join('\n') });

// Send one alert for a check. Never throws and never loses it quietly.
export async function deliver(env, check, alert, fetcher = fetch, nowIso = new Date().toISOString()) {
  const id = `waiting:ops:${check}`;
  if (!alertTopic(env)) return pushAlert(env, alert, fetcher); // off: logged only, as before
  let row = null;
  try { row = await env.DB.prepare('SELECT * FROM monitor_state WHERE check_id = ?').bind(id).first(); } catch { /* database down: send anyway */ }
  if (row && sentHere.has(sig(row))) row = null;
  const old = memory.get(check) || (row && parse(row.last_detail));
  const held = add(old, alert, nowIso);
  const r = old ? await pushAlert(env, message(held), fetcher) : await pushAlert(env, alert, fetcher);
  if (accepted(r)) {
    memory.delete(check);
    if (row) await remove(env, row);
    return r;
  }
  held.why = whyNot(r);
  if (await keep(env, id, held, nowIso, row)) memory.delete(check); else memory.set(check, held);
  return r;
}

async function keep(env, id, held, nowIso, row) {
  try {
    await env.DB.prepare(
      `INSERT INTO monitor_state (check_id, status, fails, last_ok_at, last_fail_at, last_detail, updated_at)
       VALUES (?, 'waiting', 1, NULL, ?, ?, ?)
       ON CONFLICT(check_id) DO UPDATE SET fails = fails + 1, last_fail_at = excluded.last_fail_at, last_detail = excluded.last_detail, updated_at = excluded.updated_at`
    ).bind(id, nowIso, JSON.stringify(held), row?.updated_at || nowIso).run();
    return true;
  } catch { return false; }
}

const sig = (row) => `${row.check_id}|${row.last_detail}`;

// Remove a row only if it still says what was sent.
async function remove(env, row) {
  try {
    await env.DB.prepare('DELETE FROM monitor_state WHERE check_id = ? AND last_detail = ?').bind(row.check_id, row.last_detail).run();
    sentHere.delete(sig(row));
  } catch {
    if (sentHere.size > 200) sentHere.clear();
    sentHere.add(sig(row));
  }
}

// Write the try down first. False = can't save, so don't send.
async function claim(env, row, nowIso) {
  try {
    const r = await env.DB.prepare('UPDATE monitor_state SET fails = fails + 1, last_fail_at = ? WHERE check_id = ? AND last_detail = ?').bind(nowIso, row.check_id, row.last_detail).run();
    return r?.meta?.changes !== 0;
  } catch { return false; }
}

const rank = (row) => (row.check_id.startsWith('waiting:ops:') ? 0 : row.check_id.startsWith('waiting:site:server:') ? 1 : 2);

// ntfy turned this one message down (not us, not everyone): the others may
// still go through.
const onlyThisOne = (r) => r?.ntfy >= 400 && r.ntfy < 500 && ![401, 403, 408, 429].includes(r.ntfy);

// Start of every 5-minute run: send what is waiting. Stops at the first
// refusal that means ntfy isn't taking anything from us right now.
export async function sendWaiting(env, fetcher = fetch, nowIso = new Date().toISOString()) {
  const out = { sent: 0, lost: 0, why: '' };
  if (!alertTopic(env)) return out;
  for (const [check, held] of [...memory]) {
    const r = await pushAlert(env, message(held), fetcher);
    if (!accepted(r)) { out.why = whyNot(r); return out; }
    memory.delete(check); out.sent++;
  }
  let rows;
  try { rows = (await env.DB.prepare("SELECT * FROM monitor_state WHERE check_id LIKE 'waiting:%' ORDER BY updated_at LIMIT 60").all())?.results || []; } catch { return out; }
  rows = rows.filter((x) => String(x.check_id).startsWith('waiting:'));
  const todo = [];
  for (const row of rows.sort((a, b) => rank(a) - rank(b))) {
    if (sentHere.has(sig(row)) || !parse(row.last_detail)) await remove(env, row); else todo.push(row);
  }
  const groups = todo.filter((r) => rank(r) === 0).map((r) => [r]);
  const site = todo.filter((r) => rank(r) > 0).slice(0, SITE_PER_MESSAGE);
  if (site.length) groups.push(site);
  for (const group of groups) {
    const mine = [];
    for (const row of group) if (await claim(env, row, nowIso)) mine.push(row);
    if (!mine.length) continue;
    const r = await pushAlert(env, rank(mine[0]) === 0 ? message(parse(mine[0].last_detail)) : siteMessage(mine), fetcher);
    if (!accepted(r)) { out.why = whyNot(r); if (onlyThisOne(r)) continue; break; }
    for (const row of mine) { await remove(env, row); out.sent++; }
  }
  if (out.why) {
    for (const row of todo) {
      if (Date.parse(nowIso) - Date.parse(row.updated_at) > GIVE_UP_MS) {
        console.error('[fairways-ops] alert given up after 3 days:', short(row.last_detail));
        await remove(env, row); out.lost++;
      }
    }
  }
  return out;
}

function siteMessage(rows) {
  const each = Math.floor((MAX_BODY_BYTES - 100) / rows.length) - 2;
  return {
    title: rows.length === 1 ? 'Fairways Live error' : `Fairways Live: ${rows.length} errors`,
    priority: 'high', tags: 'warning,golf',
    body: [...rows.map((r) => fitBytes(parse(r.last_detail).lines.join('\n'), each)), LATE].join('\n\n'),
  };
}

// The row 'alert_queue' for Ops Watch. Written only once something was
// refused, then kept up to date:
//   ok       nothing waiting (says when ntfy last refused one)
//   waiting  alerts ntfy has not taken yet; sent again every 5 minutes
//   lost     an alert was given up after 3 days; shown for 7 days
export async function recordQueue(env, result, nowIso) {
  try {
    const prev = await env.DB.prepare('SELECT * FROM monitor_state WHERE check_id = ?').bind('alert_queue').first();
    const list = (await env.DB.prepare("SELECT * FROM monitor_state WHERE check_id LIKE 'waiting:%' LIMIT 60").all())?.results || [];
    const waiting = list.filter((r) => String(r.check_id).startsWith('waiting:') && !sentHere.has(sig(r)));
    if (!prev && !waiting.length && !result.lost) return null;
    const why = result.why || waiting.map((r) => parse(r.last_detail)?.why).find(Boolean) || '';
    const lastFail = waiting.map((r) => r.last_fail_at).concat(result.lost ? nowIso : []).filter(Boolean).sort().pop() || prev?.last_fail_at || null;
    const keepLost = prev?.status === 'lost' && Date.parse(nowIso) - Date.parse(prev.last_ok_at || nowIso) < LOST_SHOWN_MS;
    const lost = result.lost > 0 || keepLost;
    const parts = [];
    if (result.lost) parts.push(`${result.lost} given up after 3 days (${centralTime(nowIso)})`);
    else if (keepLost) parts.push(String(prev.last_detail || '').split('; ')[0]);
    parts.push(waiting.length ? `${waiting.length} waiting, last try: ${why || 'refused'}` : 'nothing waiting');
    if (!waiting.length && lastFail) parts.push(`ntfy last refused one ${centralTime(lastFail)}`);
    // For 'lost', last_ok_at holds when it was given up.
    const okAt = result.lost ? nowIso : keepLost ? prev.last_ok_at : waiting.length ? prev?.last_ok_at ?? null : nowIso;
    const state = { check_id: 'alert_queue', status: lost ? 'lost' : waiting.length ? 'waiting' : 'ok', fails: waiting.length, last_ok_at: okAt, last_fail_at: lastFail, last_detail: short(parts.join('; ')), updated_at: nowIso };
    await env.DB.prepare(
      `INSERT INTO monitor_state (check_id, status, fails, last_ok_at, last_fail_at, last_detail, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(check_id) DO UPDATE SET status = excluded.status, fails = excluded.fails,
         last_ok_at = excluded.last_ok_at, last_fail_at = excluded.last_fail_at,
         last_detail = excluded.last_detail, updated_at = excluded.updated_at`
    ).bind(state.check_id, state.status, state.fails, state.last_ok_at, state.last_fail_at, state.last_detail, state.updated_at).run();
    return state;
  } catch { return null; }
}
