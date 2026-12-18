// POST /api/score/match/:scorerToken/group-code — FL-14. A golf group that
// started before group codes existed (or lost its code) makes a new one
// from its scorecard. FL-52: any group plan, not only Free. The scorer link proves the group is theirs. A new
// code replaces the old one, which stops working.
import { json, err } from '../../../../_shared.js';
import { hit, clientIp, sameOrigin } from '../../../../_rate_limit.js';
import { isEventTokenExpired } from '../../../../_tokens.js';
import { assignCode } from '../../../../_group_code.js';
import { planInfo } from '../../../../_plan_limits.js';
import { freeExpiredReply, goneOrNotFound } from '../../../../_free_retention.js';
import { loadScorer, mainLinkOnly } from '../../../../_scorer.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  const db = env.DB;
  if (!sameOrigin(request)) return err('Please use your scorecard on fairwayslive.com', 403);
  const scorer = await loadScorer(db, context.params.scorerToken, (col) => `SELECT e.id, e.org_id, e.token_policy, e.token_expires_at, e.created_at, e.date, e.status, o.group_plan
       FROM events e JOIN organizations o ON o.id = e.org_id
      WHERE e.${col} = ?`);
  const event = scorer?.event || null;
  if (scorer?.group) return mainLinkOnly();
  if (!event) return goneOrNotFound(db, { scorerToken: context.params.scorerToken }, 'Invalid scorer token');
  const freeGone = await freeExpiredReply(db, event);
  if (freeGone) return freeGone;
  if (!planInfo(event.group_plan).group) return err('Group codes are for golf groups. Your organizer signs in through Log in.', 403);
  if (isEventTokenExpired(event)) return err('This scorer link has expired.', 410);

  const limit = await hit(db, `gcode:${clientIp(request)}`, 5, 3600);
  if (!limit.allowed) return err('Too many new codes. Please wait an hour and try again.', 429);

  const code = await assignCode(db, event.org_id);
  if (!code) return err('Group codes are not switched on yet. Keep your scorecard link for now.', 503);
  return json({ ok: true, group_code: code }, 201);
}
