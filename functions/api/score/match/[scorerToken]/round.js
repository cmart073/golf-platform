// POST /api/score/match/:scorerToken/round — round controls on the scorer
// link, for group plans (Free, Foursome, Crew, League), where the scorer is
// the organizer. Full-access outings still answer to their organizer.
//
//   { action: 'start' }   draft → live
//   { action: 'finish' }  live → completed (locks scores; counts in season)
//   { action: 'take_off' } FL-101: a live round nobody scored on (the wrong
//                         game, say) → completed. Nothing is deleted, it
//                         counts nowhere, and an organizer can open it again.
//   { action: 'set_time', start_time }
//                         FL-22: the group's tee time ("HH:MM" or null),
//                         only while the round is a draft.
//   { action: 'rematch', source_slug? }
//                         paid group plans only (FL-18): a new live round
//                         with the same players, pars and games as a
//                         finished round of this group (this round, or the
//                         one named by source_slug). Answers its links.
//                         Free gets 403 with upgrade: true, except while
//                         an upgrade request holds the group (FL-62):
//                         then this round only, same 2-player cap.
//   { action: 'next_day', date?, course? }
//                         Trip pass only (FL-86): the trip's next day with
//                         the same players and teams. See _trip.js.
import { json, err, now } from '../../../../_shared.js';
import { hit, clientIp, readJson } from '../../../../_rate_limit.js';
import { isEventTokenExpired } from '../../../../_tokens.js';
import { logAudit } from '../../../../_audit.js';
import { createGroupRound, rematchEntries, roundLinks, todayCT } from '../../../../_free_start.js';
import { safeJsonArray, safeJsonObj, readSkinsCarryover } from '../../../../_game_scoring.js';
import { cleanValues, cleanUnit, tallyGames } from '../../../../_settle.js';
import { isSwitching, sidesAsNames, sidesFromNames } from '../../../../_partners.js';
import { planInfo, sidesDenyBody, featureNote, playersDenyBody, countPlayers, checkFormat, checkPrivateGames, eventFormat, largestTeam, rematchAllowed, checkEventLimit } from '../../../../_plan_limits.js';
import { cleanTime } from '../../../../_dayof.js';
import { freeExpiredReply, goneOrNotFound, holdUntil } from '../../../../_free_retention.js';
import { lockedWriteReply } from '../../../../_plan_hold.js';
import { copyEventLeague } from '../../../../_leagues.js';
import { loadScorer, mainLinkOnly } from '../../../../_scorer.js';
import { copyPlayGroups } from '../../../../_play_groups.js';
import { startNextDay } from '../../../../_trip.js';
import { hasGroups, justMade, HAS_SCORE } from '../../../../_group_home.js';

// FL-21: the source round's tally values, checked again before they're copied.
function tallyOf(source, games, sided) {
  const cfg = safeJsonObj(source.bet_config_json, {});
  const kept = Object.entries(cfg.values || {}).filter(([k]) => k !== 'match_play' || tallyGames(games, sided).includes(k)); // a match has one only between sides
  const v = cleanValues(Object.fromEntries(kept), games, sided);
  const u = cleanUnit(cfg.unit);
  return v.ok && Object.keys(v.values).length ? { values: v.values, unit: u.ok ? u.unit : null } : null;
}

// A scorer link is never the owner.
const NOT_OWNER = { access: { owner: false } };

const upgradeNeeded = (message) => json({ error: message, plan_limit: true, upgrade: true }, 403);

export async function onRequestPost(context) {
  const { request, env } = context;
  const db = env.DB;
  const body = await readJson(request, 2000);
  const action = body && body.action;
  if (!['start', 'finish', 'take_off', 'rematch', 'set_time', 'next_day'].includes(action)) return err('Unknown action');

  const scorer = await loadScorer(db, context.params.scorerToken, (col) => `SELECT e.*, o.slug AS org_slug, o.group_plan
       FROM events e JOIN organizations o ON o.id = e.org_id
      WHERE e.${col} = ?`);
  const event = scorer?.event || null;
  if (scorer?.group) return mainLinkOnly();
  if (!event) return goneOrNotFound(db, { scorerToken: context.params.scorerToken }, 'Invalid scorer token');
  const freeGone = await freeExpiredReply(db, event);
  if (freeGone) return freeGone;
  // FL-70: a held group that wasn't approved is read-only.
  const lockedGone = await lockedWriteReply(db, event);
  if (lockedGone) return lockedGone;
  const plan = planInfo(event.group_plan);
  if (!plan.group) return err('Your organizer starts and finishes this round.', 403);
  if (isEventTokenExpired(event)) return err('This scorer link has expired.', 410);
  // FL-86: a trip has days, not rematches. Never an upgrade offer.
  if (action === 'rematch' && plan.trip) return err('On a Trip pass, finish the day, then start the next day from your scorecard.', 403);
  if (action === 'next_day' && !plan.trip) return err('Only a Trip pass has a next day to start.', 403);
  if (action === 'rematch' && !plan.features.rematch) {
    // FL-62: a held Free group plays its next round inside the same group.
    const held = plan.id === 'group_free' ? await holdUntil(db, event.org_id) : null;
    if (!rematchAllowed(plan, held)) return upgradeNeeded(featureNote(plan.name, 'rematch'));
    if (body.source_slug != null && body.source_slug !== event.slug) return upgradeNeeded(featureNote(plan.name, 'rematch'));
  }

  const ip = clientIp(request);
  const limit = await hit(db, `round:${ip}`, 30, 600);
  if (!limit.allowed) return err('Too many changes at once. Please wait a minute and try again.', 429);

  if (action === 'set_time') {
    const t = cleanTime(body.start_time);
    if (t === undefined) return err('Use a time like 08:10.', 400);
    if (event.status !== 'draft' || event.locked_at) return err('The round has already started.', 409);
    try {
      await db.prepare("UPDATE events SET start_time = ? WHERE id = ? AND status = 'draft'").bind(t, event.id).run();
    } catch (e) {
      if (/no such column/i.test(String(e?.message || e))) return err('Tee times aren\u2019t switched on yet.', 503);
      console.error('[db]', String(e?.message || e));
      return err('Database error. Please try again.', 500);
    }
    return json({ success: true, start_time: t });
  }

  if (action === 'start') {
    if (event.status === 'live') return json({ success: true, status: 'live' });
    if (event.status !== 'draft' || event.locked_at) return err('This round is already finished.', 409);
    // FL-86: a Trip pass is one trip; its days count as one event.
    if (plan.trip) {
      const limited = await checkEventLimit({ env, data: NOT_OWNER }, event.org_id, 'live', event.parent_event_id || event.id);
      if (limited) return limited;
    }
    await db.prepare("UPDATE events SET status = 'live' WHERE id = ? AND status = 'draft'").bind(event.id).run();
    await logAudit(db, {
      event_id: event.id, entity_type: 'event', entity_id: event.id, action: 'set_status',
      actor: 'match_scorer', before: { status: event.status }, after: { status: 'live' }, reason: 'Group started the round',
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
      actor: 'match_scorer', before: { status: 'live' }, after: { status: 'completed', locked_at: lockedAt }, reason: 'Group finished the round',
    });
    return json({ success: true, status: 'completed', locked_at: lockedAt });
  }

  if (action === 'take_off') {
    if (plan.trip) return err('A trip\u2019s day stays on until it\u2019s played.', 403);
    // One step with the score check, so a score saved right now wins.
    const lockedAt = now();
    const off = await db.prepare(
      `UPDATE events SET status = 'completed', locked_at = ? WHERE id = ? AND status = 'live'
          AND NOT ${HAS_SCORE}`
    ).bind(lockedAt, event.id).run();
    if (!Number(off?.meta?.changes)) {
      const at = await db.prepare(
        `SELECT status, ${HAS_SCORE} AS scored, EXISTS (SELECT 1 FROM teams t JOIN hole_scores hs ON hs.team_id = t.id WHERE t.event_id = events.id) AS holes FROM events WHERE id = ?`
      ).bind(event.id).first();
      // Finish needs a team score, so say how to get out of this one.
      if (at?.scored && !at.holes) return err('A player has a score on it. Enter a whole hole and finish it, or clear that score on the team\u2019s own scorecard.', 409);
      if (at?.scored) return err('This round has a score on it. Finish it from its scorecard.', 409);
      if (at?.status === 'completed') return json({ success: true, status: 'completed' });
      return err('Only a round that\u2019s on can be taken off.', 409);
    }
    await logAudit(db, {
      event_id: event.id, entity_type: 'event', entity_id: event.id, action: 'set_status',
      actor: 'match_scorer', before: { status: 'live' }, after: { status: 'completed', locked_at: lockedAt }, reason: 'Group took the round off, nothing was scored',
    });
    return json({ success: true, status: 'completed', locked_at: lockedAt });
  }

  if (action === 'next_day') {
    try {
      return await startNextDay(db, event, plan, body);
    } catch (e) {
      console.error('[next_day]', String(e?.message || e));
      return err('Could not start the next day. Please try again.', 500);
    }
  }

  // rematch: from this round, or from another finished round of the same
  // group named by source_slug (any earlier game, Chris's FAI-19 ask).
  let source = event;
  if (body.source_slug != null && body.source_slug !== event.slug) {
    const slug = String(body.source_slug);
    if (!/^[a-z0-9-]{1,80}$/.test(slug)) return err('Round not found', 404);
    source = await db.prepare('SELECT * FROM events WHERE org_id = ? AND slug = ?').bind(event.org_id, slug).first();
    if (!source) return err('Round not found', 404);
  }
  if (source.status !== 'completed') return err('Finish this round first.', 409);
  const { results: teams } = await db.prepare(
    'SELECT id, team_name, players_json, handicap_strokes FROM teams WHERE event_id = ? ORDER BY created_at, team_name'
  ).bind(source.id).all();
  const entries = rematchEntries(teams);
  if (entries.length < 1) return err('This round has no players to bring back.', 409);
  // FL-57: a rematch is a new round, so the source's format follows today's
  // plan rule (no outing presets, teams of 3+ or shotgun on group plans).
  // A scorer link is never the owner.
  const fmt = eventFormat(source);
  fmt.team_size = Math.max(Number(fmt.team_size) || 0, largestTeam(teams || []));
  const formatRefused = checkFormat({ data: NOT_OWNER }, plan, fmt);
  if (formatRefused) return formatRefused;
  // Private games (Jeff Martin) stay in the orgs that already use them.
  const privateRefused = await checkPrivateGames({ data: NOT_OWNER }, db, event.org_id, fmt);
  if (privateRefused) return privateRefused;
  // The plan's player cap holds, so a rematch can't grow a group past it.
  if (plan.players != null && countPlayers(entries.map((e) => ({ team_name: e.team_name, players_json: JSON.stringify(e.players) }))) > plan.players) {
    return json(playersDenyBody(plan), 403);
  }

  const { results: holes } = await db.prepare(
    'SELECT hole_number, par, hcp_index FROM event_holes WHERE event_id = ? ORDER BY hole_number'
  ).bind(source.id).all();
  const pars = (holes || []).map((h) => h.par);
  if (pars.length !== source.holes) return err('This round is missing its pars.', 409);

  const games = safeJsonArray(source.enabled_games_json, ['match_play']);
  // FAIR-79: the same sides, when everybody is still there and the plan has them.
  const switching = isSwitching(source);
  const sides = sidesDenyBody(plan, games, switching) ? null : sidesFromNames(sidesAsNames(source, teams || []), entries.map((e) => e.team_name), games, { switching }).sides || null;
  // A second press after a lost answer: the round just made is the one (FL-101).
  // Asked from that round's own card, nothing got lost: they want another.
  const again = await justMade(db, event.org_id, { entries, games, courseId: source.course_id, pars, ties: readSkinsCarryover(source), split: await hasGroups(db, source.id), sides, switching });
  if (again && again.id !== event.id) return json({ ok: true, existing: true, ...roundLinks(event.org_slug, again.slug, again.scorer_token) });

  // A group plays a few rounds a day at most; this also stops a stuck
  // button from making a pile of rounds.
  const today = await db.prepare(
    'SELECT COUNT(*) AS n FROM events WHERE org_id = ? AND date = ?'
  ).bind(event.org_id, todayCT()).first();
  if (Number(today?.n) >= 6) return err('That\u2019s plenty of rounds for one day. Start the next one tomorrow.', 429);
  const daily = await hit(db, `rematch:${ip}`, 12, 86400);
  if (!daily.allowed) return err('Too many new rounds from your network today.', 429);

  const round = await createGroupRound(db, {
    orgId: event.org_id, courseId: source.course_id, entries, holes: source.holes, pars, games,
    hcpIndex: (holes || []).map((h) => h.hcp_index), // FL-107: strokes stay on the same holes
    skinsCarryover: readSkinsCarryover(source), // FL-26: same tie rule as the round it copies
    sides, switching,
    tally: tallyOf(source, games, !!sides), // FL-21: same values per point
  });
  await copyEventLeague(db, source, round.eventId); // FL-51: stays in its league
  await copyPlayGroups(db, source.id, round.eventId); // FL-50: same groups, new links
  await logAudit(db, {
    event_id: round.eventId, entity_type: 'event', entity_id: round.eventId, action: 'create',
    actor: 'match_scorer', before: null, after: { rematch_of: source.id }, reason: 'Group rematch',
  });
  return json({ ok: true, ...roundLinks(event.org_slug, round.slug, round.scorerToken) }, 201);
}
