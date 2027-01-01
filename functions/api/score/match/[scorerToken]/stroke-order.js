// FL-107: the group puts the strokes on the holes its club's card says. Every
// card has an order from the start (functions/_strokes.js), so this is only
// for a round whose course has no hole handicaps saved, or wrong ones.
//
//   PUT { order: [{ hole_number, hcp_index }] } -> { ok, holes }
//
// Main link only, while the round is open. Nothing but this round changes:
// the course's own card stays the organizer's.
import { json, err } from '../../../../_shared.js';
import { hit, sameOrigin, readJson } from '../../../../_rate_limit.js';
import { isEventTokenExpired } from '../../../../_tokens.js';
import { logAudit } from '../../../../_audit.js';
import { freeExpiredReply, goneOrNotFound } from '../../../../_free_retention.js';
import { lockedWriteReply } from '../../../../_plan_hold.js';
import { loadScorer, mainLinkOnly } from '../../../../_scorer.js';

// One whole number from 1 to 18 for each hole, all different. Returns
// { ok, order: { hole: n } } or { ok: false, error }.
export function cleanOrder(input, holes) {
  const order = {};
  for (const r of Array.isArray(input) ? input : []) {
    const h = Number(r?.hole_number), n = Number(r?.hcp_index);
    if (!Number.isInteger(h) || h < 1 || h > holes) return { ok: false, error: `Pick holes from 1 to ${holes}.` };
    if (!Number.isInteger(n) || n < 1 || n > 18) return { ok: false, error: `Hole ${h} needs a number from 1 to 18.` };
    order[h] = n;
  }
  if (Object.keys(order).length !== holes) return { ok: false, error: 'Every hole needs its number.' };
  if (new Set(Object.values(order)).size !== holes) return { ok: false, error: 'Two holes have the same number. Each number is used once.' };
  return { ok: true, order };
}

export async function onRequestPut(context) {
  const { request, env } = context;
  const db = env.DB;
  const token = context.params.scorerToken;
  if (!sameOrigin(request)) return err('Forbidden', 403);
  const limit = await hit(db, `stroke-order:${token}`, 60, 3600);
  if (!limit.allowed) return err('Too many changes at once. Please wait a minute and try again.', 429);

  const scorer = await loadScorer(db, token, (col) => `SELECT * FROM events WHERE ${col} = ?`);
  if (scorer?.group) return mainLinkOnly();
  const event = scorer?.event || null;
  if (!event) return goneOrNotFound(db, { scorerToken: token }, 'Invalid scorer token');
  const freeGone = await freeExpiredReply(db, event);
  if (freeGone) return freeGone;
  const lockedGone = await lockedWriteReply(db, event);
  if (lockedGone) return lockedGone;
  if (isEventTokenExpired(event)) return err('This scorer link has expired.', 410);
  if (event.locked_at || event.status === 'completed') return err('The round is finished, so its strokes stay where they are.', 403);

  const body = await readJson(request, 4000);
  const v = cleanOrder(body?.order, Number(event.holes) || 18);
  if (!v.ok) return err(v.error);

  const sql = 'SELECT hole_number, par, hcp_index FROM event_holes WHERE event_id = ? ORDER BY hole_number';
  const before = (await db.prepare(sql).bind(event.id).all()).results || [];
  await db.batch(before.map((h) => db.prepare('UPDATE event_holes SET hcp_index = ? WHERE event_id = ? AND hole_number = ?')
    .bind(v.order[h.hole_number] ?? null, event.id, h.hole_number)));
  await logAudit(db, {
    event_id: event.id, entity_type: 'event', entity_id: event.id, action: 'stroke_order', actor: 'match_scorer',
    before: Object.fromEntries(before.map((h) => [h.hole_number, h.hcp_index])), after: v.order,
  });
  return json({ ok: true, holes: before.map((h) => ({ ...h, hcp_index: v.order[h.hole_number] ?? null })) }, 200, { 'Cache-Control': 'no-store' });
}
