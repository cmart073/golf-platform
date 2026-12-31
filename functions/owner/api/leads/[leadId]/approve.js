// FL-55: POST /owner/api/leads/:leadId/approve (owner only)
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
  APPROVE_PLANS, welcomeEmail, mailtoLink, sendWelcome, addToOrganizersGroup, invoiceAmount, packageInfo, nonprofitBooked,
} from '../../../../_welcome.js';
import { tickApproved } from '../../../../_onboarding.js';
import { defaultSeasonEnd } from '../../../../_pricing.js';

async function approveHeld(context, lead, org, body) {
  const { env } = context;
  const db = env.DB;
  const plan = String(body.plan || org.plan_pending);
  if (!APPROVE_PLANS.includes(plan) || !GROUP_PLANS[plan]?.group) return err('Pick a group plan.');
  const email = normEmail(body.email || lead.email);
  if (!email) return err('Enter a valid organizer email.');
  const sendTo = normEmail(lead.email);
  await db.batch([
    db.prepare('UPDATE organizations SET group_plan = ?, plan_pending = NULL, plan_hold_until = NULL WHERE id = ?').bind(plan, org.id),
    db.prepare("INSERT INTO org_members (id, org_id, email, role) SELECT ?, ?, ?, 'organizer' WHERE NOT EXISTS (SELECT 1 FROM org_members WHERE org_id = ? AND email = ?)")
      .bind(newId('om_'), org.id, email, org.id, email),
    db.prepare("UPDATE leads SET status = 'booked' WHERE id = ?").bind(lead.id),
  ]);
  const access = await addToOrganizersGroup(env, email);
  const mail = welcomeEmail({ name: lead.name, email, orgName: org.name, plan, held: true });
  const welcome = body.send_email === false || !sendTo ? { skipped: 'not sent' } : await sendWelcome(context, { to: sendTo, ...mail });
  const onboarding = await tickApproved(db, lead.id, { access, welcome });
  return json({
    org: { id: org.id, slug: org.slug, name: org.name, plan },
    organizer: email,
    held_approved: true,
    access,
    welcome,
    mailto: sendTo ? mailtoLink(sendTo, mail) : null,
    invoice: invoiceAmount(lead.package, { nonprofit: false, founding: false }),
    onboarding,
  }, 201);
}

export async function onRequestPost(context) {
  const { request, env, params } = context;
  if (!isOwner(context)) return err('Only the owner can approve bookings.', 403);
  if (!sameOrigin(request)) return err('Please use the owner page.', 403);
  const db = env.DB;
  const body = await readJson(request, 10000);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return err('Invalid request');

  const lead = await db.prepare('SELECT * FROM leads WHERE id = ?').bind(String(params.leadId || '')).first();
  if (!lead) return err('Booking request not found', 404);
  // FL-70: a group that started on its booking's link is already playing,
  // held for this approval. Approving keeps it (same links), ends the hold,
  // adds the organizer login and sends the welcome, as for any booking.
  if (lead.org_id) {
    const heldOrg = await db.prepare('SELECT id, slug, name, group_plan, plan_pending FROM organizations WHERE id = ?').bind(lead.org_id).first().catch(() => null);
    if (!heldOrg || !heldOrg.plan_pending) return err('This booking is already set up.', 409);
    return approveHeld(context, lead, heldOrg, body);
  }
  if (lead.source === 'season_upgrade' || lead.source === 'admin_upgrade') return err('This is an upgrade for a group that already exists. Change its plan on the group page.', 409);
  // FL-77: a repeat booking from the same email within 30 days of a request
  // that already has a group isn't made into a second group unless the owner
  // ticks "Make a second group anyway". Nothing is merged or deleted.
  if (body.allow_second_group !== true) {
    const t = Date.parse(lead.created_at);
    if (Number.isFinite(t) && lead.email) {
      const other = await db.prepare(
        'SELECT id FROM leads WHERE lower(email) = lower(?) AND id != ? AND org_id IS NOT NULL AND created_at >= ? AND created_at <= ? LIMIT 1'
      ).bind(lead.email, lead.id, new Date(t - 30 * 86400000).toISOString(), new Date(t + 30 * 86400000).toISOString()).first();
      if (other) {
        return json({ error: 'This email already has a group from another booking in the last 30 days. Tick "Make a second group anyway" to make one more.', second_group: true }, 409);
      }
    }
  }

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
  // FL-82: a Course Season ends Oct 31 (worked out here, never taken from the
  // body) and keeps the founding flag; other plans have neither.
  const planEndsOn = plan === 'course_season' ? defaultSeasonEnd() : null;
  // FL-97: what the owner chose wins; with no choice sent, the booking's own answer.
  const nonprofit = typeof body.nonprofit === 'boolean' ? body.nonprofit : nonprofitBooked(lead);
  const planFounding = plan === 'course_season' && body.founding === true ? 1 : 0;
  // FL-69: a Trip pass has no season table.
  const isGroup = !!GROUP_PLANS[plan]?.group && !GROUP_PLANS[plan]?.trip;
  try {
    const results = await db.batch([
      db.prepare('INSERT INTO organizations (id, slug, name, group_plan, season_tracking, plan_ends_on, plan_founding, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(orgId, slug, name, plan, isGroup ? 1 : 0, planEndsOn, planFounding, now()),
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
    org: { id: orgId, slug, name, plan, plan_ends_on: planEndsOn },
    organizer: email,
    access,
    welcome,
    mailto: sendTo ? mailtoLink(sendTo, mail) : null,
    invoice: invoiceAmount(lead.package, { nonprofit, founding: !!body.founding }),
    onboarding,
  }, 201);
}
