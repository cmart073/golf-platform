// POST /api/public/view  { org, event, page }
// One page open for the sponsor exposure report (FL-32). The phone sends at
// most one per page per event per hour (src/lib/viewBeacon.js); here we add
// 1 to that day's count. Only a number per event, day and page is stored.
//
// Every answer is the same empty 204, whether it counted or not, so this
// can't be used to find out which organizations or events exist. Counted
// only for live or finished events on a plan with sponsors, and only for a
// visible board (leaderboard, TV). Rate limited per network and per event;
// over the limit nothing is written.
import { hit, clientIp, sameOrigin, readJson } from '../../_rate_limit.js';
import { cleanSlug } from '../../_shared.js';
import { cleanPage, utcDay, COUNTED_STATUSES } from '../../_view_counts.js';
import { planInfo } from '../../_plan_limits.js';

export const VIEW_NET_LIMIT = 120;      // per network, per 10 minutes
export const VIEW_EVENT_LIMIT = 20000;  // per event, per day

function quiet() {
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const db = env.DB;
  if (!db || !sameOrigin(request)) return quiet();
  const body = await readJson(request, 500);
  const page = cleanPage(body?.page);
  const orgSlug = cleanSlug(body?.org);
  const eventSlug = cleanSlug(body?.event);
  if (!page || !orgSlug || !eventSlug || orgSlug !== body.org || eventSlug !== body.event) return quiet();

  const net = await hit(db, `view:${clientIp(request)}`, VIEW_NET_LIMIT, 600);
  if (!net.allowed) return quiet();

  try {
    const event = await db.prepare(
      `SELECT e.id, e.status, e.leaderboard_visible, o.group_plan
       FROM events e JOIN organizations o ON o.id = e.org_id
       WHERE o.slug = ? AND e.slug = ?`
    ).bind(orgSlug, eventSlug).first();
    if (!event || !COUNTED_STATUSES.includes(event.status)) return quiet();
    if (!planInfo(event.group_plan).features.sponsors) return quiet();
    if (page !== 'scoring' && !event.leaderboard_visible) return quiet();

    const perEvent = await hit(db, `view-event:${event.id}`, VIEW_EVENT_LIMIT, 86400);
    if (!perEvent.allowed) return quiet();

    await db.prepare(
      `INSERT INTO event_view_counts (event_id, day, page, n) VALUES (?, ?, ?, 1)
       ON CONFLICT(event_id, day, page) DO UPDATE SET n = n + 1`
    ).bind(event.id, utcDay(), page).run();
  } catch (e) {
    // Table missing before migration 0028, or a database hiccup: never
    // bother the visitor about a count.
    console.error('[view]', e?.message || e);
  }
  return quiet();
}
