// POST /api/admin/orgs/:orgId/group-code { action: 'clear' } — FL-52.
// Turns off a golf group's code (say it leaked on a paid group). Only the
// hash is stored, so a code can never be shown here, only stopped. The
// group makes a new one from its scorecard (Get our group code).
// The admin middleware already limits this route to the owner and that
// organization's own organizers (routeScope kind 'org').
import { replyWith } from '../../../../_shared.js';
import { clearCode } from '../../../../_group_code.js';
import { planInfo } from '../../../../_plan_limits.js';
import { logAudit } from '../../../../_audit.js';

const { json, err } = replyWith({ 'Cache-Control': 'no-store' });

export async function onRequestPost(context) {
  const db = context.env.DB;
  const orgId = context.params.orgId;
  const body = await context.request.json().catch(() => ({}));
  if (!body || body.action !== 'clear') return err('Unknown action');

  const org = await db.prepare('SELECT id, group_plan FROM organizations WHERE id = ?').bind(orgId).first();
  if (!org) return err('Organization not found', 404);
  if (!planInfo(org.group_plan).group) return err('Group codes are only for golf group plans.', 400);

  let cleared;
  try {
    cleared = await clearCode(db, orgId);
  } catch (e) {
    if (/no such column/i.test(String(e?.message || e))) return err('Group codes are not switched on yet.', 503);
    throw e;
  }
  await logAudit(db, {
    // audit_log is keyed by event; org-level actions use an org: key.
    event_id: `org:${orgId}`, entity_type: 'organization', entity_id: orgId,
    action: 'group_code_clear', actor: 'admin',
    actor_label: context.data?.access?.email || null,
    before: null, after: { group_code: 'off' }, reason: null,
  });
  return json({ ok: true, cleared: !!cleared });
}
