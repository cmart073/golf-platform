// FAIR-79: who plays with whom, changed from the group's scorecard.
//
//   PUT { sides: [[team, team], [team, team]] }   2 v 2
//   PUT { sides: [[team], [team, team]] }         1 v 2
//   PUT { sides: [[team, team], [team, team]], switching: true }   2 v 2, the
//       partners switch; these start together
//   PUT { sides: null }                           everyone for themselves
//   -> { ok, sides, switching }
//
// Main link only, while the round is open. No score changes: the match is
// counted again from hole 1 with the new sides, on every screen. Refused while a
// press is on (it belongs to a side that would be gone), once partners who
// switch have played their first match, once somebody was taken
// off the round, and when the plan doesn't have sides for this game.
import { err } from '../../../../_shared.js';
import { hit, sameOrigin, readJson } from '../../../../_rate_limit.js';
import { isEventTokenExpired } from '../../../../_tokens.js';
import { freeExpiredReply, goneOrNotFound } from '../../../../_free_retention.js';
import { lockedWriteReply } from '../../../../_plan_hold.js';
import { loadScorer, mainLinkOnly } from '../../../../_scorer.js';
import { eventPlan } from '../../../../_plan_limits.js';
import { changeSides } from '../../../../_sides.js';

export async function onRequestPut(context) {
  const { request, env } = context;
  const db = env.DB;
  const token = context.params.scorerToken;
  if (!sameOrigin(request)) return err('Forbidden', 403);
  const limit = await hit(db, `partners:${token}`, 60, 3600);
  if (!limit.allowed) return err('Too many changes at once. Please wait a minute and try again.', 429);

  const scorer = await loadScorer(db, token, (col) => `SELECT * FROM events WHERE ${col} = ?`);
  if (scorer?.group) return mainLinkOnly();
  const event = scorer?.event || null;
  if (!event) return goneOrNotFound(db, { scorerToken: token }, 'Invalid scorer token');
  const freeGone = await freeExpiredReply(db, event);
  if (freeGone) return freeGone;
  const lockedGone = await lockedWriteReply(db, event);
  if (lockedGone) return lockedGone;
  if (isEventTokenExpired(event)) return err('This scorer link has expired.', 410);
  const body = await readJson(request, 4000);
  return changeSides(db, event, body, { actor: 'match_scorer', plan: await eventPlan(db, event.id) });
}
