// The group's own page (FL-101), from its main scorecard link.
//   GET   the round that's on, past rounds, the season, and what "start a
//         round" is filled in with (functions/_group_home.js groupHome)
//   POST  { players, games, ... } starts the next round (startGroupRound)
import { json, err } from '../../../../_shared.js';
import { hit, clientIp, readJson, sameOrigin } from '../../../../_rate_limit.js';
import { isEventTokenExpired } from '../../../../_tokens.js';
import { planInfo } from '../../../../_plan_limits.js';
import { freeExpiredReply, goneOrNotFound } from '../../../../_free_retention.js';
import { lockedWriteReply } from '../../../../_plan_hold.js';
import { loadScorer, mainLinkOnly } from '../../../../_scorer.js';
import { groupHome, startGroupRound } from '../../../../_group_home.js';

// { db, event, org } behind the link, or the reply that says why not.
async function open(context) {
  const db = context.env.DB;
  const { scorerToken } = context.params;
  const scorer = await loadScorer(db, scorerToken, (col) => `SELECT * FROM events WHERE ${col} = ?`);
  if (scorer?.group) return mainLinkOnly();
  const event = scorer?.event;
  if (!event) return goneOrNotFound(db, { scorerToken }, 'Invalid scorer token');
  const gone = await freeExpiredReply(db, event);
  if (gone) return gone;
  const org = await db.prepare('SELECT * FROM organizations WHERE id = ?').bind(event.org_id).first();
  if (!org || !planInfo(org.group_plan).group) return err('This page is for golf groups. Your organizer runs this event.', 403);
  if (isEventTokenExpired(event)) return err('This scorer link has expired.', 410);
  return { db, event, org };
}

export async function onRequestGet(context) {
  const g = await open(context);
  if (g instanceof Response) return g;
  const { db, event, org } = g;
  return json(await groupHome(db, org, event.id), 200, { 'Cache-Control': 'private, no-store' });
}

export async function onRequestPost(context) {
  if (!sameOrigin(context.request)) return err('Please use your group page on fairwayslive.com', 403);
  const body = await readJson(context.request, 20000);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return err('Invalid request');
  const g = await open(context);
  if (g instanceof Response) return g;
  const { db, event, org } = g;
  const locked = await lockedWriteReply(db, event);
  if (locked) return locked;
  const ip = clientIp(context.request);
  const limit = await hit(db, `round:${ip}`, 30, 600);
  if (!limit.allowed) return err('Too many changes at once. Please wait a minute and try again.', 429);
  return startGroupRound(db, org, body, ip);
}
