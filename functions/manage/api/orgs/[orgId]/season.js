// Season standings settings for one organization.
//   GET   ?season=<id|all>  → settings, seasons, every completed round, and
//                             the standings for the chosen season.
//   PATCH { season_tracking, aliases }  → turn tracking on/off, merge names.
//   POST  { name, starts_on, ends_on, ... } → add a season.
import { newId, now, replyWith } from '../../../../_shared.js';
import { cleanKey, idFor, isTaken } from '../../../../_once.js';
import {
  loadCompletedRounds, seasonView, parseAliases, availableGames, pickGame,
  roundDate, STANDINGS_GAMES, describeRule, cleanSeason, GROUP_PLANS, defaultSeason,
  countsIn, leagueIds, isLeague,
} from '../../../../_season.js';
import { leaguesReady, leagueFlagStatements, LEAGUES_OFF } from '../../../../_leagues.js';
import { orgPlan, planInfo, seasonPlanCheck, loadPlanTerms, isOwner } from '../../../../_plan_limits.js';
import { FREE_PLAN, freeWouldTake, keepSupported } from '../../../../_free_retention.js';
import { cleanDate, defaultSeasonEnd, seasonState } from '../../../../_pricing.js';

const { json, err } = replyWith({ 'Cache-Control': 'no-store' });

// The default for a new season lives in _season.js (shared with the free
// self-serve start); re-exported here for anything that imported it.
export { defaultSeason };

async function loadOrg(db, orgId) {
  return db.prepare('SELECT id, slug, name, season_tracking, group_plan, player_aliases_json FROM organizations WHERE id = ?').bind(orgId).first();
}

async function listSeasons(db, orgId) {
  const { results } = await db.prepare('SELECT * FROM seasons WHERE org_id = ? ORDER BY COALESCE(starts_on, created_at) DESC').bind(orgId).all();
  return results || [];
}

export async function onRequestGet(context) {
  const db = context.env.DB;
  const orgId = context.params.orgId;
  const org = await loadOrg(db, orgId);
  if (!org) return err('Organization not found', 404);

  const seasons = await listSeasons(db, orgId);
  const aliases = parseAliases(org.player_aliases_json);
  const bundles = await loadCompletedRounds(db, orgId, aliases);

  const wanted = new URL(context.request.url).searchParams.get('season');
  const first = seasons.find(s => !isLeague(s)) || seasons[0] || null;
  const season = wanted === 'all' ? null : (seasons.find(s => s.id === wanted) || first);
  const leagues = leagueIds(seasons);
  const view = seasonView(bundles, season || {}, { leagueIds: leagues });

  const rounds = bundles.map(b => {
    const avail = availableGames(b.results);
    const date = roundDate(b.event);
    return {
      event_id: b.event.id,
      name: b.event.name,
      date,
      counts: Number(b.event.season_counts ?? 1) !== 0,
      weight: Number(b.event.season_weight ?? 1) || 1,
      standings_game: b.event.standings_game || null,
      auto_game: pickGame(null, b.results),
      games: avail.map(g => ({ id: g, label: STANDINGS_GAMES[g].label })),
      teams: b.teams.length,
      season_id: b.event.season_id || null,
      in_season: season ? countsIn({ ...b.event, season_counts: 1 }, season, leagues) : true,
    };
  }).reverse();

  const terms = await loadPlanTerms(db, orgId);
  return json({
    org: { id: org.id, slug: org.slug, name: org.name },
    plan_ends_on: terms.plan_ends_on,
    plan_founding: terms.plan_founding,
    season_state: seasonState(terms.plan_ends_on),
    season_tracking: Number(org.season_tracking) === 1,
    plan: planInfo(org.group_plan),
    plans: isOwner(context) ? Object.values(GROUP_PLANS) : undefined,
    aliases_raw: org.player_aliases_json || '{}',
    seasons,
    season: season ? { ...season, rule: describeRule(season) } : null,
    rounds,
    standings: view.standings.map(({ history, rivals, partners, ...p }) => p),
  });
}

export async function onRequestPatch(context) {
  const db = context.env.DB;
  const orgId = context.params.orgId;
  const org = await loadOrg(db, orgId);
  if (!org) return err('Organization not found', 404);
  const body = await context.request.json().catch(() => ({}));

  // FL-115: from a paid plan to Free, its saved rounds go in the end. The owner
  // is told what, and says yes to it, before anything here is saved.
  const toFree = body.group_plan === FREE_PLAN && org.group_plan !== FREE_PLAN && isOwner(context);
  if (toFree) {
    if (!(await keepSupported(db))) return err('A group can\u2019t be set to Free yet. Nothing was changed.', 503);
    const goes = await freeWouldTake(db, orgId);
    if (goes && body.confirm_free !== true) return json({ error: 'On Free, this group\u2019s saved rounds are deleted in the end. Nothing was changed. Reload the page and pick Free again to see what goes.', free_check: { name: org.name, ...goes } }, 409);
  }

  if (body.aliases !== undefined) {
    // Accept { from: to } or "from = to" lines.
    let map = {};
    if (typeof body.aliases === 'string') {
      body.aliases.split('\n').forEach(line => {
        const [from, to] = line.split('=').map(s => (s || '').trim());
        if (from && to) map[from] = to;
      });
    } else if (body.aliases && typeof body.aliases === 'object') {
      map = body.aliases;
    } else return err('aliases must be text or an object');
    const clean = {};
    for (const [from, to] of Object.entries(map)) {
      const f = String(from).trim().slice(0, 80), t = String(to).trim().slice(0, 80);
      if (f && t && f.toLowerCase() !== t.toLowerCase()) clean[f] = t;
    }
    await db.prepare('UPDATE organizations SET player_aliases_json = ? WHERE id = ?').bind(JSON.stringify(clean), orgId).run();
  }

  const owner = isOwner(context);
  // FL-56: the season end date and founding flag are the owner's, like the plan.
  let endsOn;
  if (body.plan_ends_on !== undefined || body.plan_founding !== undefined) {
    if (!owner) return err('Only Fairways Live can change the plan', 403);
    if (body.plan_ends_on !== undefined) {
      endsOn = body.plan_ends_on === null || body.plan_ends_on === '' ? null : cleanDate(body.plan_ends_on);
      if (endsOn === null && body.plan_ends_on !== null && body.plan_ends_on !== '') return err('Season end must be a date like 2027-10-31');
    }
    if (body.plan_founding !== undefined && typeof body.plan_founding !== 'boolean') return err('plan_founding must be true or false');
  }

  if (body.group_plan !== undefined) {
    if (!owner) return err('Only Fairways Live can change the plan', 403);
    if (!GROUP_PLANS[body.group_plan]) return err('Unknown plan');
    // FL-56: a Course Season needs an end date; give it Oct 31 when none is set.
    if (body.group_plan === 'course_season' && endsOn === undefined) {
      const terms = await loadPlanTerms(db, orgId);
      if (terms.ready && !terms.plan_ends_on) endsOn = defaultSeasonEnd();
    }
    // FL-115: the day it moved to Free; saving Free again doesn't move it, and a
    // paid plan empties it.
    const since = await keepSupported(db) ? `, free_since = CASE WHEN ?1 != '${FREE_PLAN}' THEN NULL WHEN group_plan = '${FREE_PLAN}' THEN free_since ELSE ?3 END` : '';
    await db.prepare(`UPDATE organizations SET group_plan = ?1${since} WHERE id = ?2`).bind(body.group_plan, orgId, ...(since ? [now()] : [])).run();
  }

  if (endsOn !== undefined || body.plan_founding !== undefined) {
    try {
      if (endsOn !== undefined) {
        await db.prepare('UPDATE organizations SET plan_ends_on = ? WHERE id = ?').bind(endsOn, orgId).run();
      }
      if (body.plan_founding !== undefined) {
        await db.prepare('UPDATE organizations SET plan_founding = ? WHERE id = ?').bind(body.plan_founding ? 1 : 0, orgId).run();
      }
    } catch (e) {
      if (!/no such column|has no column/i.test(String(e?.message || e))) throw e;
      // Asked for directly before the migration: say so. Picking Course
      // Season before the migration still saves the plan.
      if (body.plan_ends_on !== undefined || body.plan_founding !== undefined) {
        return err('Season dates are not switched on yet.', 503);
      }
    }
  }

  if (body.season_tracking !== undefined) {
    const on = body.season_tracking ? 1 : 0;
    await db.prepare('UPDATE organizations SET season_tracking = ? WHERE id = ?').bind(on, orgId).run();
    if (on) {
      const existing = await db.prepare('SELECT COUNT(*) AS n FROM seasons WHERE org_id = ?').bind(orgId).first();
      if (!existing?.n) {
        const d = defaultSeason();
        await db.prepare('INSERT INTO seasons (id, org_id, name, starts_on, ends_on) VALUES (?, ?, ?, ?, ?)')
          .bind(newId('sea_'), orgId, d.name, d.starts_on, d.ends_on).run();
      }
    }
  }
  return json({ success: true });
}

export async function onRequestPost(context) {
  const db = context.env.DB;
  const orgId = context.params.orgId;
  const org = await loadOrg(db, orgId);
  if (!org) return err('Organization not found', 404);
  const body = await context.request.json().catch(() => ({}));
  // FL-106: the same press again (functions/_once.js) gets the season it made.
  const sent = cleanKey(body?.once);
  const id = sent ? await idFor('sea_', `${orgId} ${sent}`) : newId('sea_');
  const there = sent && await madeBefore(db, orgId, id);
  if (there) return json(there);
  const s = cleanSeason({ ...defaultSeason(), ...body });
  if (s.error) return err(s.error);
  const locked = await seasonPlanCheck(context, await orgPlan(db, orgId), s, null);
  if (locked) return locked;
  if (s.picked_only && !(await leaguesReady(db))) return err(LEAGUES_OFF, 503);
  const stmts = [db.prepare(
    'INSERT INTO seasons (id, org_id, name, starts_on, ends_on, points_mode, points_table_json, show_up_points, best_rounds, is_public) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(id, orgId, s.name, s.starts_on, s.ends_on, s.points_mode, s.points_table_json, s.show_up_points, s.best_rounds, s.is_public)];
  if (s.picked_only) stmts.push(...leagueFlagStatements(db, orgId, id, true));
  try {
    await db.batch(stmts);
  } catch (e) {
    const twice = isTaken(e) && await madeBefore(db, orgId, id); // both presses got here at once
    if (twice) return json(twice);
    throw e;
  }
  return json({ id, ...s }, 201);
}

async function madeBefore(db, orgId, id) {
  const row = await db.prepare('SELECT * FROM seasons WHERE id = ? AND org_id = ?').bind(id, orgId).first();
  return row && { ...row, existing: true };
}
