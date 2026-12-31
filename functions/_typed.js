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

export const savedHole = (teamId, hole, more = '') => ({ from: `hole_scores WHERE team_id = ? AND hole_number = ?${more}`, binds: [teamId, hole] });
export const savedPlayer = (teamId, hole, i) => ({ from: 'player_hole_scores WHERE team_id = ? AND hole_number = ? AND player_index = ?', binds: [teamId, hole, i] });

// FL-93: a tap has an id, so Undo can say which tap it takes back. The id is
// kept as the box's claim, which is how the server knows whose value stands.
const TAP_ID = /^[A-Za-z0-9_-]{8,40}$/;
export const cleanTap = (v) => (typeof v === 'string' && TAP_ID.test(v) ? `p_${v}` : null);
// The taps an Undo takes back (more than one when it takes back a change to a
// change that had not been sent). null: this save is not an Undo.
export function cleanUndo(v) {
  if (!Array.isArray(v)) return null;
  const ids = v.slice(0, 40).map(cleanTap).filter(Boolean);
  return ids.length ? ids : null;
}

// items: [{ cell, typed_at, since, tap, undo, was, write(guard) -> statements }].
// Each write must carry guard.sql in its WHERE and guard.binds in the same
// place.
// since: where the box's score was saved, for one from before FL-84. An item
// with no write only gets that time.
// tap: cleanTap(id). undo: cleanUndo(ids). was: a SELECT that answers the
// box's strokes as v; its value from before this save is given back.
//
// An Undo writes only while the tap it takes back is what stands in the box.
// If the tap never got here, or someone typed after it, the box is right as
// it is. Either way a late copy of that tap can't come back: the box's time
// is moved just past it.
//
// after(): statements to run in the same batch once every box is decided.
// Returns { won: Set of cells that took this save, stamps: { cell: typed_at },
// was: { cell: value before }, for the boxes this save changed first time }.
export async function writeTyped(db, eventId, all, after = () => []) {
  const items = all.filter((it) => it.write);
  const claim = newId('c_');
  const claimOf = (it) => it.tap || claim;
  const nowMs = Date.now();
  const stmts = all.filter((it) => it.since).map((it) => sinceSaved(db, eventId, it.cell, it.since));
  const asked = items.filter((it) => it.was);
  const askedAt = stmts.length;
  for (const it of asked) {
    stmts.push(db.prepare('SELECT claim FROM score_stamps WHERE event_id = ? AND cell = ?').bind(eventId, it.cell), it.was);
  }
  for (const it of items) {
    const at = typedTime(it.typed_at, nowMs);
    if (it.undo) {
      stmts.push(db.prepare(
        `UPDATE score_stamps SET typed_at = MAX(typed_at + 1, ?1), claim = ?2
          WHERE event_id = ?3 AND cell = ?4 AND claim IN (${it.undo.map((_, i) => `?${i + 5}`).join(',')})`,
      ).bind(at, claimOf(it), eventId, it.cell, ...it.undo));
    } else {
      stmts.push(db.prepare(
        `INSERT INTO score_stamps (event_id, cell, typed_at, claim) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(event_id, cell) DO UPDATE SET
           typed_at = excluded.typed_at, claim = excluded.claim
         WHERE excluded.typed_at >= score_stamps.typed_at`,
      ).bind(eventId, it.cell, at, claimOf(it)));
    }
    stmts.push(...it.write({
      sql: 'EXISTS (SELECT 1 FROM score_stamps WHERE event_id = ? AND cell = ? AND claim = ?)',
      binds: [eventId, it.cell, claimOf(it)],
    }));
    if (it.undo) {
      stmts.push(db.prepare(
        `INSERT INTO score_stamps (event_id, cell, typed_at, claim) VALUES (?1, ?2, ?3, 'undone')
         ON CONFLICT(event_id, cell) DO UPDATE SET typed_at = excluded.typed_at, claim = excluded.claim
         WHERE score_stamps.typed_at < excluded.typed_at AND score_stamps.claim != ?4`,
      ).bind(eventId, it.cell, at, claimOf(it)));
    }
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
    return { won: new Set(items.map((it) => it.cell)), stamps: {}, was: {} };
  }
  const won = new Set();
  const stamps = {};
  const claims = new Map(items.map((it) => [it.cell, claimOf(it)]));
  for (const r of out.slice(-items.length)) {
    const row = r?.results?.[0];
    if (!row) continue;
    stamps[row.cell] = Number(row.typed_at);
    if (row.claim === claims.get(row.cell)) won.add(row.cell);
  }
  // A resend finds its own value in the box: that is not what it replaced.
  const was = {};
  asked.forEach((it, i) => {
    const before = out[askedAt + 2 * i]?.results?.[0]?.claim;
    if (won.has(it.cell) && before !== claimOf(it)) was[it.cell] = out[askedAt + 2 * i + 1]?.results?.[0]?.v ?? null;
  });
  return { won, stamps, was };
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

// Set a team's strokes on a hole, if the guard from writeTyped allows it.
export function upsertHoleScore(db, guard, teamId, hole, strokes, timestamp, by) {
  return db.prepare(
    `INSERT INTO hole_scores (id, team_id, hole_number, strokes, updated_at, updated_by)
     SELECT ?, ?, ?, ?, ?, ? WHERE ${guard.sql}
     ON CONFLICT(team_id, hole_number) DO UPDATE SET
       strokes = excluded.strokes, updated_at = excluded.updated_at, updated_by = excluded.updated_by
     WHERE hole_scores.strokes != excluded.strokes`,
  ).bind(newId('hs_'), teamId, hole, strokes, timestamp, by, ...guard.binds);
}

// Take a team's strokes on a hole away (Undo back to blank, FL-93).
export function clearHoleScore(db, guard, teamId, hole) {
  return db.prepare(`DELETE FROM hole_scores WHERE team_id = ? AND hole_number = ? AND ${guard.sql}`).bind(teamId, hole, ...guard.binds);
}

// What a save answers for one box: its value and time now, and what this save
// replaced, so Undo on the phone can give that back.
export const boxAnswer = (cell, v, { stamps, was }) => ({ v: v ?? null, t: stamps[cell] ?? null, ...(cell in was ? { was: was[cell] } : {}) });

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
