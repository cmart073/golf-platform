// FL-55: POST /api/admin/leads/:leadId/welcome (owner only)
// Sends the welcome email again for a booking that is already set up, to
// the booking's own address. Used when the first send didn't go.
import { json, err } from '../../../../_shared.js';
import { sameOrigin } from '../../../../_rate_limit.js';
import { isOwner } from '../../../../_plan_limits.js';
import { normEmail } from '../../members/index.js';
import { welcomeEmail, mailtoLink, sendWelcome } from '../../../../_welcome.js';

export async function onRequestPost(context) {
  const { request, env, params } = context;
  if (!isOwner(context)) return err('Only the owner can send this.', 403);
  if (!sameOrigin(request)) return err('Please use the admin page.', 403);
  const lead = await env.DB.prepare('SELECT * FROM leads WHERE id = ?').bind(String(params.leadId || '')).first();
  if (!lead) return err('Booking request not found', 404);
  if (!lead.org_id || lead.source === 'season_upgrade' || lead.source === 'admin_upgrade') return err('Approve this booking first.', 409);
  const org = await env.DB.prepare('SELECT id, name, group_plan FROM organizations WHERE id = ?').bind(lead.org_id).first();
  if (!org) return err('Its organization is gone.', 404);
  const to = normEmail(lead.email);
  if (!to) return err('This booking has no valid email.', 400);
  const member = await env.DB.prepare('SELECT email FROM org_members WHERE org_id = ? ORDER BY created_at LIMIT 1').bind(org.id).first();
  const mail = welcomeEmail({ name: lead.name, email: member?.email || to, orgName: org.name, plan: org.group_plan });
  const welcome = await sendWelcome(context, { to, ...mail });
  return json({ welcome, mailto: mailtoLink(to, mail) });
}
