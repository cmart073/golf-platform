// GET /api/admin/courses/scorecard?name=&city=&state=&lat=&lng=&osm_id=&source_id=
// Finds the course's scorecard (pars, hole handicaps, tees, yardage,
// rating, slope). See functions/_course_data.js for the sources.
import { findScorecard } from '../../../_course_data.js';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

export async function onRequestGet(context) {
  const u = new URL(context.request.url);
  const num = (k) => { const v = u.searchParams.get(k); const n = v == null || v === '' ? NaN : Number(v); return Number.isFinite(n) ? n : undefined; };
  const want = {
    name: (u.searchParams.get('name') || '').trim().slice(0, 120),
    city: u.searchParams.get('city') || undefined,
    state: u.searchParams.get('state') || undefined,
    lat: num('lat'), lng: num('lng'),
    osm_id: u.searchParams.get('osm_id') || undefined,
    source_id: u.searchParams.get('source_id') || undefined,
  };
  if (!want.name && !want.source_id && want.lat == null) return json({ error: 'name, source_id or lat/lng required' }, 400);
  try {
    return json(await findScorecard(context.env, want));
  } catch (e) {
    console.error('[scorecard]', e?.message || e);
    return json({ found: false, error: 'Lookup failed' }, 200);
  }
}
