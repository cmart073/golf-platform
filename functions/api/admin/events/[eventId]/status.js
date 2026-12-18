import { logAudit } from '../../../../_audit.js';
import { json, err, now } from '../../../../_shared.js';
import { checkEventLimit } from '../../../../_plan_limits.js';

export async function onRequestPost(context) {
  const db = context.env.DB;
  const eventId = context.params.eventId;
  const body = await context.request.json();
  const { status, reason } = body;

  const valid = ['draft', 'live', 'completed'];
  if (!valid.includes(status)) return err(`status must be one of: ${valid.join(', ')}`);

  const event = await db.prepare('SELECT id, org_id, parent_event_id, status, locked_at, token_policy FROM events WHERE id = ?').bind(eventId).first();
  if (!event) return err('Event not found', 404);

  // FL-56: going live counts against an Outing's one event (a multi-day
  // round counts as its round 1) and stops once a Course Season has ended.
  if (status === 'live' && event.status !== 'live') {
    const limited = await checkEventLimit(context, event.org_id, 'live', event.parent_event_id || event.id);
    if (limited) return limited;
  }

  const locked_at = status === 'completed' ? now() : null;

  await db.prepare(
    'UPDATE events SET status = ?, locked_at = ? WHERE id = ?'
  ).bind(status, locked_at, eventId).run();

  // When an event completes and the policy is on_complete, stamp
  // token_expires_at = now so all team/scorer tokens stop working.
  // Only attempt the column if it exists (graceful degrade for pre-0009).
  let tokenExpiresAt = null;
  if (status === 'completed' && event.token_policy === 'on_complete') {
    tokenExpiresAt = now();
    try {
      await db.prepare('UPDATE events SET token_expires_at = ? WHERE id = ?')
        .bind(tokenExpiresAt, eventId).run();
    } catch (e) {
      const msg = String(e?.message || e);
      if (!/no such column.*token_expires_at/i.test(msg)) throw e;
      tokenExpiresAt = null;
    }
  }

  if (event.status !== status) {
    await logAudit(db, {
      event_id: eventId,
      entity_type: 'event',
      entity_id: eventId,
      action: 'set_status',
      actor: 'admin',
      before: { status: event.status, locked_at: event.locked_at },
      after: { status, locked_at, token_expires_at: tokenExpiresAt },
      reason: reason || null,
    });
  }

  return json({ success: true, status, locked_at, token_expires_at: tokenExpiresAt });
}
