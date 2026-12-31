// POST /api/public/org/:orgSlug/upgrade-request (FL-15)
// A group asks to move to a bigger group plan from its season page (Free
// to Foursome or Crew; FL-58: any group plan to one above it).
// Saved as a lead (source season_upgrade) tied to that group. When request
// emails are on, Chris gets one (FL-31). No payment,
// no plan change, no email to the person asking. FL-36: while the request
// is open the group's Free rounds are kept (up to 14 days).
import { newId, json, err, now } from '../../../../_shared.js';
import { termsLine } from '../../../../_terms.js';
import { OWNER_URL } from '../../../../_areas.js';
import { emailChris } from '../../../../_mail.js';
import { hit, clientIp, sameOrigin, readJson } from '../../../../_rate_limit.js';
import { cleanUpgrade, upgradeNotes, canMoveUp } from '../../../../_upgrade_request.js';

export async function onRequestPost(context) {
  const { request, env, params } = context;
  if (!sameOrigin(request)) return err('Please use the form on fairwayslive.com', 403);
  const body = await readJson(request, 6000);
  if (body && body.website) return json({ ok: true });

  const org = await env.DB.prepare('SELECT id, slug, name, group_plan FROM organizations WHERE slug = ?')
    .bind(String(params.orgSlug || '').slice(0, 120)).first();
  if (!org) return err('Group not found', 404);
  if (!canMoveUp(org.group_plan)) return err('This group is already on our biggest group plan. Email chris@fairwayslive.com to change it.', 400);
  const c = cleanUpgrade(body, org.group_plan);
  if (c.bot) return json({ ok: true });
  if (c.error) return err(c.error);

  const ip = await hit(env.DB, `upg:${clientIp(request)}`, 3, 600);
  if (!ip.allowed) return err('Too many requests from your network. Please try again in a few minutes.', 429);
  const perOrg = await hit(env.DB, `upg:org:${org.id}`, 5, 86400);
  if (!perOrg.allowed) return err('This group already asked to upgrade today. Chris will be in touch.', 429);
  const site = await hit(env.DB, 'upg:all', 100, 86400);
  if (!site.allowed) return err('We are getting a lot of requests right now. Please try again later.', 429);

  const { name, email, plan, note, token } = c.value;
  let verified = false;
  if (token) {
    const row = await env.DB.prepare('SELECT 1 AS ok FROM events WHERE org_id = ? AND scorer_token = ? LIMIT 1')
      .bind(org.id, token).first();
    verified = !!row;
  }

  const lead = {
    name, email, organization: org.name, package: plan.label,
    notes: upgradeNotes({ slug: org.slug, note, verified }),
  };
  // FL-36: the lead carries the group's id, so the 72-hour Free delete
  // holds the group while the request is open (up to 14 days). Before
  // migration 0031 there is no org_id column: save it the old way.
  const leadId = newId('lead_');
  const at = now();
  try {
    await env.DB.prepare(
      `INSERT INTO leads (id, name, email, organization, package, notes, status, source, created_at, org_id)
       VALUES (?, ?, ?, ?, ?, ?, 'new', 'season_upgrade', ?, ?)`
    ).bind(leadId, lead.name, lead.email, lead.organization, lead.package, lead.notes, at, org.id).run();
  } catch (e) {
    if (!/no such column|has no column/i.test(String(e?.message || e))) throw e;
    await env.DB.prepare(
      `INSERT INTO leads (id, name, email, organization, package, notes, status, source, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'new', 'season_upgrade', ?)`
    ).bind(leadId, lead.name, lead.email, lead.organization, lead.package, lead.notes, at).run();
  }

  const planName = plan.label.replace(/^Group: /, '');
  emailChris(context, {
    subject: `Upgrade request: ${planName}`,
    lines: [
      ['Group', org.name],
      ['Plan', planName],
      ['Name', name],
      ['Email', email],
      ['Note', note],
      ['', verified ? 'Sent from the group\'s own scorecard device.' : 'Not sent from a scorecard device.'],
      ['', termsLine()],
      ['', `Open ${OWNER_URL} to answer it.`],
    ],
  });
  return json({ ok: true }, 201);
}
