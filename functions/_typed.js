// FL-84: the score typed last wins, whatever order the saves arrive in.
//
// A phone with no signal can send a score long after it was typed, and a
// slow send can land after a newer one. So a save says when each box was
// typed ("typed_at", in the server's time; the phone works out how far off
// its own clock is, see src/offline/clock.js), and the server only takes it
// if nothing typed later is already there.
//
// The phone gives a change to a score it has on screen a later time than that
// score has (src/offline/outbox.js), so correcting what you see works even
// on a phone with a wrong clock. The time is all the server goes by.
//
// The check and the write are one database batch: each save first claims
// the box in score_stamps, and its write only runs if that claim stuck.
//
// A save with no typed_at (a page loaded before this went live, or a
// script) counts as typed when it arrives, which is how it always worked.
//
// A score saved before this went live has no time in score_stamps. It counts
// as typed when it was saved ("since"), so an older score still waiting on a
// phone from then can't undo it.
import { newId } from './_shared.js';
import { holeCell, playerCell } from './_cells.js';
import { parseStrokes } from './_score_validate.js';

export function typedTime(v, nowMs = Date.now()) {
  const n = Number(v);
  if (v == null || v === '' || !Number.isFinite(n) || n <= 0) return nowMs;
  return Math.min(Math.floor(n), nowMs); // never later than now
}

export function isMissingTable(e) {
  return /no such table: ?(main\.)?score_stamps/i.test(String(e?.message || e));
}

// True once migration 0039 has run.
export async function stampsReady(db) {
  try {
    await db.prepare('SELECT cell FROM score_stamps LIMIT 1').all();
    return true;
  } catch (e) {
    if (isMissingTable(e)) return false;
    throw e;
  }
}

// For a write with nothing to compare against.
export const OPEN = { sql: '1 = 1', binds: [] };

// Give a box that has no time yet the time its score was saved. from: the
// rest of a SELECT that finds that score's row, with its binds.
function sinceSaved(db, eventId, cell, { from, binds }) {
  return db.prepare(
    `INSERT INTO score_stamps (event_id, cell, typed_at, claim)
     SELECT ?, ?, CAST(ROUND((julianday(updated_at) - 2440587.5) * 86400000) AS INTEGER), 'before' FROM ${from} AND julianday(updated_at) IS NOT NULL
     ON CONFLICT(event_id, cell) DO NOTHING`,
  ).bind(eventId, cell, ...binds);
}


// items: [{ cell, typed_at, since, write(guard) -> statements }]. Each write
// must carry guard.sql in its WHERE and guard.binds in the same place.
// since: where the box's score was saved, for one from before FL-84. An item
// with no write only gets that time.
// after(): statements to run in the same batch once every box is decided.
// Returns { won: Set of cells that took this save, stamps: { cell: typed_at } }.
export async function writeTyped(db, eventId, all, after = () => []) {
  const items = all.filter((it) => it.write);
  const claim = newId('c_');
  const nowMs = Date.now();
  const stmts = all.filter((it) => it.since).map((it) => sinceSaved(db, eventId, it.cell, it.since));
  for (const it of items) {
    stmts.push(db.prepare(
      `INSERT INTO score_stamps (event_id, cell, typed_at, claim) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(event_id, cell) DO UPDATE SET
         typed_at = excluded.typed_at, claim = excluded.claim
       WHERE excluded.typed_at >= score_stamps.typed_at`,
    ).bind(eventId, it.cell, typedTime(it.typed_at, nowMs), claim));
    stmts.push(...it.write({
      sql: 'EXISTS (SELECT 1 FROM score_stamps WHERE event_id = ? AND cell = ? AND claim = ?)',
      binds: [eventId, it.cell, claim],
    }));
  }
  stmts.push(...after({ stamps: true }));
  for (const it of items) {
    stmts.push(db.prepare('SELECT cell, typed_at, claim FROM score_stamps WHERE event_id = ? AND cell = ?').bind(eventId, it.cell));
  }
  let out;
  try {
    out = await db.batch(stmts);
  } catch (e) {
    if (!isMissingTable(e)) throw e;
    // Before migration 0039: last to arrive wins, as it was.
    await db.batch([...items.flatMap((it) => it.write(OPEN)), ...after({ stamps: false })]);
    return { won: new Set(items.map((it) => it.cell)), stamps: {} };
  }
  const won = new Set();
  const stamps = {};
  for (const r of out.slice(-items.length)) {
    const row = r?.results?.[0];
    if (!row) continue;
    stamps[row.cell] = Number(row.typed_at);
    if (row.claim === claim) won.add(row.cell);
  }
  return { won, stamps };
}

// ── Scores (FL-93): every tap is remembered, so Undo takes back that tap only ──
//
// A box's score is the newest tap nobody took back. To know that in any
// order of arrival, each score is also kept as a row of its own:
//   cell      op:b:<box>#<tap id>
//   typed_at  when it was typed
//   claim     the strokes, "-" for cleared, "x" once taken back
// (op: rows are stepped over by everything that reads boxes.) A save adds its
// row, an Undo marks one "x", and then the box is set to what those rows say.
// So an Undo that comes before its tap, a tap that arrives late or twice, and
// another phone's older score that was still on its way all end the same.
//
// A score that was here before, or that the organizer typed, gets its row
// from the box itself just before something else is put over it.
const TAP_ID = /^[A-Za-z0-9_-]{8,40}$/;
export const cleanTap = (v) => (typeof v === 'string' && TAP_ID.test(v) ? `p_${v}` : null);
// The taps an Undo takes back. null: this save takes nothing back.
export function cleanUndo(v) {
  if (!Array.isArray(v)) return null;
  const ids = v.slice(-20).map(cleanTap).filter(Boolean);
  return ids.length ? ids : null;
}
// A tap that was still waiting on the phone when the next one was typed over
// it. It comes along, so an Undo of the later one can give it back.
export function cleanBefore(v) {
  const tap = cleanTap(v?.tap);
  const strokes = v?.strokes == null ? null : parseStrokes(v.strokes);
  return tap && Number(v.typed_at) > 0 && (strokes || v.strokes == null) ? { tap, strokes, typed_at: v.typed_at } : null;
}
// A box that only takes something back carries the undone tap's time with a
// minus. The page from before FL-93 (a phone can go back to it, see
// docs/operations.md) sends that box as if it was a score, with no ids: then
// the time says which tap to take back, and nobody else's score is touched.
const minus = (v) => (Number(v) < 0 ? -Math.floor(Number(v)) : 0);

// Does this save hold a score, or does it only take one back?
export const isScore = ({ tap, undo, typed_at }) => !!cleanTap(tap) || (!cleanUndo(undo) && !minus(typed_at));

const logKey = (cell, id = '') => `op:b:${cell}#${id}`;
// The newest score for a box that nobody took back: { id, v ('-': cleared), typed_at }.
const newest = (cell) => {
  const from = logKey(cell);
  return {
    sql: `SELECT substr(cell, ${from.length + 1}) AS id, claim AS v, typed_at FROM score_stamps
           WHERE event_id = ? AND cell >= ? AND cell < ? AND claim != 'x' ORDER BY typed_at DESC, rowid DESC LIMIT 1`,
    binds: (eventId) => [eventId, from, `op:b:${cell}$`],
  };
};

// Where a box's strokes are kept.
export const holeBox = (teamId, hole, by, more = '') => ({
  cell: holeCell(teamId, hole), by, table: 'hole_scores', keys: { team_id: teamId, hole_number: hole }, more, prefix: 'hs_',
});
export const playerBox = (teamId, hole, i) => ({
  cell: playerCell(teamId, hole, i), table: 'player_hole_scores', keys: { team_id: teamId, hole_number: hole, player_index: i }, more: '', prefix: 'ps_',
});
const at = (b) => ({ sql: `${Object.keys(b.keys).map((k) => `${k} = ?`).join(' AND ')}${b.more}`, binds: Object.values(b.keys) });

// One box of a save, from what the phone sent for it.
export const boxSave = (box, strokes, sent) => ({
  box, strokes, typed_at: sent.typed_at, score: isScore(sent), tap: cleanTap(sent.tap), undo: cleanUndo(sent.undo), before: cleanBefore(sent.before),
});

// The first thing in a batch that saves scores: nothing in it is written when
// the round was finished or taken off since the save read it as live. The
// whole batch fails then (the text isn't JSON), and the phone keeps the score.
const stillOn = (db, eventId) => db.prepare("SELECT json(CASE WHEN status = 'live' AND locked_at IS NULL THEN '1' ELSE 'closed' END) AS open FROM events WHERE id = ?").bind(eventId);
const wasClosed = (e) => /malformed JSON/i.test(String(e?.message || e));
export const LOCKED = 'Event is locked \u2014 scores cannot be changed';

// items: [boxSave(...), or { box } alone]. An item with only a
// box gets its row if it has none (best ball: the organizer's team score).
// after(): statements to run in the same batch once every box is right, and
// before the boxes' own times are moved: until then changed(cell) is true for
// a box that is about to hold another tap.
// Returns { cells: what to answer for each box, changes: [{ cell, before, after }] },
// or { closed: true } when the round closed in the meantime: nothing is saved.
export async function writeScores(db, eventId, all, after = () => []) {
  const nowMs = Date.now();
  const ts = new Date(nowMs).toISOString();
  const items = all.filter((it) => 'strokes' in it);
  const read = (b) => { const w = at({ ...b, more: '' }); return db.prepare(`SELECT strokes AS v FROM ${b.table} WHERE ${w.sql}`).bind(...w.binds); };
  const stmts = items.map((it) => read(it.box));
  const mine = new Map();

  for (const { box } of all) {
    const w = at(box);
    stmts.push(sinceSaved(db, eventId, box.cell, { from: `${box.table} WHERE ${w.sql}`, binds: w.binds }));
    stmts.push(db.prepare(
      `INSERT INTO score_stamps (event_id, cell, typed_at, claim)
       SELECT s.event_id, ? || s.claim, s.typed_at, COALESCE((SELECT CAST(strokes AS TEXT) FROM ${box.table} WHERE ${w.sql}), '-')
         FROM score_stamps s
        WHERE s.event_id = ? AND s.cell = ? AND s.claim != 'none'${box.more ? ` AND EXISTS (SELECT 1 FROM ${box.table} WHERE ${w.sql})` : ''}
       ON CONFLICT(event_id, cell) DO UPDATE SET typed_at = excluded.typed_at, claim = excluded.claim
        WHERE excluded.typed_at > score_stamps.typed_at AND score_stamps.claim != 'x'`,
    ).bind(logKey(box.cell), ...w.binds, eventId, box.cell, ...(box.more ? w.binds : [])));
  }

  for (const it of items) {
    const { cell } = it.box;
    const add = (id, typedAt, v) => stmts.push(db.prepare(
      'INSERT INTO score_stamps (event_id, cell, typed_at, claim) VALUES (?, ?, ?, ?) ON CONFLICT(event_id, cell) DO NOTHING',
    ).bind(eventId, logKey(cell, id), typedTime(typedAt, nowMs), v == null ? '-' : String(v)));
    if (it.before) add(it.before.tap, it.before.typed_at, it.before.strokes);
    const id = it.tap || newId('c_');
    if (it.score) { mine.set(cell, id); add(id, it.typed_at, it.strokes); }
    if (!it.score && !it.undo) {
      const from = logKey(cell);
      stmts.push(db.prepare("UPDATE score_stamps SET claim = 'x' WHERE event_id = ? AND cell >= ? AND cell < ? AND typed_at = ?").bind(eventId, from, `op:b:${cell}$`, minus(it.typed_at)));
    }
    for (const gone of it.undo || []) {
      stmts.push(db.prepare(
        `INSERT INTO score_stamps (event_id, cell, typed_at, claim) VALUES (?, ?, 0, 'x')
         ON CONFLICT(event_id, cell) DO UPDATE SET claim = 'x'`,
      ).bind(eventId, logKey(cell, gone)));
    }
  }

  for (const { box } of items) {
    const w = at(box); const n = newest(box.cell); const b = n.binds(eventId); const keys = Object.keys(box.keys);
    const by = box.by ? { col: ', updated_by', val: `, CASE WHEN n.id = 'admin' THEN 'admin' ELSE ? END`, set: ', updated_by = excluded.updated_by', binds: [box.by] } : { col: '', val: '', set: '', binds: [] };
    stmts.push(db.prepare(
      `INSERT INTO ${box.table} (id, ${keys.join(', ')}, strokes, updated_at${by.col})
       SELECT ?, ${keys.map(() => '?').join(', ')}, CAST(n.v AS INTEGER), ?${by.val} FROM (${n.sql}) n WHERE n.v != '-'
       ON CONFLICT(${keys.join(', ')}) DO UPDATE SET strokes = excluded.strokes, updated_at = excluded.updated_at${by.set}
        WHERE ${box.table}.strokes != excluded.strokes`,
    ).bind(newId(box.prefix), ...w.binds, ts, ...by.binds, ...b));
    stmts.push(db.prepare(
      `DELETE FROM ${box.table} WHERE ${w.sql} AND COALESCE((SELECT v FROM (${n.sql})), '-') = '-'`,
    ).bind(...w.binds, ...b));
  }

  const changed = (cell) => {
    const n = newest(cell);
    return { sql: `COALESCE((SELECT claim FROM score_stamps WHERE event_id = ? AND cell = ?), 'none') != COALESCE((SELECT id FROM (${n.sql})), 'none')`, binds: [eventId, cell, ...n.binds(eventId)] };
  };
  stmts.push(...after({ stamps: true, ts, changed }));

  for (const { box } of items) {
    const n = newest(box.cell); const b = n.binds(eventId);
    stmts.push(db.prepare(
      `INSERT INTO score_stamps (event_id, cell, typed_at, claim)
       SELECT ?, ?, COALESCE(MAX(n.typed_at), 0), COALESCE(MAX(n.id), 'none') FROM (${n.sql}) n WHERE 1 = 1
       ON CONFLICT(event_id, cell) DO UPDATE SET typed_at = excluded.typed_at, claim = excluded.claim`,
    ).bind(eventId, box.cell, ...b));
  }
  const end = stmts.length;
  for (const { box } of items) {
    // The two newest: what stands, and what an Undo of it would give back.
    const n = newest(box.cell);
    stmts.push(read(box), db.prepare(n.sql.replace('LIMIT 1', 'LIMIT 2')).bind(...n.binds(eventId)));
  }

  let out;
  try {
    out = (await db.batch([stillOn(db, eventId), ...stmts])).slice(1);
  } catch (e) {
    if (wasClosed(e)) return { closed: true };
    if (!isMissingTable(e)) throw e;
    // Before migration 0039: last to arrive wins, as it was.
    const olds = await Promise.all(items.map((it) => read(it.box).first()));
    const old = [...items.map(({ box, strokes }) => {
      const w = at(box); const keys = Object.keys(box.keys);
      if (strokes == null) return db.prepare(`DELETE FROM ${box.table} WHERE ${w.sql}`).bind(...w.binds);
      return db.prepare(
        `INSERT INTO ${box.table} (id, ${keys.join(', ')}, strokes, updated_at${box.by ? ', updated_by' : ''}) VALUES (?, ${keys.map(() => '?').join(', ')}, ?, ?${box.by ? ', ?' : ''})
         ON CONFLICT(${keys.join(', ')}) DO UPDATE SET strokes = excluded.strokes, updated_at = excluded.updated_at${box.by ? ', updated_by = excluded.updated_by' : ''}`,
      ).bind(newId(box.prefix), ...w.binds, strokes, ts, ...(box.by ? [box.by] : []));
    }), ...after({ stamps: false, ts, changed: () => OPEN })];
    try { await db.batch([stillOn(db, eventId), ...old]); } catch (x) { if (wasClosed(x)) return { closed: true }; throw x; }
    return {
      cells: Object.fromEntries(items.map((it) => [it.box.cell, { v: it.strokes, t: null }])),
      changes: items.map((it, i) => ({ cell: it.box.cell, before: olds[i]?.v ?? null, after: it.strokes })).filter((c) => c.before !== c.after),
    };
  }
  const cells = {}; const changes = [];
  const num = (r) => (!r || r.v === '-' ? null : Number(r.v));
  items.forEach(({ box: { cell } }, i) => {
    const before = out[i].results[0]?.v ?? null;
    const v = out[end + 2 * i].results[0]?.v ?? null;
    const [top, under] = out[end + 2 * i + 1].results;
    // was: what this tap was put over, for the phone to show on an Undo.
    cells[cell] = { v, t: top ? Number(top.typed_at) : null, ...(top && top.id === mine.get(cell) ? { was: num(under) } : {}) };
    if (before !== v) changes.push({ cell, before, after: v });
  });
  return { cells, changes };
}

// Best ball: the team score, from the players' scores as saved now, so two
// phones that each enter a player add up right. For after() above.
//   A team score someone typed (the organizer) after the newest player score
//   stands. Otherwise it's the sum of the lowest `count`. With too few player
//   scores a typed one stands or comes back, and one that only the players
//   made goes when an Undo leaves too few of them.
export function bestBallTeam(db, eventId, teamId, hole, count, cells, { stamps, ts, changed }) {
  const cell = holeCell(teamId, hole);
  const sum = 'SELECT SUM(s) AS t, COUNT(*) AS n FROM (SELECT strokes AS s FROM player_hole_scores WHERE team_id = ? AND hole_number = ? ORDER BY strokes LIMIT ?)';
  const sumBinds = [teamId, hole, count];
  const put = (sql, binds, by) => db.prepare(
    `INSERT INTO hole_scores (id, team_id, hole_number, strokes, updated_at, updated_by)
     SELECT ?, ?, ?, ${sql}
     ON CONFLICT(team_id, hole_number) DO UPDATE SET strokes = excluded.strokes, updated_at = excluded.updated_at, updated_by = excluded.updated_by
      WHERE hole_scores.strokes != excluded.strokes${by}`,
  ).bind(newId('hs_'), teamId, hole, ...binds);
  if (!stamps) return [put("t, ?, 'team' FROM (" + sum + ') WHERE n = ? AND t <= 20', [ts, ...sumBinds, count], '')];
  const typed = newest(cell);
  const players = logKey(playerCell(teamId, hole, ''));
  const last = "COALESCE((SELECT MAX(typed_at) FROM score_stamps WHERE event_id = ? AND cell >= ? AND cell < ? AND claim != 'x'), 0)";
  const lastBinds = [eventId, players.slice(0, -1), `${players.slice(0, -2)};`];
  const some = cells.map(changed);
  return [
    put(`CAST(n.v AS INTEGER), ?, CASE WHEN n.id IN ('admin', 'before') THEN 'admin' ELSE 'team' END FROM (${typed.sql}) n
          WHERE n.v != '-' AND (n.typed_at > ${last} OR (SELECT n FROM (${sum})) < ?)`,
    [ts, ...typed.binds(eventId), ...lastBinds, ...sumBinds, count], " OR hole_scores.updated_by IS NOT excluded.updated_by"),
    put(`t, ?, 'team' FROM (${sum}) WHERE n = ? AND t <= 20
          AND NOT EXISTS (SELECT 1 FROM score_stamps WHERE event_id = ? AND cell = ? AND typed_at > ${last})`,
    [ts, ...sumBinds, count, eventId, cell, ...lastBinds], ''),
    db.prepare(
      `DELETE FROM hole_scores WHERE team_id = ? AND hole_number = ? AND updated_by = 'team'
         AND (SELECT n FROM (${sum})) < ? AND NOT EXISTS (${typed.sql}) AND (${some.map((c) => c.sql).join(' OR ')})`,
    ).bind(teamId, hole, ...sumBinds, count, ...typed.binds(eventId), ...some.flatMap((c) => c.binds)),
  ];
}

// Something added once (a press, a mulligan), not a value that replaces
// another. The phone gives it an id, so a resend after a lost answer is
// recognized and not added twice. Returns false when it was already in.
export function cleanOpId(v) {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{8,40}$/.test(v) ? v : null;
}

export async function addOnce(db, eventId, opId, stmts) {
  if (!opId) { await db.batch(stmts); return true; }
  try {
    await db.batch([
      db.prepare('INSERT INTO score_stamps (event_id, cell, typed_at, claim) VALUES (?, ?, ?, ?)')
        .bind(eventId, `op:${opId}`, Date.now(), opId),
      ...stmts,
    ]);
    return true;
  } catch (e) {
    if (isMissingTable(e)) { await db.batch(stmts); return true; }
    if (/UNIQUE constraint failed: score_stamps/i.test(String(e?.message || e))) return false;
    throw e;
  }
}

export async function opDone(db, eventId, opId) {
  if (!opId) return false;
  try {
    return !!(await db.prepare('SELECT 1 AS x FROM score_stamps WHERE event_id = ? AND cell = ?').bind(eventId, `op:${opId}`).first());
  } catch (e) {
    if (isMissingTable(e)) return false;
    throw e;
  }
}

// Typed times for a card, so a phone can say what it was showing.
// teamIds null: every team in the event.
export async function typedMap(db, eventId, teamIds = null) {
  const out = {};
  try {
    const { results } = teamIds && teamIds.length === 1
      ? await db.prepare('SELECT cell, typed_at FROM score_stamps WHERE event_id = ? AND cell >= ? AND cell < ?')
        .bind(eventId, `t:${teamIds[0]}:`, `t:${teamIds[0]};`).all()
      // Every box, stepping over the "op:" rows of presses and mulligans.
      : await db.prepare(
        `SELECT cell, typed_at FROM score_stamps WHERE event_id = ?1 AND cell < 'op:'
         UNION ALL SELECT cell, typed_at FROM score_stamps WHERE event_id = ?1 AND cell >= 'op;'`,
      ).bind(eventId).all();
    const mine = teamIds ? new Set(teamIds) : null;
    for (const r of results || []) {
      if (mine && r.cell.startsWith('t:') && !mine.has(r.cell.split(':')[1])) continue;
      out[r.cell] = Number(r.typed_at);
    }
  } catch (e) {
    if (!isMissingTable(e)) throw e;
  }
  return out;
}

// An organizer's own change counts as typed now, so a phone that has been
// out of signal can't undo it with something older. stmts (the change, may
// be empty) and its time go in together or not at all.
export async function writeAsNow(db, eventId, cell, stmts) {
  const stamp = db.prepare(
    `INSERT INTO score_stamps (event_id, cell, typed_at, claim) VALUES (?1, ?2, ?3, 'admin')
     ON CONFLICT(event_id, cell) DO UPDATE SET typed_at = MAX(excluded.typed_at, score_stamps.typed_at + 1), claim = excluded.claim`,
  ).bind(eventId, cell, Date.now());
  try {
    await db.batch([...stmts, stamp]);
  } catch (e) {
    if (!isMissingTable(e)) throw e;
    if (stmts.length) await db.batch(stmts);
  }
}

// Set or clear "your hole" (player null clears it).
export function setYourHole(db, guard, teamId, hole, player, timestamp) {
  if (player === null) {
    return db.prepare(`DELETE FROM hole_your_holes WHERE team_id = ? AND hole_number = ? AND ${guard.sql}`).bind(teamId, hole, ...guard.binds);
  }
  return db.prepare(
    `INSERT INTO hole_your_holes (id, team_id, hole_number, player_index, created_at, updated_at)
     SELECT ?, ?, ?, ?, ?, ? WHERE ${guard.sql}
     ON CONFLICT(team_id, hole_number) DO UPDATE SET player_index = excluded.player_index, updated_at = excluded.updated_at`,
  ).bind(newId('yh_'), teamId, hole, player, timestamp, timestamp, ...guard.binds);
}
