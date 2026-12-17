// POST /api/score/match/:scorerToken/round — round controls on the scorer
// link, for Free groups only (organization plan 'group_free'), where the
// scorer is the organizer. Any other event still answers to its organizer.
//
//   { action: 'start' }   draft → live
//   { action: 'finish' }  live → completed (locks scores; counts in season)
//   { action: 'rematch' } after a finished round: a new live round, same
//                         group, players, pars and games. Answers its links.
import { json, err, now } from '../../../../_shared.js';
import { hit, clientIp, readJson } from '../../../../_rate_limit.js';
import { isEventTokenExpired } from '../../../../_tokens.js';
import { logAudit } from '../../../../_audit.js';
import { createRound, roundLinks, todayCT } from '../../../../_free_start.js';
import { safeJsonArray } from '../../../../_game_scoring.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  const db = env.DB;
  const body = await readJson(request, 2000);
  const action = body && body.action;
  if (!['start', 'finish', 'rematch'].includes(action)) return err('Unknown action');

  const event = await db.prepare(
    `SELECT e.*, o.slug AS org_slug, o.group_plan
       FROM events e JOIN organizations o ON o.id = e.org_id
      WHERE e.scorer_token = ?`
  ).bind(context.params.scorerToken).first();
  if (!event) return err('Invalid scorer token', 404);
  if (event.group_plan !== 'group_free') return err('Your organizer starts and finishes this round.', 403);
  if (isEventTokenExpired(event)) return err('This scorer link has expired.', 410);

  const ip = clientIp(request);
  const limit = await hit(db, `round:${ip}`, 30, 600);
  if (!limit.allowed) return err('Too many changes at once. Please wait a minute and try again.', 429);

  if (action === 'start') {
    if (event.status === 'live') return json({ success: true, status: 'live' });
    if (event.status !== 'draft' || event.locked_at) return err('This round is already finished.', 409);
    await db.prepare("UPDATE events SET status = 'live' WHERE id = ? AND status = 'draft'").bind(event.id).run();
    await logAudit(db, {
      event_id: event.id, entity_type: 'event', entity_id: event.id, action: 'set_status',
      actor: 'match_scorer', before: { status: event.status }, after: { status: 'live' }, reason: 'Free group started the round',
    });
    return json({ success: true, status: 'live' });
  }

  if (action === 'finish') {
    if (event.status === 'completed') return json({ success: true, status: 'completed' });
    if (event.status !== 'live') return err('Start the round first.', 409);
    const scored = await db.prepare(
      'SELECT COUNT(*) AS n FROM hole_scores hs JOIN teams t ON t.id = hs.team_id WHERE t.event_id = ?'
    ).bind(event.id).first();
    if (!Number(scored?.n)) return err('Enter at least one hole before you finish.', 409);
    const lockedAt = now();
    await db.prepare("UPDATE events SET status = 'completed', locked_at = ? WHERE id = ? AND status = 'live'")
      .bind(lockedAt, event.id).run();
    await logAudit(db, {
      event_id: event.id, entity_type: 'event', entity_id: event.id, action: 'set_status',
      actor: 'match_scorer', before: { status: 'live' }, after: { status: 'completed', locked_at: lockedAt }, reason: 'Free group finished the round',
    });
    return json({ success: true, status: 'completed', locked_at: lockedAt });
  }

  // rematch
  if (event.status !== 'completed') return err('Finish this round first.', 409);
  // A group plays a few rounds a day at most; this also stops a stuck
  // button from making a pile of rounds.
  const today = await db.prepare(
    'SELECT COUNT(*) AS n FROM events WHERE org_id = ? AND date = ?'
  ).bind(event.org_id, todayCT()).first();
  if (Number(today?.n) >= 6) return err('That\u2019s plenty of rounds for one day. Start the next one tomorrow.', 429);
  const daily = await hit(db, `rematch:${ip}`, 12, 86400);
  if (!daily.allowed) return err('Too many new rounds from your network today.', 429);

  const { results: teams } = await db.prepare(
    'SELECT team_name, players_json FROM teams WHERE event_id = ? ORDER BY created_at, team_name'
  ).bind(event.id).all();
  const players = (teams || []).map((t) => {
    const list = safeJsonArray(t.players_json, []);
    const first = typeof list[0] === 'string' ? list[0] : list[0]?.name;
    return String(first || t.team_name).slice(0, 40);
  }).slice(0, 2);
  if (players.length !== 2) return err('This round does not have two players.', 409);

  const { results: holes } = await db.prepare(
    'SELECT hole_number, par FROM event_holes WHERE event_id = ? ORDER BY hole_number'
  ).bind(event.id).all();
  const pars = (holes || []).map((h) => h.par);
  if (pars.length !== event.holes) return err('This round is missing its pars.', 409);

  const games = safeJsonArray(event.enabled_games_json, ['match_play']);
  const round = await createRound(db, {
    orgId: event.org_id, courseId: event.course_id, players, holes: event.holes, pars, games,
  });
  return json({ ok: true, ...roundLinks(event.org_slug, round.slug, round.scorerToken) }, 201);
}
