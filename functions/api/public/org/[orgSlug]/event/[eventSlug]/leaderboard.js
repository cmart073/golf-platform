import { computeGameResults } from '../../../../../../_game_scoring.js';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=5' },
  });
}
function err(message, status = 400) {
  return new Response(JSON.stringify({ error: message }), { status, headers: { 'Content-Type': 'application/json' } });
}

async function buildLeaderboard(context) {
  const db = context.env.DB;
  const { orgSlug, eventSlug } = context.params;

  const org = await db.prepare('SELECT id, name, slug, logo_url, brand_color FROM organizations WHERE slug = ?').bind(orgSlug).first();
  if (!org) return err('Organization not found', 404);

  // SELECT * picks up V2 columns (branding_overrides_json, scoring_mode,
  // token_*) when migration 0009 is in place; legacy DBs simply return
  // undefined for those keys.
  const event = await db.prepare(
    'SELECT * FROM events WHERE org_id = ? AND slug = ?'
  ).bind(org.id, eventSlug).first();
  if (!event) return err('Event not found', 404);

  // Resolve effective branding by overlaying event-level overrides on org
  // defaults. Both branches are safe with missing fields.
  let brandingOverrides = null;
  if (event.branding_overrides_json) {
    try {
      const parsed = JSON.parse(event.branding_overrides_json);
      if (parsed && typeof parsed === 'object') brandingOverrides = parsed;
    } catch { /* ignore malformed override JSON */ }
  }
  const branding = {
    logo_url:    brandingOverrides?.logo_url    ?? org.logo_url    ?? null,
    brand_color: brandingOverrides?.brand_color ?? org.brand_color ?? null,
    org_name:    org.name,
  };

  const { results: eventHoles } = await db.prepare(
    'SELECT hole_number, par FROM event_holes WHERE event_id = ? ORDER BY hole_number'
  ).bind(event.id).all();

  const parMap = {};
  let totalPar = 0;
  eventHoles.forEach(h => { parMap[h.hole_number] = h.par; totalPar += h.par; });

  if (!event.leaderboard_visible) {
    return json({
      event: { name: event.name, date: event.date, holes: event.holes, status: event.status, leaderboard_visible: false },
      totals: { total_par: totalPar },
      teams: [],
      hidden: true,
    });
  }

  const { results: teams } = await db.prepare(
    'SELECT id, team_name, locked_at, created_at, handicap_strokes FROM teams WHERE event_id = ? ORDER BY created_at'
  ).bind(event.id).all();

  if (teams.length === 0) {
    return json({
      event: { name: event.name, date: event.date, holes: event.holes, status: event.status, leaderboard_visible: true },
      totals: { total_par: totalPar },
      org: { name: org.name, slug: org.slug, logo_url: org.logo_url, brand_color: org.brand_color },
    branding,
      teams: [],
      hidden: false,
    });
  }

  const teamIds = teams.map(t => t.id);
  const placeholders = teamIds.map(() => '?').join(',');
  const { results: allScores } = await db.prepare(
    `SELECT team_id, hole_number, strokes, updated_at FROM hole_scores WHERE team_id IN (${placeholders}) ORDER BY updated_at DESC`
  ).bind(...teamIds).all();

  const leaderboard = teams.map(team => {
    const teamScores = allScores.filter(s => s.team_id === team.id);
    const holesCompleted = teamScores.length;
    const strokesCompleted = teamScores.reduce((sum, s) => sum + s.strokes, 0);
    const parCompleted = teamScores.reduce((sum, s) => sum + (parMap[s.hole_number] || 0), 0);
    const toPar = strokesCompleted - parCompleted;
    const projectedTotal = strokesCompleted + (totalPar - parCompleted);
    const lastUpdated = teamScores.length > 0 ? teamScores[0].updated_at : null;
    // Matching-cards (card-off) totals: last 9, 6, 3 and final hole by hole
    // number, the usual committee tie-break for outings.
    const byHole = {};
    teamScores.forEach(s => { byHole[s.hole_number] = s.strokes; });
    const lastN = (n) => {
      let sum = 0;
      for (let h = event.holes - n + 1; h <= event.holes; h++) sum += byHole[h] ?? 99;
      return sum;
    };
    const cardOff = event.holes >= 9 ? [lastN(9), lastN(6), lastN(3), lastN(1)] : [lastN(1)];

    return {
      id: team.id,
      team_name: team.team_name,
      to_par: toPar,
      projected_total: projectedTotal,
      strokes_completed: strokesCompleted,
      holes_completed: holesCompleted,
      submitted: !!team.locked_at,
      last_updated: lastUpdated,
      _card_off: cardOff,
    };
  });

  // Ties on score and holes played are broken by matching cards when both
  // teams have finished; otherwise fall back to who posted first.
  const compareCardOff = (a, b) => {
    if (a.holes_completed < event.holes || b.holes_completed < event.holes) return 0;
    for (let i = 0; i < a._card_off.length; i++) {
      if (a._card_off[i] !== b._card_off[i]) return a._card_off[i] - b._card_off[i];
    }
    return 0;
  };

  leaderboard.sort((a, b) => {
    if (a.to_par !== b.to_par) return a.to_par - b.to_par;
    if (a.holes_completed !== b.holes_completed) return b.holes_completed - a.holes_completed;
    const co = compareCardOff(a, b);
    if (co !== 0) return co;
    if (!a.last_updated) return 1;
    if (!b.last_updated) return -1;
    return a.last_updated < b.last_updated ? -1 : 1;
  });
  leaderboard.forEach(row => { delete row._card_off; });

  const { results: manualPoints } = await db.prepare(
    'SELECT team_id, hole_number, game_type, points FROM game_points WHERE event_id = ?'
  ).bind(event.id).all();

  // Fetch Jeff Martin your-hole selections (table may not exist on older DBs)
  let yourHoles = [];
  try {
    const placeholdersY = teamIds.map(() => '?').join(',');
    const { results } = await db.prepare(
      `SELECT team_id, hole_number, player_index FROM hole_your_holes WHERE team_id IN (${placeholdersY})`
    ).bind(...teamIds).all();
    yourHoles = results || [];
  } catch { /* table may not exist yet */ }

  const game_results = computeGameResults({ event, teams, scores: allScores, manualPoints, yourHoles, parByHole: parMap });

  // Strip internal-only skins keys — the public leaderboard only needs the
  // summary array. skins_detail and skins_unresolved_carry are admin-only.
  delete game_results.skins_detail;
  delete game_results.skins_unresolved_carry;

  // Parse enabled games for the client (so it can decide ranking/column layout)
  let enabledGames = ['stroke_play'];
  try {
    const parsed = JSON.parse(event.enabled_games_json || '["stroke_play"]');
    if (Array.isArray(parsed)) enabledGames = parsed;
  } catch { /* keep default */ }

  // If Jeff Martin is on, enrich each team row with jm_points so the client
  // can rank and display without recomputing.
  if (enabledGames.includes('jeff_martin') && Array.isArray(game_results.jeff_martin)) {
    const jmByTeam = {};
    game_results.jeff_martin.forEach(r => { jmByTeam[r.team_id] = r; });
    leaderboard.forEach(row => {
      const jm = jmByTeam[row.id];
      row.jm_points = jm ? jm.points : 0;
      row.jm_per_hole = jm ? jm.per_hole : [];
      row.jm_your_hole_count = jm ? jm.your_hole_count : 0;
    });
    // Re-sort by JM points desc (tiebreak: more holes scored first, then earlier updated)
    leaderboard.sort((a, b) => {
      if (b.jm_points !== a.jm_points) return b.jm_points - a.jm_points;
      if (a.holes_completed !== b.holes_completed) return b.holes_completed - a.holes_completed;
      if (!a.last_updated) return 1;
      if (!b.last_updated) return -1;
      return a.last_updated < b.last_updated ? -1 : 1;
    });
  }

  return json({
    event: { name: event.name, date: event.date, holes: event.holes, status: event.status, leaderboard_visible: true, event_type: event.event_type, enabled_games: enabledGames, show_side_games: event.leaderboard_show_side_games !== 0 },
    org: { name: org.name, slug: org.slug, logo_url: org.logo_url, brand_color: org.brand_color },
    branding,
    totals: { total_par: totalPar },
    teams: leaderboard,
    game_results,
    hidden: false,
  });
}



// Every phone on the course and every TV polls this endpoint every few
// seconds. Serve it from Cloudflare's edge cache for 5 seconds so a busy
// outing costs one D1 read per 5s per colo instead of one per viewer.
export async function onRequestGet(context) {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const cacheKey = new Request(new URL(context.request.url).toString(), { method: 'GET' });
  if (cache) {
    const hit = await cache.match(cacheKey);
    if (hit) return hit;
  }
  const res = await buildLeaderboard(context);
  if (cache && res.status === 200) {
    context.waitUntil(cache.put(cacheKey, res.clone()));
  }
  return res;
}
