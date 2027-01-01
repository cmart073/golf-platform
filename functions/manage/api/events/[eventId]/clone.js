// Clone an existing event into a new draft event in the same org.
// Body:
//   { slug: string, name?: string, date?: string|null,
//     course_id?: string,            // override the source's course
//     copy_sponsors?: boolean,       // default true
//     copy_teams?: boolean,          // default false (FL-18 Rematch)
//     leaderboard_visible?: boolean }
//
// Scores, tokens, and locks are never copied — only the configuration
// captured by the canonical event template. With copy_teams the teams come
// too (names, players, handicap strokes, flight, starting hole) with fresh
// access tokens; the plan's player cap still holds for organizers.

import { extractTemplate, validateTemplate, templateToCreatePayload } from '../../../../_event_template.js';
import { canUseDistributed } from '../../../../_format_registry.js';
import { newId, newToken, json, err, now, cleanSlug } from '../../../../_shared.js';
import { eventPlan, isOwner, countPlayers, featureDenyBody, playersDenyBody, checkEventLimit, checkFormat, checkPrivateGames, eventFormat, largestTeam, cloneStartingHole } from '../../../../_plan_limits.js';
import { copyEventLeague } from '../../../../_leagues.js';
import { copyPlayGroups } from '../../../../_play_groups.js';
import { openCourse } from '../../../../_courses.js';

export async function onRequestPost(context) {
  try {
    const db = context.env.DB;
    const sourceId = context.params.eventId;
    const body = await context.request.json().catch(() => ({}));

    const sourceEvent = await db.prepare('SELECT * FROM events WHERE id = ?').bind(sourceId).first();
    if (!sourceEvent) return err('Source event not found', 404);

    // FL-56: a clone or rematch is a new event for the plan's event limit.
    const limited = await checkEventLimit(context, sourceEvent.org_id, 'create');
    if (limited) return limited;

    // Private games (Jeff Martin): a clone is a new event, so only an org
    // that can use the game may copy it.
    const privateRefused = await checkPrivateGames(context, db, sourceEvent.org_id, eventFormat(sourceEvent));
    if (privateRefused) return privateRefused;

    // FL-57: a clone is a new event, so an outing format carried over from a
    // grandfathered source follows today's plan rule.
    if (!isOwner(context)) {
      const fmt = eventFormat(sourceEvent);
      if (body.copy_teams === true) {
        const { results: sized } = await db.prepare('SELECT team_name, players_json FROM teams WHERE event_id = ?').bind(sourceId).all();
        fmt.team_size = Math.max(Number(fmt.team_size) || 0, largestTeam(sized || []));
      }
      const refused = checkFormat(context, await eventPlan(db, sourceId), fmt);
      if (refused) return refused;
    }

    const { results: sponsorsRows } = await db.prepare(
      'SELECT * FROM sponsors WHERE event_id = ? ORDER BY display_order ASC',
    ).bind(sourceId).all();

    const template = extractTemplate(sourceEvent, sponsorsRows);

    // Apply caller overrides (slug, name, date, course_id) before
    // validation so the validator sees the final payload.
    const targetCourseId = body.course_id || template.course_id;
    body.slug = cleanSlug(body.slug);
    if (!body.slug) return err('slug required');

    const overridden = {
      ...template,
      name: body.name || template.name,
      course_id: targetCourseId,
    };
    const v = validateTemplate(overridden);
    if (!v.ok) return err(v.error);

    // Verify the target course exists and has enough holes defined.
    const course = await openCourse(db, sourceEvent.org_id, targetCourseId);
    if (!course) return err('course not found');
    const { results: courseHoles } = await db.prepare(
      'SELECT hole_number, par, hcp_index FROM course_holes WHERE course_id = ? AND hole_number <= ? ORDER BY hole_number',
    ).bind(targetCourseId, overridden.holes).all();
    if (courseHoles.length < overridden.holes) {
      return err(`Course only has ${courseHoles.length} holes defined, need ${overridden.holes}`);
    }

    // Rematch: bring the teams along. Checked before anything is written.
    let teamRows = [];
    if (body.copy_teams === true) {
      const { results } = await db.prepare(
        'SELECT team_name, players_json, handicap_strokes, flight, starting_hole FROM teams WHERE event_id = ? ORDER BY created_at, team_name',
      ).bind(sourceId).all();
      teamRows = results || [];
      if (!isOwner(context)) {
        const plan = await eventPlan(db, sourceId);
        if (!plan.features.rematch) return json(featureDenyBody(plan, 'rematch'), 403);
        if (plan.players != null && countPlayers(teamRows) > plan.players) {
          return json(playersDenyBody(plan), 403);
        }
      }
    }

    const payload = templateToCreatePayload(overridden, {
      slug: body.slug,
      date: body.date ?? null,
      leaderboard_visible: body.leaderboard_visible ?? template.leaderboard_visible,
    });

    if (payload.scoring_mode === 'distributed' && !canUseDistributed(payload.enabled_games)) {
      return err('Distributed scoring is not supported by the cloned formats');
    }

    const needsScorerToken = payload.scoring_mode === 'single';
    const scorerToken = needsScorerToken ? newToken(32) : null;
    const persistedEventType = needsScorerToken ? 'weekly_match' : 'tournament';

    const newEventId = newId('evt_');
    const ts = now();
    const enabledGamesJson = JSON.stringify(payload.enabled_games);
    const brandingOverridesJson = payload.branding_overrides
      ? JSON.stringify(payload.branding_overrides)
      : null;

    await db.prepare(
      `INSERT INTO events (
         id, org_id, course_id, slug, name, date, holes,
         leaderboard_visible, status, created_at,
         event_type, enabled_games_json, scorer_token,
         scoring_mode, token_policy, branding_overrides_json,
         template_source_event_id
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      newEventId, sourceEvent.org_id, payload.course_id, payload.slug, payload.name,
      payload.date, payload.holes,
      payload.leaderboard_visible ? 1 : 0,
      ts,
      persistedEventType,
      enabledGamesJson,
      scorerToken,
      payload.scoring_mode,
      payload.token_policy,
      brandingOverridesJson,
      sourceEvent.id,
    ).run();

    const stmts = courseHoles.map((ch) =>
      db.prepare(
        'INSERT INTO event_holes (id, event_id, hole_number, par, hcp_index) VALUES (?, ?, ?, ?, ?)',
      ).bind(newId('eh_'), newEventId, ch.hole_number, ch.par, ch.hcp_index ?? null),
    );

    // FL-107: strokes count in the copy the way they did in the source.
    if (Number(sourceEvent.use_handicaps) === 1) stmts.push(db.prepare('UPDATE events SET use_handicaps = 1 WHERE id = ?').bind(newEventId));

    // Sponsors only carry over on plans that include them.
    const copySponsors = body.copy_sponsors !== false
      && (isOwner(context) || (await eventPlan(db, sourceId)).features.sponsors);
    if (copySponsors) {
      for (const s of template.sponsors) {
        // A hole the new event doesn't have (18 -> 9) becomes event-wide.
        const hole = Number.isInteger(s.hole_number) && s.hole_number <= (Number(template.holes) || 18) ? s.hole_number : null;
        const plain = s.name == null && hole == null;
        stmts.push(plain
          ? db.prepare(
            'INSERT INTO sponsors (id, event_id, logo_url, display_order, link_url) VALUES (?, ?, ?, ?, ?)',
          ).bind(newId('spn_'), newEventId, s.logo_url, s.display_order ?? 0, s.link_url || null)
          // Rows that have name/hole_number exist only after migration 0022.
          : db.prepare(
            'INSERT INTO sponsors (id, event_id, logo_url, display_order, link_url, name, hole_number) VALUES (?, ?, ?, ?, ?, ?, ?)',
          ).bind(newId('spn_'), newEventId, s.logo_url, s.display_order ?? 0, s.link_url || null, s.name ?? null, hole),
        );
      }
    }

    // FL-60: on a group plan a team's own starting hole only comes along when
    // the plan would allow it: the round has play groups (copied below). The
    // new event is a normal start, so a grandfathered shotgun source drops them.
    let holePlan = null;
    let sourceHasGroups = false;
    const owner = isOwner(context);
    if (teamRows.length && !owner) {
      holePlan = await eventPlan(db, sourceId);
      if (holePlan.group && holePlan.features.play_groups) {
        try {
          sourceHasGroups = !!(await db.prepare('SELECT 1 AS x FROM play_groups WHERE event_id = ? LIMIT 1').bind(sourceId).first());
        } catch { sourceHasGroups = false; }
      }
    }
    for (const t of teamRows) {
      const kept = Number.isInteger(t.starting_hole) && t.starting_hole <= (Number(payload.holes) || 18) ? t.starting_hole : null;
      const hole = owner ? kept : cloneStartingHole(holePlan, false, null, sourceHasGroups, kept);
      stmts.push(db.prepare(
        'INSERT INTO teams (id, event_id, team_name, players_json, handicap_strokes, flight, starting_hole, access_token, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).bind(newId('tm_'), newEventId, t.team_name, t.players_json, Number(t.handicap_strokes) || 0, t.flight ?? null, hole, newToken(32), ts));
    }

    if (stmts.length > 0) await db.batch(stmts);
    // FL-51: next week's league round stays in the league.
    await copyEventLeague(db, sourceEvent, newEventId);
    // FL-50: players copied over keep their groups, with new links.
    if (teamRows.length) await copyPlayGroups(db, sourceEvent.id, newEventId);

    return json({
      id: newEventId,
      slug: payload.slug,
      name: payload.name,
      holes: payload.holes,
      status: 'draft',
      scorer_token: scorerToken,
      scoring_mode: payload.scoring_mode,
      token_policy: payload.token_policy,
      template_source_event_id: sourceEvent.id,
      sponsors_copied: copySponsors ? template.sponsors.length : 0,
      teams_copied: teamRows.length,
    }, 201);
  } catch (e) {
    const msg = String(e?.message || e || '');
    if (msg.includes('UNIQUE constraint failed: events.org_id, events.slug')) {
      return err('Event slug already exists for this organization');
    }
    if (/no such column.*scoring_mode/i.test(msg)) {
      return err('Run migration 0009 before using the clone endpoint', 500);
    }
    { console.error('[db]', msg); return err('Could not copy the event. Please try again.', 500); }
  }
}
