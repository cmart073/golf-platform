// POST /api/public/group-start { code, players, games, ... } (FL-101). A paid
// group whose code has no round behind it yet starts its first one, and one
// whose organizer ended the links its next one. The code
// opens every round the group has, so it may start one too. Once there is a
// round, the group's page and its main link do this
// (api/score/match/[scorerToken]/group). Tries count with the ones on /login.
import { err } from '../../_shared.js';
import { hit, clientIp, sameOrigin, readJson } from '../../_rate_limit.js';
import { orgByCode } from '../../_group_code.js';
import { planInfo } from '../../_plan_limits.js';
import { lockedWriteReply } from '../../_plan_hold.js';
import { groupRounds, organizerRuns, startGroupRound } from '../../_group_home.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  const db = env.DB;
  if (!sameOrigin(request)) return err('Please start your round on fairwayslive.com', 403);
  const body = await readJson(request, 20000);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return err('Invalid request');
  const ip = clientIp(request);
  const mine = await hit(db, `glogin:${ip}`, 10, 600);
  if (!mine.allowed) return err('Too many tries. Please wait 10 minutes and try again.', 429);
  const site = await hit(db, 'glogin:all', 1000, 86400);
  if (!site.allowed) return err('Log in is busy right now. Please try again later.', 429);
  const org = await orgByCode(db, body.code);
  if (!org || planInfo(org.group_plan).id === 'group_free') return err('No group uses that code.', 404);
  const locked = await lockedWriteReply(db, { org_id: org.id });
  if (locked) return locked;
  if (!(await groupRounds(db, org.id, planInfo(org.group_plan), 1)).length && await organizerRuns(db, org.id)) return err('Your organizer runs the rounds. Ask them for today\u2019s scorecard link.', 409);
  return startGroupRound(db, org, body, ip);
}
