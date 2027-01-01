// POST /api/public/start-round — a Free group (2 to 4 players) starts a live
// round on its own from the home page. No login, no email, no account.
// FL-76: a held paid group (booking's one-time link) starts with its plan's
// player cap: Foursome 4, Crew 16, Trip pass 24 (with scramble teams).
// Answers with the scorer link (their key), the public leaderboard and the
// season table. See _free_start.js.
import { json, err, newToken } from '../../_shared.js';
import { hit, clientIp, sameOrigin, readJson } from '../../_rate_limit.js';
import { cleanStart, cleanText, createFreeGroup, roundLinks, savedCourseCard, applySavedCourse } from '../../_free_start.js';
import { CODE_TRIES, startedWithKey } from '../../_start_again.js';
import { codeForKey, hashCode } from '../../_group_code.js';
import { cleanKey, idFor } from '../../_once.js';
import { maybeSweep } from '../../_free_retention.js';
import { leadForToken, holdUntilIso, tokenHash } from '../../_plan_hold.js';
import { GROUP_PLANS, planFor } from '../../_season.js';
import { formatCheck, sidesDenyBody } from '../../_plan_limits.js';

const HELD_GONE = 'That start link was already used or has run out. Your booking request is still in; Chris will reach out.';
const START_GONE = 'That round isn\u2019t there anymore. Press start again for a new one.';

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!sameOrigin(request)) return err('Please start your round on fairwayslive.com', 403);
  const body = await readJson(request, 8000);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return err('Invalid request');

  // Honeypot: real people never fill the hidden "website" field.
  if (body.website) return json({ ok: true });

  // FL-102: pressed again because the answer got lost? Only for the long random
  // key that phone made (functions/_once.js), before the one-time link is
  // looked at: the first press used it up. A page without a key gets no second
  // answer, as before.
  const sent = cleanKey(body.once);
  const key = sent || newToken(40);
  const orgId = await idFor('org_', key);
  if (sent) {
    const there = await startedWithKey(env.DB, orgId, key);
    if (there) return there.gone ? err(START_GONE, 409) : json(there);
  }

  // FL-76: find the held lead first (the link is claimed later, once the
  // form is valid), so the player cap comes from the booked plan, never the
  // request. No link: Free rules.
  let heldLead = null;
  if (body.held_token != null) {
    heldLead = await leadForToken(env.DB, body.held_token);
    if (!heldLead) return err(HELD_GONE, 410);
  }
  const plan = heldLead ? planFor(heldLead.plan) : GROUP_PLANS.group_free;
  let start = cleanStart(body, { maxPlayers: plan.players || 4, planName: heldLead ? plan.name : null, allowTeams: !!plan.trip });
  if (start.error) return err(start.error);
  if (formatCheck(plan, { team_size: start.teamSize })) return err('That team size isn\u2019t part of this plan.');
  const noSides = start.sides && sidesDenyBody(plan, start.games, start.switching);
  if (noSides) return json(noSides, 403);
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

  // FL-70: a Foursome or Crew booking's one-time start link makes the group
  // on its paid plan, held 14 days for Chris's approval. The link works once:
  // it is used up in the same step that makes the group (createFreeGroup).
  let held = null;
  if (heldLead) {
    held = { plan: heldLead.plan, until: holdUntilIso(), leadId: heldLead.id, tokenHash: await tokenHash(body.held_token) };
    if (!cleanText(body.group, 60) && heldLead.organization) start = { ...start, group: cleanText(heldLead.organization, 60) };
  }

  // FL-14: the group code is shown here; only its hash is stored.
  let made = null; let groupCode = null;
  for (let n = 0; !made; n++) {
    groupCode = await codeForKey(key, n);
    try {
      made = await createFreeGroup(env.DB, start, held, { orgId, codeHash: await hashCode(groupCode) });
    } catch (e) {
      // Another group has that code: take the next one.
      if (/access_code_hash/.test(String(e?.message || e)) && n + 1 < CODE_TRIES) continue;
      // The same press got here twice: this is the round the other one made.
      const there = await startedWithKey(env.DB, orgId, key);
      if (there) return there.gone ? err(START_GONE, 409) : json(there);
      if (heldLead && !(await leadForToken(env.DB, body.held_token))) return err(HELD_GONE, 410);
      throw e;
    }
  }
  maybeSweep(context);

  return json({
    ok: true,
    group: start.group,
    ...(held ? { plan: held.plan, held_until: held.until } : {}),
    players: start.players,
    ...(start.entries ? { teams: start.entries.map((e) => ({ name: e.team_name, players: e.players })) } : {}),
    group_code: groupCode,
    ...roundLinks(made.orgSlug, made.slug, made.scorerToken),
  }, 201);
}
