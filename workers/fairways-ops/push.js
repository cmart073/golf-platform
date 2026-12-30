// The monitor's phone alerts: send now, keep what ntfy refuses, send it
// again on every 5-minute run until ntfy takes it (FL-87). Rows and why:
// functions/_alert_queue.js.
//
// - One waiting row per check. If a check goes down and comes back before
//   ntfy answers, the phone gets one message with both lines, so "down" is
//   never the last word.
// - Waiting site errors go together in one message, server errors first.
// - A clear refusal (any HTTP status) is tried again on every run.
// - No answer at all is different: ntfy may have taken the alert and only
//   answered too late. That alert goes again only once ntfy answers a small
//   health question quickly, with growing pauses, or after 6 hours. So a
//   slow ntfy costs a few copies a day at most, never one every 5 minutes.
// - A try is written down before it is sent, and what this copy of the
//   Worker sent is remembered, so a database that can't save never makes an
//   alert repeat.
// - 3 days after its newest news an alert is given up, and the row
//   'alert_queue' says so.
import { alertTopic } from '../../functions/_secrets.js';
import { pushNtfy, accepted, whyNot, centralTime, fitBytes, MAX_BODY_BYTES } from '../../functions/_alert_queue.js';
import { short } from './checks.js';

export const GIVE_UP_MS = 72 * 3600 * 1000;
export const LOST_SHOWN_MS = 7 * 24 * 3600 * 1000;
const SITE_PER_MESSAGE = 5;
const PUSH_MS = 30000;   // no visitor waits here
const HEALTH_MS = 8000;
// Pause in minutes after the 1st, 2nd, ... try that got no answer.
const PAUSES = [0, 15, 30, 60, 60, 60, 60];
const LONG_PAUSE = 360;
const LATE = 'Sent late: ntfy did not take it at first.';

const memory = new Map();   // check -> held alert, only while the database can't keep it
const sentHere = new Set(); // rows this copy got accepted but could not remove
const lastTold = new Map(); // check -> newest alert the phone got from this copy

export function _resetPush() { memory.clear(); sentHere.clear(); lastTold.clear(); }

// Does ntfy answer right now? Asked at most once per run, and only when an
// unanswered try is waiting. A question only: no message, no alert name.
export function healthCheck(fetcher = fetch) {
  let asked = null;
  return () => (asked ||= (async () => {
    try {
      const r = await fetcher('https://ntfy.sh/v1/health', { headers: { 'User-Agent': 'fairways-ops-monitor' }, signal: AbortSignal.timeout(HEALTH_MS) });
      return r.status < 500 && r.status !== 429;
    } catch { return false; }
  })());
}

// May something go out again after `maybe` tries without any answer, the
// last one at lastIso?
export async function mayRetry(maybe, lastIso, nowIso, healthy) {
  if (!maybe) return true;
  const min = (Date.parse(nowIso) - Date.parse(lastIso)) / 60000 + 0.5;
  if (!(min < LONG_PAUSE)) return true;
  return min >= (PAUSES[maybe - 1] ?? LONG_PAUSE) && healthy();
}

const tagsFor = (a) => a.tags || (/(back up|alerts on)$/.test(a.title) ? 'white_check_mark,golf' : 'warning,golf');

export async function pushAlert(env, alert, fetcher = fetch) {
  console.log(`[fairways-ops] ${alert.title}: ${alert.body}`);
  const r = await pushNtfy(env, { ...alert, tags: tagsFor(alert) }, fetcher, PUSH_MS);
  if (!r.skipped && !accepted(r)) console.error('[fairways-ops] ntfy did not take an alert:', short(r.ntfy_error || whyNot(r)));
  return r;
}

const parse = (text) => { try { const d = JSON.parse(text); return Array.isArray(d?.lines) ? d : null; } catch { return null; } };

const trim = (lines) => (lines.length > 8 ? [lines[0], ...lines.slice(-7)] : lines);

function add(held, alert, nowIso) {
  return {
    title: alert.title, priority: alert.priority || 'high', tags: tagsFor(alert),
    lines: trim([...(held?.lines || []), `${centralTime(nowIso)} ${alert.body}`]), why: held?.why || '', maybe: 0, at: nowIso,
  };
}

// Older lines first, then the newer ones not in there yet; the newer title.
function join(older, newer) {
  if (!older) return newer;
  return { ...newer, lines: trim([...older.lines, ...newer.lines.filter((l) => !older.lines.includes(l))]), maybe: Math.max(older.maybe || 0, newer.maybe || 0) };
}

const message = (d) => ({ title: d.title, priority: d.priority, tags: d.tags, body: [...d.lines, LATE].join('\n') });

// Send one alert for a check. Never throws and never loses it quietly.
export async function deliver(env, check, alert, fetcher = fetch, nowIso = new Date().toISOString()) {
  const id = `waiting:ops:${check}`;
  if (!alertTopic(env)) return pushAlert(env, alert, fetcher); // off: logged only, as before
  let row = null;
  try { row = await env.DB.prepare('SELECT * FROM monitor_state WHERE check_id = ?').bind(id).first(); } catch { /* database down: send anyway */ }
  if (row && sentHere.has(sig(row))) row = null;
  const stored = row && parse(row.last_detail);
  const old = memory.has(check) ? join(stored, memory.get(check)) : stored;
  const held = add(old, alert, nowIso);
  const r = old ? await pushAlert(env, message(held), fetcher) : await pushAlert(env, alert, fetcher);
  if (accepted(r)) {
    lastTold.set(check, held);
    memory.delete(check);
    if (row) await remove(env, row);
    return r;
  }
  held.why = whyNot(r);
  held.maybe = typeof r.ntfy === 'number' ? 0 : 1;
  if (await keep(env, id, held, nowIso)) memory.delete(check); else memory.set(check, held);
  return r;
}

async function keep(env, id, held, nowIso) {
  try {
    await env.DB.prepare(
      `INSERT INTO monitor_state (check_id, status, fails, last_ok_at, last_fail_at, last_detail, updated_at)
       VALUES (?, 'waiting', 1, NULL, ?, ?, ?)
       ON CONFLICT(check_id) DO UPDATE SET fails = fails + 1, last_fail_at = excluded.last_fail_at, last_detail = excluded.last_detail, updated_at = excluded.updated_at`
    ).bind(id, nowIso, JSON.stringify(held), held.at || nowIso).run();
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

// Write the try down first, as one that got no answer until we know better.
// False = can't save, so don't send.
async function claim(env, row, nowIso) {
  const d = parse(row.last_detail);
  const detail = JSON.stringify({ ...d, maybe: (d.maybe || 0) + 1 });
  try {
    const r = await env.DB.prepare('UPDATE monitor_state SET fails = fails + 1, last_fail_at = ?, last_detail = ? WHERE check_id = ? AND last_detail = ?').bind(nowIso, detail, row.check_id, row.last_detail).run();
    if (r?.meta?.changes === 0) return false; // changed or sent by another run
    row.last_detail = detail;
    return true;
  } catch { return false; }
}

// ntfy clearly refused: this try can't have arrived, so the next run may
// send it again.
async function refused(env, row, why) {
  const d = parse(row.last_detail);
  const detail = JSON.stringify({ ...d, why, maybe: Math.max(0, d.maybe - 1) });
  try {
    await env.DB.prepare('UPDATE monitor_state SET last_detail = ? WHERE check_id = ? AND last_detail = ?').bind(detail, row.check_id, row.last_detail).run();
    row.last_detail = detail;
  } catch { /* stays "no answer": a longer pause, never a repeat */ }
}

const rank = (row) => (row.check_id.startsWith('waiting:ops:') ? 0 : row.check_id.startsWith('waiting:site:server:') ? 1 : 2);

// ntfy turned this one message down (not us, not everyone): the others may
// still go through.
const onlyThisOne = (r) => r?.ntfy >= 400 && r.ntfy < 500 && ![401, 403, 408, 429].includes(r.ntfy);

// Alerts kept in memory while the database was down go into their row, or
// out by themselves while it still is.
async function sendMemory(env, rows, fetcher, nowIso, healthy, out) {
  for (const [check, mem] of [...memory]) {
    const id = `waiting:ops:${check}`;
    if (rows) {
      const row = rows.find((r) => r.check_id === id && !sentHere.has(sig(r)));
      const held = join(row && parse(row.last_detail), mem);
      if (await keep(env, id, held, mem.tried || mem.at)) {
        memory.delete(check);
        const now = { check_id: id, last_detail: JSON.stringify(held), last_fail_at: mem.tried || mem.at, updated_at: held.at };
        if (row) Object.assign(row, now); else rows.push(now);
        continue;
      }
    }
    if (!(await mayRetry(mem.maybe, mem.tried || mem.at, nowIso, healthy))) continue;
    const r = await pushAlert(env, message(mem), fetcher);
    if (accepted(r)) { memory.delete(check); lastTold.set(check, mem); out.sent++; continue; }
    mem.tried = nowIso;
    if (typeof r.ntfy !== 'number') mem.maybe = (mem.maybe || 0) + 1;
    out.why = whyNot(r);
    return false;
  }
  return true;
}

// Start of every 5-minute run: send what is waiting. Stops at the first
// refusal that means ntfy isn't taking anything from us right now.
export async function sendWaiting(env, fetcher = fetch, nowIso = new Date().toISOString(), healthy = healthCheck(fetcher)) {
  const out = { sent: 0, lost: 0, why: '' };
  if (!alertTopic(env)) return out;
  let rows = null;
  try { rows = ((await env.DB.prepare("SELECT * FROM monitor_state WHERE check_id LIKE 'waiting:%' ORDER BY updated_at LIMIT 60").all())?.results || []).filter((x) => String(x.check_id).startsWith('waiting:')); } catch { /* database down */ }
  if (!(await sendMemory(env, rows, fetcher, nowIso, healthy, out)) || !rows) return out;
  const todo = [];
  for (const row of rows.sort((a, b) => rank(a) - rank(b))) {
    if (sentHere.has(sig(row)) || !parse(row.last_detail)) await remove(env, row); else todo.push(row);
  }
  const due = [];
  for (const row of todo) if (await mayRetry(parse(row.last_detail).maybe, row.last_fail_at, nowIso, healthy)) due.push(row);
  const groups = due.filter((r) => rank(r) === 0).map((r) => [r]);
  const site = due.filter((r) => rank(r) > 0).slice(0, SITE_PER_MESSAGE);
  if (site.length) groups.push(site);
  const gone = new Set();
  while (groups.length) {
    const group = groups.shift();
    const mine = [];
    for (const row of group) if (await claim(env, row, nowIso)) mine.push(row);
    if (!mine.length) continue;
    const r = await pushAlert(env, rank(mine[0]) === 0 ? checkMessage(mine[0]) : siteMessage(mine), fetcher);
    if (accepted(r)) {
      for (const row of mine) { await remove(env, row); gone.add(row); out.sent++; }
      continue;
    }
    out.why = whyNot(r);
    if (typeof r.ntfy === 'number') for (const row of mine) await refused(env, row, out.why);
    if (!onlyThisOne(r)) break;
    // One bad message must not hold back the others in its group.
    if (mine.length > 1) for (const row of mine) groups.push([row]);
  }
  // Given up only while ntfy is not taking it, never just for being old.
  for (const row of todo) {
    if (gone.has(row) || (!out.why && due.includes(row)) || Date.parse(nowIso) - Date.parse(row.updated_at) <= GIVE_UP_MS) continue;
    console.error('[fairways-ops] alert given up after 3 days:', short(row.last_detail));
    await remove(env, row);
    out.lost++;
  }
  return out;
}

// If the phone already heard newer news of this check (sent while the
// database was down), that stays the last word.
function checkMessage(row) {
  const d = parse(row.last_detail);
  const told = lastTold.get(row.check_id.slice('waiting:ops:'.length));
  return message(told && told.at > (d.at || row.updated_at) ? join(d, told) : d);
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
