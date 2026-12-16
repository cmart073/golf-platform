// GET /api/admin/courses/catalog?q=kellogg&lat=&lng=&state=
// Name search in the course database, best match first.
import { gcaSearch, rankCandidates } from '../../../_course_data.js';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

export async function onRequestGet(context) {
  const u = new URL(context.request.url);
  const q = (u.searchParams.get('q') || '').trim();
  if (q.length < 3) return json({ configured: true, results: [] });
  const num = (k) => { const n = Number(u.searchParams.get(k)); return u.searchParams.get(k) && Number.isFinite(n) ? n : undefined; };
  try {
    const s = await gcaSearch(context.env, q);
    const results = rankCandidates(s.results, { name: q, lat: num('lat'), lng: num('lng'), state: u.searchParams.get('state') || undefined }).slice(0, 12);
    return json({ configured: s.configured, results });
  } catch (e) {
    return json({ configured: true, results: [], error: e.code || 'upstream' });
  }
}
