// Course scorecard lookup: finds a course's pars, hole handicaps, tees,
// yardages, rating and slope so the organizer never has to type a card.
//
// Sources, in order:
//   1. GolfCourseAPI (api.golfcourseapi.com). Needs an API key, kept on
//      the server only: env.GOLF_COURSE_API_KEY, or the key saved in the
//      admin (app_settings.golfcourseapi_key). Free plan: 35 calls a day,
//      so every answer is cached in D1 (course_data_cache) and reused,
//      and we stop at GCA_DAILY_CAP (default 30) calls a day.
//   2. OpenStreetMap golf=hole ways near the course (free, no key). Many
//      courses have no hole data there, but some do.
// When nothing is found the wizard keeps the editable card, so the
// organizer can still type the pars.
//
// Terms (golfcourseapi.com/terms, read 2026-12-16): caching data from
// ordinary use is allowed; bulk crawling and sharing the data with other
// apps are not; the key must stay server-side.

const GCA_BASE = 'https://api.golfcourseapi.com/v1';
const DETAIL_TTL_DAYS = 120;
const SEARCH_TTL_DAYS = 30;
const MISS_TTL_DAYS = 3;

export const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

// ── Small helpers (pure, tested) ─────────────────────────────

export function normName(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/['\u2019]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\b(the|golf|course|club|links|gc|cc|g c|country|municipal|muni|and)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// 0..1 overlap of the meaningful words in two names.
export function nameScore(a, b) {
  const wa = new Set(normName(a).split(' ').filter(Boolean));
  const wb = new Set(normName(b).split(' ').filter(Boolean));
  if (!wa.size || !wb.size) return 0;
  let both = 0;
  for (const w of wa) if (wb.has(w)) both++;
  return both / Math.max(wa.size, wb.size);
}

export function distanceKm(a, b) {
  if (a?.lat == null || a?.lng == null || b?.lat == null || b?.lng == null) return null;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(s));
}

// Rank search hits for the course the organizer picked: name match first,
// then distance, then city/state. Returns hits with a `score`.
export function rankCandidates(hits, want) {
  return (hits || []).map((h) => {
    const nm = Math.max(nameScore(h.course_name, want.name), nameScore(h.club_name, want.name),
      nameScore(`${h.club_name} ${h.course_name}`, want.name));
    const d = distanceKm({ lat: h.lat, lng: h.lng }, { lat: want.lat, lng: want.lng });
    let score = nm;
    if (d != null) score += d < 3 ? 0.6 : d < 15 ? 0.35 : d < 60 ? 0.1 : -0.4;
    if (want.state && h.state && String(want.state).toLowerCase() === String(h.state).toLowerCase()) score += 0.15;
    if (want.city && h.city && normName(want.city) === normName(h.city)) score += 0.15;
    return { ...h, distance_km: d == null ? null : Number(d.toFixed(2)), score: Number(score.toFixed(3)) };
  }).sort((a, b) => b.score - a.score);
}

// GolfCourseAPI search result → our summary shape.
export function gcaSummary(c) {
  const loc = c.location || {};
  return {
    source: 'gca',
    source_id: c.id,
    club_name: c.club_name || '',
    course_name: c.course_name || c.club_name || '',
    name: displayName(c.club_name, c.course_name),
    city: loc.city || null,
    state: loc.state || null,
    country: loc.country || null,
    lat: loc.latitude ?? null,
    lng: loc.longitude ?? null,
  };
}

export function displayName(club, course) {
  const a = String(club || '').trim();
  const b = String(course || '').trim();
  if (!a) return b;
  if (!b || normName(a) === normName(b) || normName(a).includes(normName(b))) return a;
  if (normName(b).includes(normName(a))) return b;
  return `${a} – ${b}`;
}

// GolfCourseAPI course detail → our scorecard shape: one entry per tee,
// with pars, hole handicaps and yardages by hole number.
export function gcaScorecard(c) {
  const sum = gcaSummary(c);
  const tees = [];
  for (const gender of ['male', 'female']) {
    for (const t of (c.tees?.[gender] || [])) {
      const holes = Array.isArray(t.holes) ? t.holes : [];
      if (!holes.length) continue;
      const pars = {}; const hcp = {}; const yards = {};
      holes.forEach((h, i) => {
        const n = i + 1;
        if (Number.isInteger(h.par) && h.par >= 3 && h.par <= 6) pars[n] = h.par;
        if (Number.isInteger(h.handicap) && h.handicap >= 1 && h.handicap <= 18) hcp[n] = h.handicap;
        if (Number.isFinite(h.yardage) && h.yardage > 0) yards[n] = h.yardage;
      });
      tees.push({
        key: `${gender}:${t.tee_name || tees.length}`,
        tee_name: t.tee_name || 'Tee',
        gender,
        holes: holes.length,
        par_total: t.par_total ?? Object.values(pars).reduce((a, b) => a + b, 0),
        total_yards: t.total_yards ?? null,
        course_rating: t.course_rating ?? null,
        slope_rating: t.slope_rating ?? null,
        pars, hcp, yards,
      });
    }
  }
  return { ...sum, scorecard_url: c.scorecard_url || null, tees };
}

// The tee most groups play: a men's tee with every par, near 6,300 yards.
export function defaultTee(tees) {
  const full = (tees || []).filter((t) => Object.keys(t.pars).length >= Math.min(t.holes, 18) && t.holes >= 9);
  const pool = full.filter((t) => t.gender === 'male').length ? full.filter((t) => t.gender === 'male') : full;
  if (!pool.length) return null;
  return pool.slice().sort((a, b) => Math.abs((a.total_yards || 6300) - 6300) - Math.abs((b.total_yards || 6300) - 6300))[0];
}

// OSM golf=hole ways → pars and hole handicaps by hole number.
export function osmHoles(elements) {
  const pars = {}; const hcp = {};
  for (const el of elements || []) {
    const t = el.tags || {};
    if (t.golf !== 'hole') continue;
    const n = parseInt(t.ref);
    if (!(n >= 1 && n <= 18)) continue;
    const par = parseInt(t.par);
    if (par >= 3 && par <= 6) pars[n] = par;
    const hi = parseInt(t.handicap);
    if (hi >= 1 && hi <= 18) hcp[n] = hi;
  }
  const count = Object.keys(pars).length;
  if (count < 9) return null;
  // Drop hole handicaps unless every hole has a different one.
  const vals = Object.values(hcp);
  const hcpOk = vals.length === count && new Set(vals).size === vals.length;
  return { pars, hcp: hcpOk ? hcp : {}, holes: count >= 18 ? 18 : 9 };
}

// ── Cache in D1 ───────────────────────────────────────────────

async function cacheGet(db, key) {
  try {
    const row = await db.prepare('SELECT body, expires_at FROM course_data_cache WHERE key = ?').bind(key).first();
    if (!row || row.expires_at < new Date().toISOString()) return undefined;
    return JSON.parse(row.body);
  } catch { return undefined; }
}

async function cachePut(db, key, value, days) {
  try {
    const exp = new Date(Date.now() + days * 864e5).toISOString();
    await db.prepare(
      `INSERT INTO course_data_cache (key, body, fetched_at, expires_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET body = excluded.body, fetched_at = excluded.fetched_at, expires_at = excluded.expires_at`
    ).bind(key, JSON.stringify(value), new Date().toISOString(), exp).run();
  } catch (e) { console.error('[course-cache]', e?.message || e); }
}

// ── GolfCourseAPI ─────────────────────────────────────────────

export async function getApiKey(env) {
  if (env.GOLF_COURSE_API_KEY) return env.GOLF_COURSE_API_KEY;
  try {
    const row = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'golfcourseapi_key'").first();
    return row?.value || null;
  } catch { return null; }
}

// Daily budget for GolfCourseAPI calls, so a busy setup day can't run
// past the free plan. The free plan can't bill (no card on file); past
// its limit it answers 429. We stop a little before that, and after a
// 429 we stop until the next UTC day, then fall back to OpenStreetMap.
// The count lives in course_data_cache under gca:quota:YYYY-MM-DD.
export const GCA_DAILY_CAP_DEFAULT = 30;
export function gcaDailyCap(env) {
  const n = parseInt(env?.GCA_DAILY_CAP, 10);
  return n > 0 ? n : GCA_DAILY_CAP_DEFAULT;
}
const quotaKey = () => `gca:quota:${new Date().toISOString().slice(0, 10)}`;

async function quotaUsed(db) {
  try {
    const row = await db.prepare('SELECT body FROM course_data_cache WHERE key = ?').bind(quotaKey()).first();
    return row ? Number(JSON.parse(row.body)) || 0 : 0;
  } catch { return 0; }
}

function quotaSet(db, n) { return cachePut(db, quotaKey(), n, 2); }

async function gcaGet(env, key, path) {
  const cap = gcaDailyCap(env);
  const used = await quotaUsed(env.DB);
  if (used >= cap) throw Object.assign(new Error('Course lookups are used up for today.'), { code: 'rate_limited' });
  await quotaSet(env.DB, used + 1);
  const res = await fetch(GCA_BASE + path, {
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
  });
  if (res.status === 401) throw Object.assign(new Error('The course data key was refused.'), { code: 'bad_key' });
  if (res.status === 429) {
    await quotaSet(env.DB, Math.max(cap, used + 1));
    throw Object.assign(new Error('The course data service hit its daily limit.'), { code: 'rate_limited' });
  }
  if (!res.ok) throw Object.assign(new Error(`Course data service error ${res.status}`), { code: 'upstream' });
  return res.json();
}

export async function gcaSearch(env, query) {
  const q = String(query || '').trim().slice(0, 80);
  if (q.length < 3) return { configured: true, results: [] };
  const key = await getApiKey(env);
  if (!key) return { configured: false, results: [] };
  const ck = `gca:s:${q.toLowerCase()}`;
  const hit = await cacheGet(env.DB, ck);
  if (hit) return { configured: true, results: hit, cached: true };
  const j = await gcaGet(env, key, `/search?search_query=${encodeURIComponent(q)}`);
  const results = (j.courses || []).map(gcaSummary).slice(0, 25);
  await cachePut(env.DB, ck, results, results.length ? SEARCH_TTL_DAYS : MISS_TTL_DAYS);
  return { configured: true, results };
}

export async function gcaCourse(env, id) {
  if (!/^[0-9a-z]{4,12}$/i.test(String(id || ''))) throw Object.assign(new Error('Bad course id'), { code: 'bad_id' });
  const key = await getApiKey(env);
  if (!key) return null;
  const ck = `gca:c:${String(id).toLowerCase()}`;
  const hit = await cacheGet(env.DB, ck);
  if (hit) return hit;
  const j = await gcaGet(env, key, `/courses/${encodeURIComponent(id)}`);
  const card = gcaScorecard(j.course || j);
  await cachePut(env.DB, ck, card, DETAIL_TTL_DAYS);
  return card;
}

// ── OpenStreetMap ─────────────────────────────────────────────

export async function osmScorecard(env, { osm_id, lat, lng }) {
  let scope;
  const m = /^(way|relation)\/(\d+)$/.exec(String(osm_id || ''));
  if (m) scope = `${m[1]}(${m[2]});map_to_area->.a;way["golf"="hole"](area.a);`;
  else if (Number.isFinite(lat) && Number.isFinite(lng)) scope = `way["golf"="hole"](around:1200,${lat},${lng});`;
  else return null;
  const ck = `osm:h:${osm_id || `${Number(lat).toFixed(4)},${Number(lng).toFixed(4)}`}`;
  const hit = await cacheGet(env.DB, ck);
  if (hit !== undefined) return hit;
  const query = `[out:json][timeout:20];(${scope});out tags;`;
  for (const url of OVERPASS_MIRRORS) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'fairways-live/1.0 (https://fairwayslive.com)' },
        body: 'data=' + encodeURIComponent(query),
      });
      if (!res.ok) continue;
      const text = await res.text();
      if (!text.trim().startsWith('{')) continue; // mirror error page
      const card = osmHoles(JSON.parse(text).elements);
      await cachePut(env.DB, ck, card, card ? DETAIL_TTL_DAYS : MISS_TTL_DAYS);
      return card;
    } catch { /* next mirror */ }
  }
  return null;
}

// ── One call for the wizard ───────────────────────────────────
// want: { name, city, state, lat, lng, osm_id, source_id }
// Returns { found, source, configured, match, candidates, tees, default_tee }
export async function findScorecard(env, want) {
  const out = { found: false, configured: true, candidates: [] };
  let gcaError = null;
  try {
    let id = want.source_id || null;
    if (!id && want.name) {
      const s = await gcaSearch(env, normName(want.name) || want.name);
      out.configured = s.configured;
      let ranked = rankCandidates(s.results, want);
      if (s.configured && !ranked.length) {
        // A second, wider search on the first word helps names like
        // "Kellogg GC" vs "Kellogg Golf Course - 18 Hole".
        const first = normName(want.name).split(' ')[0];
        if (first && first.length >= 4 && first !== normName(want.name)) {
          ranked = rankCandidates((await gcaSearch(env, first)).results, want);
        }
      }
      out.candidates = ranked.slice(0, 8).map(({ score, ...c }) => ({ ...c, score }));
      const best = ranked[0];
      const second = ranked[1];
      // Only take it on its own when it is a clear match.
      if (best && best.score >= 0.75 && (!second || best.score - second.score >= 0.15 || best.score >= 1.3)) id = best.source_id;
    }
    if (id) {
      const card = await gcaCourse(env, id);
      if (card && card.tees.length) {
        const tee = defaultTee(card.tees);
        if (tee) {
          return { ...out, found: true, source: 'gca', match: { ...card, tees: undefined }, tees: card.tees, default_tee: tee.key };
        }
      }
    }
  } catch (e) {
    gcaError = e.code || 'upstream';
    console.error('[course-data]', e?.message || e);
  }
  try {
    const osm = await osmScorecard(env, want);
    if (osm) {
      const tee = { key: 'osm', tee_name: 'Map data', gender: 'male', holes: osm.holes, pars: osm.pars, hcp: osm.hcp, yards: {},
        par_total: Object.values(osm.pars).reduce((a, b) => a + b, 0), total_yards: null, course_rating: null, slope_rating: null };
      return { ...out, found: true, source: 'osm', match: { name: want.name }, tees: [tee], default_tee: 'osm', gca_error: gcaError };
    }
  } catch (e) { console.error('[course-data osm]', e?.message || e); }
  return { ...out, gca_error: gcaError };
}
