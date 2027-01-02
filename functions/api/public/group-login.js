// POST /api/public/group-login { code } — FL-14. A golf group types its
// group code on /login and gets back the scorer link of its newest round.
// FL-52: every group plan (Free, Foursome, Crew, League, Trip pass) can use a code;
// outing and Full-access organizers sign in at /manage.
// Every miss gets the same answer, and lookups are rate limited.
import { json, err } from '../../_shared.js';
import { hit, clientIp, sameOrigin, readJson } from '../../_rate_limit.js';
import { orgByCode } from '../../_group_code.js';
import { planInfo } from '../../_plan_limits.js';
import { groupRounds, groupHome, opens, organizerRuns } from '../../_group_home.js';

const MISS = 'No round uses that code. Free codes stop 72 hours after the last score, or after the start if nobody scores. You can paste your scorecard link here instead.';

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

  const org = await orgByCode(db, body.code);
  if (!org) return err(MISS, 404);

  // The round that's on, else the next one, else the newest (never a Free
  // round past its 72 hours). The group's page (FL-101) opens the same one.
  const plan = planInfo(org.group_plan);
  const rounds = await groupRounds(db, org.id, plan);
  const round = rounds.find(opens);
  const seasonUrl = `/o/${org.slug}/season`;
  // The organizer ended the links of every round (FL-101): none of them opens
  // the group's page, but the code still starts the next one.
  if (!round && rounds.length) {
    const { start } = await groupHome(db, org);
    return json({ ok: true, group: org.name, status: null, scorer_url: null, season_url: plan.trip ? null : seasonUrl, ended: true, can_start: !!start, start });
  }
  if (!round) {
    // FL-52: a paid group whose rounds were made in admin (team links, no
    // group scorer link) still gets in: its season page, and a note to ask
    // the organizer for today's card. Free keeps its own answer (FL-19).
    if (org.group_plan !== 'group_free') {
      // FL-101: a season group can start its first round from its code.
      return json({ ok: true, group: org.name, status: null, scorer_url: null, season_url: plan.trip ? null : seasonUrl, can_start: !plan.trip && !(await organizerRuns(db, org.id)) });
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
