// POST /api/public/lead — booking request from the landing page.
// Stores the request in D1 (the owner area lists it) and, when request
// emails are switched on, emails Chris the details (FL-31). Nothing goes to
// an outside webhook, and error alerts carry errors only.
import { newId, json, err, now } from '../../_shared.js';
import { leadSummary } from '../../_alert.js';
import { termsLine } from '../../_terms.js';
import { OWNER_URL } from '../../_areas.js';
import { emailChris } from '../../_mail.js';
import { hit, clientIp, sameOrigin, readJson } from '../../_rate_limit.js';
import { resolveReferral } from '../../_referral.js';
import { foundingOpen, cleanEin, NONPROFIT_PACKAGES } from '../../_pricing.js';
import { mayStartNow, issueStartToken, HOLD_DAYS, STARTABLE } from '../../_plan_hold.js';

const MAX = { name: 120, email: 160, phone: 40, organization: 160, event_name: 160, event_date: 40, course: 160, format: 80, package: 40, notes: 2000 };

function clean(v, max) {
  if (v == null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
}

// FL-54: { founding, nonprofit, ein } for a booking, or { error }.
export function leadExtras(pkg, body, now = new Date()) {
  const founding = pkg === 'Course Season' && foundingOpen(now) ? 1 : 0;
  const nonprofit = body.nonprofit === true && NONPROFIT_PACKAGES.includes(pkg) ? 1 : 0;
  let ein = null;
  if (nonprofit && body.ein != null && String(body.ein).trim() !== '') {
    ein = cleanEin(body.ein);
    if (!ein) return { error: "EIN looks like 12-3456789. Leave it empty if you'd rather send your letter." };
  }
  const course = typeof body.course === 'string' ? body.course.trim() : '';
  if (pkg === 'Outing + On-site' && !course) {
    return { error: 'Add the course name and town so I can confirm the on-site day.' };
  }
  return { founding, nonprofit, ein };
}

// Notes line used when the FL-54 columns aren't there yet.
function extrasNote(extra) {
  const parts = [];
  if (extra.founding) parts.push('[Founding rate 2027]');
  if (extra.nonprofit) parts.push(extra.ein ? `[Nonprofit, EIN ${extra.ein}]` : '[Nonprofit, letter to follow]');
  return parts.join(' ');
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!sameOrigin(request)) return err('Please use the form on fairwayslive.com', 403);
  const body = await readJson(request, 20000);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return err('Invalid request');

  // Honeypot: real people never fill the hidden "website" field.
  if (body.website) return json({ ok: true });

  const lead = {};
  for (const [k, max] of Object.entries(MAX)) lead[k] = clean(body[k], max);
  const teams = parseInt(body.teams, 10);
  lead.teams = Number.isFinite(teams) && teams > 0 && teams < 1000 ? teams : null;

  // Free groups start their own round on the page now (/api/public/start-round),
  // so a Free "sign-up" here would only sit in the leads table with nobody
  // answering it. A page loaded before that change still posts here: tell it
  // to refresh instead of saving a request that promises a reply.
  if (lead.package === 'Group: Free') {
    return err('Free groups now start their round right on the page. Refresh the page, tap Start free and enter your names (up to four players).', 409);
  }
  if (!lead.name) return err('Please add your name');
  if (!lead.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lead.email)) return err('Please add a valid email');

  // FL-54: founding, nonprofit and EIN. The server decides the founding rate
  // from its own clock (Central time); a request can't claim it.
  const extra = leadExtras(lead.package, body);
  if (extra.error) return err(extra.error);

  // Per-address limit: 5 requests from one network every 10 minutes.
  const ipLimit = await hit(env.DB, `lead:${clientIp(request)}`, 5, 600);
  if (!ipLimit.allowed) {
    return err('Too many requests from your network. Please try again in a few minutes, or email chris@fairwayslive.com.', 429);
  }

  // Flood guard: three requests per email every 10 minutes, and at most
  // 60 requests site-wide in any 10 minutes.
  const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const recent = await env.DB.prepare(
    `SELECT COUNT(*) AS total, SUM(CASE WHEN lower(email) = lower(?) THEN 1 ELSE 0 END) AS same
       FROM leads WHERE created_at >= ?`
  ).bind(lead.email, since).first();
  if (recent?.same >= 3) {
    return json({ ok: true, duplicate: true });
  }
  if (recent?.total >= 60) {
    return err('We are getting a lot of requests right now. Please try again in a few minutes.', 429);
  }

  const id = newId('lead_');
  const source = clean(request.headers.get('referer'), 300);
  const created = now();
  // FL-34: which outing's "Live scoring by Fairways Live" link sent them.
  // Saved only for an organization that exists; junk is dropped, never blocks.
  const { ref_org, ref_via } = await resolveReferral(env.DB, body.ref, body.via);
  const base = [
    id, lead.name, lead.email, lead.phone, lead.organization, lead.event_name, lead.event_date,
    lead.course, lead.teams, lead.format, lead.package, lead.notes,
  ];
  const missingColumn = (e) => /no such column|has no column|no column named/i.test(String(e?.message || e));
  try {
    await env.DB.prepare(
      `INSERT INTO leads (id, name, email, phone, organization, event_name, event_date, course, teams, format, package, notes, status, source, created_at, ref_org, ref_via, founding, nonprofit, ein)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, ?, ?, ?, ?)`
    ).bind(...base, source, created, ref_org, ref_via, extra.founding, extra.nonprofit, extra.ein).run();
  } catch (e0) {
    if (!missingColumn(e0)) throw e0;
    // Before the FL-54 migration runs: keep founding and nonprofit in the
    // notes so a booking never breaks.
    const note = extrasNote(extra);
    if (note) base[11] = (lead.notes ? `${lead.notes}\n${note}` : note).slice(0, MAX.notes + 80);
    try {
      await env.DB.prepare(
        `INSERT INTO leads (id, name, email, phone, organization, event_name, event_date, course, teams, format, package, notes, status, source, created_at, ref_org, ref_via)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, ?)`
      ).bind(...base, source, created, ref_org, ref_via).run();
    } catch (e) {
      // Before migration 0029 runs on a database the two columns don't exist:
      // save the booking the old way so a request is never lost.
      if (!missingColumn(e)) throw e;
      await env.DB.prepare(
        `INSERT INTO leads (id, name, email, phone, organization, event_name, event_date, course, teams, format, package, notes, status, source, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?)`
      ).bind(...base, source, created).run();
    }
  }

  // FL-70: a Foursome or Crew group can start playing now, held for Chris's
  // approval. Only within the abuse limits; otherwise saved as before.
  // FL-77: a repeat booking from the same email (30 days) gets no new link;
  // its thanks screen says how to get back to a group already started. The
  // reply is the same whether or not a group exists.
  let startToken = null;
  let startNote = null;
  try {
    const may = await mayStartNow(env.DB, { pkg: lead.package, email: lead.email, ip: clientIp(request) });
    if (may.ok) startToken = await issueStartToken(env.DB, id);
    else if (may.reason === 'email' && STARTABLE[lead.package]) startNote = 'repeat';
  } catch (e) { console.error('[held-start]', String(e?.message || e).slice(0, 200)); }

  emailChris(context, {
    subject: 'New booking request',
    lines: [
      ['', leadSummary(lead)],
      ['Email', lead.email],
      ['Phone', lead.phone],
      ['Founding rate', extra.founding ? 'yes ($995, 2027 season)' : null],
      ['Nonprofit', extra.nonprofit ? (extra.ein ? `yes, EIN ${extra.ein}` : 'yes, letter to follow') : null],
      ['Format', lead.format],
      ['Play now', startToken ? `Offered: the group can start playing now, held ${HOLD_DAYS} days for your approval (approve or close it on your owner page).` : null],
      ['Note', lead.notes],
      ['', termsLine()],
      ['', `Open ${OWNER_URL} to answer it.`],
    ],
  });

  // FL-76: plan tells the start form its player cap (the server checks it again).
  return json({
    ok: true, id,
    ...(startToken ? { start_token: startToken, hold_days: HOLD_DAYS, plan: STARTABLE[lead.package] } : {}),
    ...(startNote ? { start_note: startNote } : {}),
  }, 201);
}
