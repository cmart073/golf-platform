import { normalizeGames, inferScoringMode, canUseDistributed } from '../../../../_format_registry.js';
import { getPreset } from '../../../../_game_guide.js';
import { newId, newToken, json, err, now, cleanSlug } from '../../../../_shared.js';
import { orgPlan, isOwner, checkEventLimit, checkFormat, checkPrivateGames } from '../../../../_plan_limits.js';
import { setSkinsCarryover } from '../../../../_game_scoring.js';
import { checkLeague, setEventLeague } from '../../../../_leagues.js';
import { cleanTime } from '../../../../_dayof.js';
import { openCourse } from '../../../../_courses.js';

export async function onRequestGet(context) {
  const db = context.env.DB;
  const orgId = context.params.orgId;
  const { results } = await db.prepare(
    'SELECT * FROM events WHERE org_id = ? ORDER BY created_at DESC'
  ).bind(orgId).all();
  return json(results);
}

export async function onRequestPost(context) {
  try {
    const db = context.env.DB;
    const orgId = context.params.orgId;
    const body = await context.request.json();
    const {
      name: rawName, slug: rawSlug, date, holes, course_id, leaderboard_visible,
      event_type, enabled_games,
      scoring_mode, token_policy, branding_overrides,
      format_preset, team_size, use_handicaps, start_type, balls_counted,
      skins_carryover,
    } = body;
    // FL-26: optional boolean; true or missing keeps ties carrying over.
    if (skins_carryover !== undefined && typeof skins_carryover !== 'boolean') {
      return err('skins_carryover must be true or false');
    }

    // FL-103: optional start time, "09:00".
    const startTime = cleanTime(body.start_time ?? null);
    if (startTime === undefined) return err('Use a time like 08:10');

    const name = String(rawName || '').trim().slice(0, 120);
    const slug = cleanSlug(rawSlug);
    if (!name || !slug) return err('name and slug required');
    if (holes !== 9 && holes !== 18) return err('holes must be 9 or 18');
    if (!course_id) return err('course_id required');

    // FL-56: an Outing covers one event; an ended Course Season adds none.
    const limited = await checkEventLimit(context, orgId, 'create');
    if (limited) return limited;

    const course = await openCourse(db, orgId, course_id);
    if (!course) return err('course not found');

    // FL-51: optional league for the new round (a league of this org).
    let league = null;
    if (body.season_id) {
      const checked = await checkLeague(context, orgId, body.season_id);
      if (checked.response) return checked.response;
      league = checked.id;
    }

    const { results: courseHoles } = await db.prepare(
      'SELECT hole_number, par, hcp_index FROM course_holes WHERE course_id = ? AND hole_number <= ? ORDER BY hole_number'
    ).bind(course_id, holes).all();

    if (courseHoles.length < holes) {
      return err(`Course only has ${courseHoles.length} holes defined, need ${holes}`);
    }

    const safeEventType = event_type === 'weekly_match' ? 'weekly_match' : 'tournament';
    const normalized = normalizeGames(enabled_games);
    if (normalized.error) return err(normalized.error);
    const enabledGamesJson = JSON.stringify(normalized.games);

    // V2 fields. scoring_mode is an explicit organizer choice; if omitted we
    // fall back to the V1 inference (event_type→mode) so the legacy admin
    // form keeps working unchanged.
    let resolvedScoringMode;
    if (scoring_mode === 'single' || scoring_mode === 'distributed') {
      resolvedScoringMode = scoring_mode;
    } else {
      resolvedScoringMode = safeEventType === 'weekly_match'
        ? 'single'
        : inferScoringMode(normalized.games);
    }
    if (resolvedScoringMode === 'distributed' && !canUseDistributed(normalized.games)) {
      return err('Distributed scoring is not supported by the selected formats');
    }

    const safeTokenPolicy = ['never', 'on_complete', 'fixed'].includes(token_policy)
      ? token_policy
      : 'never';

    let brandingOverridesJson = null;
    // Event branding follows the plan: groups below Crew keep the default look.
    const brandingAllowed = isOwner(context) || (await orgPlan(db, orgId)).features.branding;
    if (brandingAllowed && branding_overrides && typeof branding_overrides === 'object') {
      brandingOverridesJson = JSON.stringify(branding_overrides);
    }

    // Generate a scorer token whenever the event will use single-scorer mode.
    // Keep event_type in sync with scoring_mode so V1 read paths still work.
    const needsScorerToken = resolvedScoringMode === 'single';
    const scorerToken = needsScorerToken ? newToken(32) : null;
    const persistedEventType = needsScorerToken ? 'weekly_match' : 'tournament';

    // Guided-setup fields (migration 0013). All optional.
    const safePreset = typeof format_preset === 'string' && getPreset(format_preset) ? format_preset : null;
    const safeTeamSize = Number.isInteger(Number(team_size)) && Number(team_size) >= 1 && Number(team_size) <= 8
      ? Number(team_size) : null;
    const safeStartType = ['standard', 'shotgun', 'tee_times'].includes(start_type) ? start_type : 'standard';

    // FL-57: charity scrambles, teams of 3+ and shotgun starts need an
    // outing plan. Checked before anything is written.
    const formatRefused = checkFormat(context, await orgPlan(db, orgId), {
      format_preset: safePreset, team_size: safeTeamSize, start_type: safeStartType, games: normalized.games,
    });
    if (formatRefused) return formatRefused;
    // Private games (Jeff Martin) are Chris's alone. The raw preset counts
    // too, so a private preset can't slip in under a valid game list.
    const privateRefused = await checkPrivateGames(context, db, orgId, {
      format_preset: typeof format_preset === 'string' ? format_preset : null, games: normalized.games,
    });
    if (privateRefused) return privateRefused;

    const eventId = newId('evt_');
    const timestamp = now();

    await db.prepare(
      `INSERT INTO events (
         id, org_id, course_id, slug, name, date, holes,
         leaderboard_visible, status, created_at,
         event_type, enabled_games_json, scorer_token,
         scoring_mode, token_policy, branding_overrides_json,
         format_preset, team_size, use_handicaps, start_type, shotgun_start
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      eventId, orgId, course_id, slug, name,
      date || null, holes,
      leaderboard_visible !== undefined ? (leaderboard_visible ? 1 : 0) : 1,
      timestamp,
      persistedEventType,
      enabledGamesJson,
      scorerToken,
      resolvedScoringMode,
      safeTokenPolicy,
      brandingOverridesJson,
      safePreset,
      safeTeamSize,
      use_handicaps ? 1 : 0,
      safeStartType,
      safeStartType === 'shotgun' ? 1 : 0,
    ).run();

    // Best ball / shamble (migration 0016): set only when asked for, so
    // ordinary events never touch the column.
    const safeBalls = Number(balls_counted);
    if (Number.isInteger(safeBalls) && safeBalls >= 1 && safeBalls <= 4 && (safeTeamSize || 0) > 1) {
      await db.prepare('UPDATE events SET balls_counted = ? WHERE id = ?').bind(safeBalls, eventId).run();
    }

    if (startTime) {
      await db.prepare('UPDATE events SET start_time = ? WHERE id = ?').bind(startTime, eventId).run();
    }

    if (league) {
      const failed = await setEventLeague(db, eventId, league);
      if (failed) return failed;
    }

    if (skins_carryover === false) {
      await db.prepare('UPDATE events SET bet_config_json = ? WHERE id = ?')
        .bind(setSkinsCarryover(null, false), eventId).run();
    }

    const stmts = courseHoles.map((ch) =>
      db.prepare(
        'INSERT INTO event_holes (id, event_id, hole_number, par, hcp_index) VALUES (?, ?, ?, ?, ?)'
      ).bind(newId('eh_'), eventId, ch.hole_number, ch.par, ch.hcp_index ?? null)
    );
    await db.batch(stmts);

    return json({
      id: eventId, slug, name, holes, status: 'draft',
      scorer_token: scorerToken,
      scoring_mode: resolvedScoringMode,
      token_policy: safeTokenPolicy,
      enabled_games: normalized.games,
      format_preset: safePreset,
      start_type: safeStartType,
      skins_carryover: skins_carryover !== false,
      balls_counted: Number.isInteger(safeBalls) && safeBalls >= 1 && safeBalls <= 4 && (safeTeamSize || 0) > 1 ? safeBalls : null,
    }, 201);
  } catch (e) {
    const msg = String(e?.message || e || '');
    if (msg.includes('UNIQUE constraint failed: events.org_id, events.slug')) {
      return err('Event slug already exists for this organization');
    }
    { console.error('[db]', msg); return err('Could not create the event. Please try again.', 500); }
  }
}
