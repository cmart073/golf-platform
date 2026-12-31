// POST /manage/api/orgs/:orgId/upgrade-request (FL-58)
// A signed-in organizer on a group plan asks to move up (Free -> Foursome
// -> Crew -> League) from a plan-limit note. Behind Access; the area
// middleware keeps organizers to their own organization. Saved as a lead
// (source admin_upgrade) for Chris, with an email to Chris when request
// emails are on. No payment, no plan change, nothing sent to the person.
import { newId, json, err, now } from '../../../../_shared.js';
import { OWNER_URL } from '../../../../_areas.js';
import { isOwner } from '../../../../_plan_limits.js';
import { termsLine } from '../../../../_terms.js';
import { emailChris } from '../../../../_mail.js';
import { hit, sameOrigin, readJson } from '../../../../_rate_limit.js';
import { cleanUpgrade, canMoveUp } from '../../../../_upgrade_request.js';

export async function onRequestPost(context) {
  const { request, env, params } = context;
  if (!sameOrigin(request)) return err('Please send this from your sign-in area on fairwayslive.com', 403);
  const body = await readJson(request, 6000);
  if (body && body.website) return json({ ok: true });

  const org = await env.DB.prepare('SELECT id, slug, name, group_plan FROM organizations WHERE id = ?')
    .bind(String(params.orgId || '').slice(0, 80)).first();
  if (!org) return err('Organization not found', 404);
  if (!canMoveUp(org.group_plan)) return err('This organization is not on a group plan that can move up. Email chris@fairwayslive.com to change it.', 400);
  const c = cleanUpgrade(body, org.group_plan);
  if (c.bot) return json({ ok: true });
  if (c.error) return err(c.error);

  const perOrg = await hit(env.DB, `upg:admin:${org.id}`, 5, 86400);
  if (!perOrg.allowed) return err('Your organization already asked to move up today. Chris will be in touch.', 429);

  const { name, email, plan, note } = c.value;
  const owner = isOwner(context);
  const notes = [
    `Move up request for /o/${org.slug}/season (now ${org.group_plan})`,
    owner ? 'Sent by the owner (test)' : 'Sent by a signed-in organizer',
    note ? `Note: ${note}` : null,
  ].filter(Boolean).join('\n');
  const leadId = newId('lead_');
  const at = now();
  try {
    await env.DB.prepare(
      `INSERT INTO leads (id, name, email, organization, package, notes, status, source, created_at, org_id)
       VALUES (?, ?, ?, ?, ?, ?, 'new', 'admin_upgrade', ?, ?)`
    ).bind(leadId, name, email, org.name, plan.label, notes, at, org.id).run();
  } catch (e) {
    if (!/no such column|has no column/i.test(String(e?.message || e))) throw e;
    await env.DB.prepare(
      `INSERT INTO leads (id, name, email, organization, package, notes, status, source, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'new', 'admin_upgrade', ?)`
    ).bind(leadId, name, email, org.name, plan.label, notes, at).run();
  }

  const planName = plan.label.replace(/^Group: /, '');
  emailChris(context, {
    subject: `Move up request: ${planName}`,
    lines: [
      ['Organization', org.name],
      ['Now on', org.group_plan],
      ['Asks for', planName],
      ['Name', name],
      ['Email', email],
      ['Note', note],
      ['', owner ? 'Sent by the owner (test).' : 'Sent by a signed-in organizer.'],
      ['', termsLine()],
      ['', `Open ${OWNER_URL} to answer it.`],
    ],
  });
  return json({ ok: true }, 201);
}
