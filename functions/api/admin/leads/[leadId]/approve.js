// FL-55: POST /api/admin/leads/:leadId/approve (owner only)
// { name, slug, plan, email, nonprofit, founding, send_email }
//
// Chris's decision (FAIR-55, Dec 18 2026): "I manually approve them you
// automatically setup their account and email them."
// One press: makes the organization with the plan they paid for, adds the
// organizer login, marks the booking request booked and ties it to the new
// organization, adds the email to the Access group when a token is set, and
// sends the welcome email to the booking's own address.
// Refuses a request that is already tied to an organization, so a second
// press can't make a second account.
import { newId, json, err, now, cleanSlug } from '../../../../_shared.js';
import { sameOrigin, readJson } from '../../../../_rate_limit.js';
import { isOwner } from '../../../../_plan_limits.js';
import { GROUP_PLANS } from '../../../../_season.js';
import { normEmail, seatCap } from '../../members/index.js';
import {
  APPROVE_PLANS, welcomeEmail, mailtoLink, sendWelcome, addToOrganizersGroup, invoiceAmount, packageInfo,
} from '../../../../_welcome.js';
import { tickApproved } from '../../../../_onboarding.js';

export async function onRequestPost(context) {
  const { request, env, params } = context;
  if (!isOwner(context)) return err('Only the owner can approve bookings.', 403);
  if (!sameOrigin(request)) return err('Please use the admin page.', 403);
  const db = env.DB;
  const body = await readJson(request, 10000);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return err('Invalid request');

  const lead = await db.prepare('SELECT * FROM leads WHERE id = ?').bind(String(params.leadId || '')).first();
  if (!lead) return err('Booking request not found', 404);
  if (lead.org_id) return err('This booking is already set up.', 409);
  if (lead.source === 'season_upgrade' || lead.source === 'admin_upgrade') return err('This is an upgrade for a group that already exists. Change its plan on the group page.', 409);

  const name = String(body.name || '').trim().slice(0, 120);
  const slug = cleanSlug(body.slug || body.name);
  const plan = String(body.plan || packageInfo(lead.package).plan);
  const email = normEmail(body.email || lead.email);
  if (!name) return err('Add a name for the account.');
  if (!slug) return err('Use letters, numbers and dashes for the web address.');
  if (!APPROVE_PLANS.includes(plan)) return err('Pick a plan.');
  if (!email) return err('Enter a valid organizer email.');
  // The welcome goes to the booking's own address only.
  const sendTo = normEmail(lead.email);

  // Same seat guard as adding an organizer by hand (Access is free to 50).
  const known = await db.prepare(
    'SELECT 1 AS k FROM org_members WHERE email = ? UNION SELECT 1 FROM admin_users WHERE lower(email) = ? LIMIT 1'
  ).bind(email, email).first();
  if (!known) {
    const row = await db.prepare(
      'SELECT COUNT(*) AS n FROM (SELECT email FROM org_members UNION SELECT lower(email) FROM admin_users)'
    ).first();
    const cap = seatCap(env);
    if ((row?.n || 0) >= cap) {
      return err(`Organizer logins are at the limit of ${cap}. Remove an organizer you no longer need first.`, 409);
    }
  }

  const orgId = newId('org_');
  const isGroup = !!GROUP_PLANS[plan]?.group;
  try {
    const results = await db.batch([
      db.prepare('INSERT INTO organizations (id, slug, name, group_plan, season_tracking, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(orgId, slug, name, plan, isGroup ? 1 : 0, now()),
      db.prepare("INSERT INTO org_members (id, org_id, email, role) VALUES (?, ?, ?, 'organizer')")
        .bind(newId('om_'), orgId, email),
      db.prepare("UPDATE leads SET status = 'booked', org_id = ? WHERE id = ? AND org_id IS NULL")
        .bind(orgId, lead.id),
    ]);
    if (!Number(results?.[2]?.meta?.changes)) {
      // Someone pressed twice at once: undo this account.
      await db.batch([
        db.prepare('DELETE FROM org_members WHERE org_id = ?').bind(orgId),
        db.prepare('DELETE FROM organizations WHERE id = ?').bind(orgId),
      ]);
      return err('This booking is already set up.', 409);
    }
  } catch (e) {
    if (String(e?.message || '').includes('UNIQUE')) return err('Another organization already uses that web address. Change it and try again.', 409);
    console.error('[approve]', String(e?.message || e).slice(0, 200));
    return err('Database error. Please try again.', 500);
  }

  const access = await addToOrganizersGroup(env, email);
  const mail = welcomeEmail({ name: lead.name, email, orgName: name, plan });
  const welcome = body.send_email === false || !sendTo
    ? { skipped: 'not sent' }
    : await sendWelcome(context, { to: sendTo, ...mail });
  const onboarding = await tickApproved(db, lead.id, { access, welcome });

  return json({
    org: { id: orgId, slug, name, plan },
    organizer: email,
    access,
    welcome,
    mailto: sendTo ? mailtoLink(sendTo, mail) : null,
    invoice: invoiceAmount(lead.package, { nonprofit: !!body.nonprofit, founding: !!body.founding }),
    onboarding,
  }, 201);
}
