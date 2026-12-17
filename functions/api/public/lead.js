// POST /api/public/lead — booking request from the landing page.
// Stores the request in D1, pushes it to Chris's ntfy topic on the live
// site, and, when LEAD_WEBHOOK_URL is set (Slack, Discord
// or ntfy-style webhook), pings it so a new request is seen right away.
import { newId, json, err, now } from '../../_shared.js';
import { notifyBooking, leadSummary } from '../../_alert.js';
import { hit, clientIp, sameOrigin, readJson } from '../../_rate_limit.js';

const MAX = { name: 120, email: 160, phone: 40, organization: 160, event_name: 160, event_date: 40, course: 160, format: 80, package: 40, notes: 2000 };

function clean(v, max) {
  if (v == null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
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
    return err('Free groups now start their round right on the page. Refresh the page, tap Start free and enter your two names.', 409);
  }
  if (!lead.name) return err('Please add your name');
  if (!lead.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lead.email)) return err('Please add a valid email');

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
  await env.DB.prepare(
    `INSERT INTO leads (id, name, email, phone, organization, event_name, event_date, course, teams, format, package, notes, status, source, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?)`
  ).bind(
    id, lead.name, lead.email, lead.phone, lead.organization, lead.event_name, lead.event_date,
    lead.course, lead.teams, lead.format, lead.package, lead.notes,
    clean(request.headers.get('referer'), 300), now()
  ).run();

  notifyBooking(context, lead);

  if (env.LEAD_WEBHOOK_URL) {
    const text = `New Fairways Live request: ${leadSummary(lead).replace(/\n/g, ' · ')}`;
    context.waitUntil(
      fetch(env.LEAD_WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, content: text }),
      }).catch(() => {})
    );
  }

  return json({ ok: true, id }, 201);
}
