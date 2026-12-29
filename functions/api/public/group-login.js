// POST /api/public/group-login { code } — FL-14. A golf group types its
// group code on /login and gets back the scorer link of its newest round.
// FL-52: every group plan (Free, Foursome, Crew, League, Trip pass) can use a code;
// outing and Full-access organizers sign in through /admin.
// Every miss gets the same answer, and lookups are rate limited.
import { json, err } from '../../_shared.js';
import { hit, clientIp, sameOrigin, readJson } from '../../_rate_limit.js';
import { normalizeCode, looksLikeCode, hashCode, GROUP_PLAN_SQL } from '../../_group_code.js';
import { GROUP_PLAN_IDS, planFor } from '../../_season.js';
import { freeStatus } from '../../_free_retention.js';

const MISS = "We couldn't find that code. Check the spelling, or open your saved scorecard link.";

export async function onRequestPost(context) {
  const { request, env } = context;
  const db = env.DB;
  if (!sameOrigin(request)) return err('Please log in on fairwayslive.com', 403);
  const body = await readJson(request, 500);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return err('Invalid request');

  const ip = clientIp(request);
  const mine = await hit(db, `glogin:${ip}`, 10, 600);
  if (!mine.allowed) return err('Too many tries. Please wait 10 minutes and try again.', 429);
  const site = await hit(db, 'glogin:all', 1000, 86400);
  if (!site.allowed) return err('Log in is busy right now. Please try again later, or open your saved scorecard link.', 429);

  const code = normalizeCode(body.code);
  if (!looksLikeCode(code)) return err(MISS, 404);

  let org;
  try {
    org = await db.prepare(
      `SELECT id, slug, name, group_plan FROM organizations WHERE access_code_hash = ? AND ${GROUP_PLAN_SQL}`
    ).bind(await hashCode(code), ...GROUP_PLAN_IDS).first();
  } catch {
    org = null; // code column not there yet
  }
  if (!org) return err(MISS, 404);

  // FL-19: skip rounds already past their 72 hours.
  const { results: rounds } = await db.prepare(
    `SELECT id, slug, scorer_token, status, round_number FROM events
      WHERE org_id = ? AND scorer_token IS NOT NULL
      ORDER BY CASE status WHEN 'live' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END, created_at DESC
      LIMIT 10`
  ).bind(org.id).all();
  // FL-86: days an organizer added ahead of time open in playing order, not
  // the last one made first.
  const trip = !!planFor(org.group_plan).trip;
  if (trip) rounds?.sort((a, b) => (a.status === 'draft' && b.status === 'draft' ? (a.round_number || 1) - (b.round_number || 1) : 0));
  let round = null;
  for (const r of rounds || []) {
    let st = { free: false };
    try { st = await freeStatus(db, r); } catch { st = { free: false }; }
    if (!(st.free && st.expired)) { round = r; break; }
  }
  const seasonUrl = `/o/${org.slug}/season`;
  if (!round) {
    // FL-52: a paid group whose rounds were made in admin (team links, no
    // group scorer link) still gets in: its season page, and a note to ask
    // the organizer for today's card. Free keeps its own answer (FL-19).
    if (org.group_plan !== 'group_free') {
      return json({ ok: true, group: org.name, status: null, scorer_url: null, season_url: trip ? null : seasonUrl });
    }
    return err('Your group has no rounds right now. Start a new one free on the home page.', 404);
  }

  return json({
    ok: true,
    group: org.name,
    status: round.status,
    scorer_url: `/match/${round.scorer_token}`,
    season_url: seasonUrl,
  });
}
