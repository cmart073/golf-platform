// GET /api/public/courses?q=name — FL-72: saved courses a Free start can
// pick so its pars are real. Searches our own courses table only (never the
// course data services, whose key and daily cap belong to the admin).
// Up to 10 results, rate limited like the other public reads.
import { json, err } from '../../_shared.js';
import { hit, clientIp } from '../../_rate_limit.js';
import { searchSavedCourses, cleanCourseQuery } from '../../_free_start.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const q = new URL(request.url).searchParams.get('q');
  if (!cleanCourseQuery(q)) return json({ courses: [] });
  const ip = clientIp(request);
  const lim = await hit(env.DB, `courses:${ip}`, 30, 600);
  if (!lim.allowed) return err('Too many searches. Try again in a few minutes.', 429);
  const courses = await searchSavedCourses(env.DB, q, 10);
  return json({ courses }, 200, { 'Cache-Control': 'no-store' });
}
