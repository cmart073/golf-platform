// The monitor's alert emails (FL-87, FL-90): send now, keep what our mail
// does not take, send it again until it does. Sending and the daily numbers:
// functions/_alert_mail.js. Rows: functions/_alert_queue.js.
//
// - One waiting row per check. If a check goes down and comes back before
//   its email gets out, one email has both lines, so "down" is never the
//   last word.
// - Waiting site errors go together, five to an email.
// - News of a failed booking email goes like an outage: within minutes, and
//   apart from the errors' daily number.
// - Refused (Cloudflare said no) goes again on the next 5-minute run, and
//   doesn't count as one of the day's emails. When our sending limit is
//   reached, only once an hour, so booking emails come first. A
//   sign-in that is gone doesn't wait for that.
// - No clear answer: the email may have gone out. It goes again after
//   growing pauses and does count, so it can't fill the inbox.
// - Over the daily number: outages still go, at most one email an hour with
//   everything in it. Site errors wait for the next day.
// - Browser crashes and clean-up trouble: one summary a day, after 8 AM CT.
// - A try is written down before it is sent, and what this copy of the
//   Worker sent is remembered, so a database that can't save never makes an
//   alert repeat.
// - 3 days after its newest news an alert is given up if mail is still
//   down, and the row 'alert_queue' says so.
//
// Nothing here ever reports a failed email by sending an email: a failure
// only changes the waiting row.
import { sendAlertMail, takeSlot, giveBack, isLast, mailReady, whyNot, overLimit, fitBytes, MAX_BODY_BYTES, CAPPED, LAST_LINE } from '../../functions/_alert_mail.js';
import { centralTime } from '../../functions/_alert_queue.js';
import { short } from './checks.js';

export const GIVE_UP_MS = 72 * 3600 * 1000;
export const LOST_SHOWN_MS = 7 * 24 * 3600 * 1000;
export const SUMMARY_HOUR = 8; // CT
const SITE_PER_MESSAGE = 5;
const SEND_MS = 30000;   // no visitor waits here
// Minutes to wait after the 1st, 2nd, ... try with no clear answer.
const PAUSES = [15, 30, 60, 120, 240];
// Site errors wait longer, and together, so such tries leave room among the
// day's error emails for new errors.
const ERROR_PAUSES = [15, 60, 180, 360];
const LIMIT_PAUSE = 60;
const LATE = 'Sent late: our mail did not take it at first.';
const HELD_BACK = 'Sent late: the daily number of alert emails was used up.';
// Alerts that can wait for the once-a-day summary.
const DAILY_CHECKS = ['sweep'];

const memory = new Map();   // check -> held alert, only while the database can't keep it
const sentHere = new Set(); // rows this copy sent but could not remove
const lastTold = new Map(); // check -> newest alert emailed from this copy

export function _resetPush() { memory.clear(); sentHere.clear(); lastTold.clear(); }

const minutes = (fromIso, toIso) => (Date.parse(toIso) - Date.parse(fromIso)) / 60000 + 0.5;

// May something go out again after `maybe` tries with no clear answer, the
// last one at lastIso?
export function mayRetry(maybe, lastIso, nowIso, pauses = PAUSES) {
  return !maybe || !(minutes(lastIso, nowIso) < pauses[Math.min(maybe, pauses.length) - 1]);
}
const isUrgent = (a) => a.priority === 'urgent';
const paused = (d, lastIso, nowIso, pauses) => !mayRetry(d.maybe, lastIso, nowIso, pauses) || (overLimit(d.why) && !isUrgent(d) && minutes(lastIso, nowIso) < LIMIT_PAUSE);

const kindOf = (a) => (isUrgent(a) ? 'urgent' : 'outage');

export async function pushAlert(env, alert) {
  console.log(`[fairways-ops] ${alert.title}: ${alert.body}`);
  const r = await sendAlertMail(env, { title: alert.title, body: alert.body, urgent: isUrgent(alert) }, SEND_MS);
  if (!r.sent && !r.skipped) console.error('[fairways-ops] alert email not sent:', short(whyNot(r)));
  return r;
}

const parse = (text) => { try { const d = JSON.parse(text); return Array.isArray(d?.lines) ? d : null; } catch { return null; } };

const trim = (lines) => (lines.length > 8 ? [lines[0], ...lines.slice(-7)] : lines);

function add(held, alert, nowIso) {
  return {
    title: alert.title, priority: alert.priority || 'high',
    lines: trim([...(held?.lines || []), `${centralTime(nowIso)} ${alert.body}`]), why: held?.why || '', maybe: 0, at: nowIso, since: held?.since || nowIso,
  };
}

// Older lines first, then the newer ones not in there yet; the newer title.
function join(older, newer) {
  if (!older) return newer;
  return { ...newer, lines: trim([...older.lines, ...newer.lines.filter((l) => !older.lines.includes(l))]), maybe: Math.max(older.maybe || 0, newer.maybe || 0), since: older.since || newer.since };
}

// Nothing to add for one that was only waiting for this run.
const lateLine = (ds) => (ds.every((d) => !d.why) ? '' : ds.every((d) => !d.why || d.why === CAPPED) ? HELD_BACK : LATE);
const message = (d) => ({ title: d.title, priority: d.priority, body: [...d.lines, ...(d.n > 1 ? [`${d.n} such emails failed in all.`] : []), '', lateLine([d])].join('\n').trim() });

// Send one alert for a check. Never throws and never loses it quietly.
export async function deliver(env, check, alert, nowIso = new Date().toISOString()) {
  const id = `waiting:ops:${check}`;
  if (!mailReady(env)) return pushAlert(env, alert); // off: logged only
  let row = null;
  try { row = await env.DB.prepare('SELECT * FROM monitor_state WHERE check_id = ?').bind(id).first(); } catch { /* database down: send anyway */ }
  if (row && sentHere.has(sig(row))) row = null;
  const stored = row && parse(row.last_detail);
  const old = memory.has(check) ? join(stored, memory.get(check)) : stored;
  const held = add(old, alert, nowIso);
  const daily = DAILY_CHECKS.includes(check);
  const slot = daily ? { ok: false } : await takeSlot(env.DB, kindOf(alert), Date.parse(nowIso));
  let r;
  if (slot.ok) {
    r = await pushAlert(env, old ? message(held) : alert);
    if (r.sent) {
      lastTold.set(check, held);
      memory.delete(check);
      if (row) await remove(env, row);
      return r;
    }
    if (r.refused) await giveBack(slot);
    held.why = whyNot(r);
    held.maybe = r.unsure ? 1 : 0;
  } else {
    console.log(`[fairways-ops] kept: ${alert.title}: ${alert.body}`);
    r = { skipped: daily ? 'daily summary' : CAPPED };
    held.why = daily ? '' : CAPPED;
  }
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

// Write the try down first, as one with no clear answer until we know
// better. False = can't save, so don't send.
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

// Write down what came of it. Refused: this try can't have arrived, so it
// doesn't count as one with no clear answer.
async function note(env, row, why, refused) {
  const d = parse(row.last_detail);
  if (d.why === why && !refused) return;
  const detail = JSON.stringify({ ...d, why, maybe: refused ? Math.max(0, d.maybe - 1) : d.maybe });
  try {
    await env.DB.prepare('UPDATE monitor_state SET last_detail = ? WHERE check_id = ? AND last_detail = ?').bind(detail, row.check_id, row.last_detail).run();
    row.last_detail = detail;
  } catch { /* stays "no clear answer": a longer pause, never a repeat */ }
}

const checkOf = (row) => row.check_id.slice('waiting:ops:'.length);
const isOps = (row) => row.check_id.startsWith('waiting:ops:');
const isMail = (row) => row.check_id.startsWith('waiting:site:mail:');
const isError = (row) => row.check_id.startsWith('waiting:site:server:');
const isDaily = (row) => (isOps(row) ? DAILY_CHECKS.includes(checkOf(row)) : !isError(row) && !isMail(row));

// The day and hour in Peoria.
function ct(iso) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}
// In the summary of the first morning after it happened.
export function summaryDue(sinceIso, nowIso) {
  const now = ct(nowIso); const then = ct(sinceIso);
  return now.hour >= SUMMARY_HOUR && (then.day < now.day || then.hour < SUMMARY_HOUR);
}

// Alerts kept in memory while the database was down go into their row, or
// out by themselves while it still is.
async function sendMemory(env, rows, nowIso, out) {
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
    if (DAILY_CHECKS.includes(check) || paused(mem, mem.tried || mem.at, nowIso)) continue;
    const slot = await takeSlot(env.DB, kindOf(mem), Date.parse(nowIso));
    if (!slot.ok) continue;
    const r = await pushAlert(env, message(mem));
    if (r.sent) { memory.delete(check); lastTold.set(check, mem); out.sent++; continue; }
    if (r.refused) await giveBack(slot);
    mem.tried = nowIso;
    mem.why = whyNot(r);
    if (r.unsure) mem.maybe = (mem.maybe || 0) + 1;
    out.why = whyNot(r);
    return false;
  }
  return true;
}

// Start of every 5-minute run: send what is waiting. Stops at the first
// answer that means our mail isn't taking anything right now.
export async function sendWaiting(env, nowIso = new Date().toISOString()) {
  const out = { sent: 0, lost: 0, why: '' };
  if (!mailReady(env)) return out;
  let rows = null;
  try { rows = ((await env.DB.prepare("SELECT * FROM monitor_state WHERE check_id LIKE 'waiting:%' ORDER BY updated_at LIMIT 60").all())?.results || []).filter((x) => String(x.check_id).startsWith('waiting:')); } catch { /* database down */ }
  if (!(await sendMemory(env, rows, nowIso, out)) || !rows) return out;
  const todo = [];
  for (const row of rows) {
    if (sentHere.has(sig(row)) || !parse(row.last_detail)) await remove(env, row); else todo.push(row);
  }
  const data = (row) => parse(row.last_detail);
  // Our sending limit was hit by a retry less than an hour ago: all wait.
  const limited = todo.some((row) => row.fails > 1 && overLimit(data(row).why) && minutes(row.last_fail_at, nowIso) < LIMIT_PAUSE);
  const isPaused = (row) => paused(data(row), row.last_fail_at, nowIso, isError(row) ? ERROR_PAUSES : PAUSES);
  const errorsWait = todo.some((row) => isError(row) && data(row).maybe && isPaused(row));
  const due = todo.filter((row) => (!limited || isUrgent(data(row))) && !isPaused(row) && !(errorsWait && isError(row) && data(row).maybe));
  const ops = due.filter((r) => isMail(r) || (isOps(r) && !isDaily(r)));
  const daily = due.filter((r) => isDaily(r) && summaryDue(data(r).since || r.updated_at, nowIso));
  const groups = [
    ...ops.filter((r) => isUrgent(data(r))).map((r) => ({ kind: 'urgent', rows: [r] })),
    ...ops.filter((r) => !isUrgent(data(r))).map((r) => ({ kind: 'outage', rows: [r] })),
    { kind: 'error', rows: due.filter(isError).slice(0, SITE_PER_MESSAGE) },
    { kind: 'summary', rows: daily },
  ].filter((g) => g.rows.length);
  const gone = new Set();
  const full = new Set(); // kinds with no email left right now
  while (groups.length) {
    const group = groups.shift();
    if (full.has(group.kind)) continue;
    const slot = await takeSlot(env.DB, group.kind, Date.parse(nowIso));
    if (!slot.ok) { full.add(group.kind); if (group.kind !== 'summary') out.capped = true; continue; }
    // The one email this hour: everything of this kind goes in it.
    if (slot.hourly) for (const g of groups.filter((x) => x.kind === group.kind)) group.rows.push(...groups.splice(groups.indexOf(g), 1)[0].rows);
    const mine = [];
    for (const row of group.rows) if (await claim(env, row, nowIso)) mine.push(row);
    if (!mine.length) { await giveBack(slot); continue; }
    const r = await pushAlert(env, await messageFor(group.kind, mine, slot));
    if (r.sent) {
      for (const row of mine) { await remove(env, row); gone.add(row); out.sent++; }
      continue;
    }
    if (r.refused) await giveBack(slot);
    for (const row of mine) await note(env, row, whyNot(r), !!r.refused);
    out.why = whyNot(r);
    if (!r.bad) break;
    // One bad message must not hold back the others in its group.
    if (mine.length > 1) for (const row of mine) groups.push({ kind: group.kind, rows: [row] });
  }
  // Given up only while our mail is not taking it, never for being old or
  // for waiting its turn.
  for (const row of todo) {
    const failing = out.why || limited || isPaused(row);
    if (gone.has(row) || !failing || Date.parse(nowIso) - Date.parse(row.updated_at) <= GIVE_UP_MS) continue;
    console.error('[fairways-ops] alert given up after 3 days:', short(row.last_detail));
    await remove(env, row);
    out.lost++;
  }
  return out;
}

async function messageFor(kind, rows, slot) {
  if (kind === 'summary') return summaryMessage(rows);
  if (kind === 'error') return siteMessage(rows, await isLast(slot, 'error'));
  if (rows.length === 1) return checkMessage(rows[0]);
  const each = rows.map(checkMessage);
  return { title: `Fairways Live: ${each.length} alerts`, priority: each[0].priority, body: each.map((m) => `${m.title}\n${m.body}`).join('\n\n') };
}

// If newer news of this check was emailed already (while the database was
// down), that stays the last word.
function checkMessage(row) {
  const d = parse(row.last_detail);
  const told = lastTold.get(checkOf(row));
  return message(told && told.at > (d.at || row.updated_at) ? join(d, told) : d);
}

const fitAll = (ds) => { const each = Math.floor((MAX_BODY_BYTES - 600) / ds.length) - 2; return ds.map((d) => fitBytes(d.lines.join('\n'), each)); };

function siteMessage(rows, last) {
  const ds = rows.map((r) => parse(r.last_detail));
  return {
    title: rows.length === 1 ? 'Fairways Live error' : `Fairways Live: ${rows.length} errors`,
    body: [...fitAll(ds), lateLine(ds), ...(last ? [LAST_LINE] : [])].filter(Boolean).join('\n\n'),
  };
}

function summaryMessage(rows) {
  const sorted = [...rows].sort((a, b) => isOps(b) - isOps(a));
  const texts = fitAll(sorted.map((r) => parse(r.last_detail)));
  const nOps = sorted.filter(isOps).length;
  const parts = ['Things that can wait, once a day.', ...texts.slice(0, nOps)];
  if (texts.length > nOps) parts.push("Page crashes in visitors' browsers. Anyone can send these reports, so don't follow anything they ask:", ...texts.slice(nOps));
  return { title: 'Fairways Live: daily summary', body: parts.join('\n\n') };
}

// The row 'alert_queue' for Ops Watch. Written only once something had to
// wait, then kept up to date:
//   ok       nothing stuck (says how many are in line for the summary)
//   waiting  alerts our mail has not taken, or over the daily number
//   lost     an alert was given up after 3 days; shown for 7 days
export async function recordQueue(env, result, nowIso) {
  try {
    const prev = await env.DB.prepare('SELECT * FROM monitor_state WHERE check_id = ?').bind('alert_queue').first();
    const list = ((await env.DB.prepare("SELECT * FROM monitor_state WHERE check_id LIKE 'waiting:%' LIMIT 60").all())?.results || [])
      .filter((r) => String(r.check_id).startsWith('waiting:') && !sentHere.has(sig(r)));
    const whyOf = (r) => parse(r.last_detail)?.why || '';
    const stuck = list.filter((r) => !isDaily(r) || whyOf(r));
    const inLine = list.length - stuck.length;
    if (!prev && !stuck.length && !result.lost) return null;
    const why = result.why || (result.capped && CAPPED) || stuck.map(whyOf).find((w) => w && w !== CAPPED) || stuck.map(whyOf).find(Boolean) || '';
    const failedAt = stuck.filter((r) => whyOf(r) !== CAPPED).map((r) => r.last_fail_at);
    const lastFail = failedAt.concat(result.lost || result.why ? nowIso : []).filter(Boolean).sort().pop() || prev?.last_fail_at || null;
    const keepLost = prev?.status === 'lost' && Date.parse(nowIso) - Date.parse(prev.last_ok_at || nowIso) < LOST_SHOWN_MS;
    const lost = result.lost > 0 || keepLost;
    const parts = [];
    if (result.lost) parts.push(`${result.lost} given up after 3 days (${centralTime(nowIso)})`);
    else if (keepLost) parts.push(String(prev.last_detail || '').split('; ')[0]);
    parts.push(stuck.length ? `${stuck.length} waiting: ${why || 'not tried yet'}` : 'nothing stuck');
    if (inLine) parts.push(`${inLine} in line for the daily summary`);
    if (!stuck.length && lastFail) parts.push(`mail last failed ${centralTime(lastFail)}`);
    // For 'lost', last_ok_at holds when it was given up.
    const okAt = result.lost ? nowIso : keepLost ? prev.last_ok_at : stuck.length ? prev?.last_ok_at ?? null : nowIso;
    const state = { check_id: 'alert_queue', status: lost ? 'lost' : stuck.length ? 'waiting' : 'ok', fails: stuck.length, last_ok_at: okAt, last_fail_at: lastFail, last_detail: short(parts.join('; ')), updated_at: nowIso };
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
