// POST /api/public/start-round — a Free group (2 to 4 players) starts a live
// round on its own from the home page. No login, no email, no account.
// Answers with the scorer link (their key), the public leaderboard and the
// season table. See _free_start.js.
import { json, err } from '../../_shared.js';
import { hit, clientIp, sameOrigin, readJson } from '../../_rate_limit.js';
import { cleanStart, createFreeGroup, roundLinks, savedCourseCard, applySavedCourse } from '../../_free_start.js';
import { assignCode } from '../../_group_code.js';
import { maybeSweep } from '../../_free_retention.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!sameOrigin(request)) return err('Please start your round on fairwayslive.com', 403);
  const body = await readJson(request, 4000);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return err('Invalid request');

  // Honeypot: real people never fill the hidden "website" field.
  if (body.website) return json({ ok: true });

  let start = cleanStart(body);
  if (start.error) return err(start.error);
  // FL-72: a saved course from our own list sets the pars (and hole
  // handicaps for strokes). Our table only, never the course data services.
  if (start.courseId) {
    start = applySavedCourse(start, await savedCourseCard(env.DB, start.courseId));
    if (start.error) return err(start.error);
  }

  // One network: 3 new groups an hour and 8 a day. Site-wide: 150 a day.
  const ip = clientIp(request);
  const hour = await hit(env.DB, `start:h:${ip}`, 3, 3600);
  const day = await hit(env.DB, `start:d:${ip}`, 8, 86400);
  if (!hour.allowed || !day.allowed) {
    return err('Too many new rounds from your network. If you already started one, open the scorecard link you saved.', 429);
  }
  const site = await hit(env.DB, 'start:all', 150, 86400);
  if (!site.allowed) return err('Lots of groups are starting right now. Please try again in a little while.', 429);

  const made = await createFreeGroup(env.DB, start);
  // FL-14: the group code is shown once, here; only its hash is stored.
  const groupCode = await assignCode(env.DB, made.orgId);
  maybeSweep(context);

  return json({
    ok: true,
    group: start.group,
    players: start.players,
    group_code: groupCode,
    ...roundLinks(made.orgSlug, made.slug, made.scorerToken),
  }, 201);
}
