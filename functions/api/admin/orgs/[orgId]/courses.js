import { findMatchingCourse, strokeIndexProblems } from '../../../../_setup_checks.js';

function newId(prefix = '') { return prefix + crypto.randomUUID().replace(/-/g, '').slice(0, 20); }
function json(data, status = 200) { return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } }); }
function err(message, status = 400) { return json({ error: message }, status); }
function now() { return new Date().toISOString(); }

// Where the scorecard came from and which tee it is (all optional).
export function courseMeta(body) {
  const m = {};
  if (body.source === 'gca' || body.source === 'osm' || body.source === 'manual') m.source = body.source;
  if (body.source_id && /^[0-9a-z]{4,12}$/i.test(String(body.source_id))) m.source_id = String(body.source_id).toLowerCase();
  if (body.tee_name) m.tee_name = String(body.tee_name).slice(0, 40);
  const cr = Number(body.course_rating); if (body.course_rating != null && cr > 20 && cr < 90) m.course_rating = cr;
  const sr = parseInt(body.slope_rating); if (sr >= 55 && sr <= 155) m.slope_rating = sr;
  const lat = Number(body.lat), lng = Number(body.lng);
  if (body.lat != null && body.lng != null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) { m.lat = lat; m.lng = lng; }
  return m;
}

export async function onRequestGet(context) {
  const db = context.env.DB;
  // Return all courses across all organizations — courses are shared globally.
  // Includes the owner org's name/slug so the UI can show provenance.
  const { results } = await db.prepare(
    `SELECT c.*, o.name AS org_name, o.slug AS org_slug
     FROM courses c
     LEFT JOIN organizations o ON o.id = c.org_id
     ORDER BY c.name`
  ).all();
  // Organizers share the course catalog, but never see which other
  // customers added a course.
  const access = context.data?.access;
  if (access && !access.owner) {
    return json(results.map((c) => (access.orgIds.includes(c.org_id)
      ? c
      : { ...c, org_id: null, org_name: null, org_slug: null })));
  }
  return json(results);
}

export async function onRequestPost(context) {
  const db = context.env.DB;
  const orgId = context.params.orgId;
  const body = await context.request.json().catch(() => ({}));
  const { name, city, state, pars, holes, hcp_index, par_checked, yardage } = body;
  const meta = courseMeta(body);

  if (!name || !String(name).trim()) return err('name required');
  const cleanName = String(name).trim().replace(/\s+/g, ' ');

  // Reuse an existing course for the same place instead of making a
  // duplicate (the old flow left "WeaverRidge", "WeaverRidge " and
  // "WeaverRidge Golf Club" side by side). Courses are shared across orgs.
  // Pass force_new: true to skip this (e.g. two real courses share a name).
  if (!body.force_new) {
    const { results: existing } = await db.prepare(
      `SELECT c.id, c.name, c.city, c.state, c.org_id,
              (SELECT COUNT(*) FROM events e WHERE e.course_id = c.id) AS event_count,
              (SELECT CASE WHEN SUM(CASE WHEN h.par <> 4 THEN 1 ELSE 0 END) > 0
                            OR MAX(COALESCE(h.par_checked, 0)) = 1 THEN 1 ELSE 0 END
                 FROM course_holes h WHERE h.course_id = c.id) AS pars_checked,
              (SELECT COUNT(*) FROM course_holes h WHERE h.course_id = c.id) AS hole_count
       FROM courses c`
    ).all();
    const match = findMatchingCourse(existing, { name: cleanName, city });
    const wantHoles = holes === 9 ? 9 : 18;
    if (match && match.hole_count >= wantHoles) {
      return json({
        id: match.id, name: match.name, city: match.city, state: match.state,
        holes: match.hole_count, reused: true, pars_checked: !!match.pars_checked,
      }, 200);
    }
  }

  // Pars are optional. When omitted every hole defaults to par 4 and the
  // wizard asks the organizer to check them before launch.
  const holeCount = holes === 9 ? 9 : 18;
  const parsByHole = {};
  const idxByHole = {};
  for (let h = 1; h <= holeCount; h++) {
    const supplied = pars ? parseInt(pars[String(h)] ?? pars[h]) : null;
    if (supplied) {
      if (supplied < 3 || supplied > 6) return err(`Invalid par for hole ${h}: must be 3-6`);
      parsByHole[h] = supplied;
    } else {
      parsByHole[h] = 4;
    }
    const idx = hcp_index ? parseInt(hcp_index[String(h)] ?? hcp_index[h]) : null;
    idxByHole[h] = Number.isInteger(idx) && idx >= 1 && idx <= 18 ? idx : null;
  }
  const idxProblems = strokeIndexProblems(idxByHole, holeCount);
  if (hcp_index && idxProblems.length) {
    // Data from a lookup service with a bad handicap row: keep the pars
    // and leave the hole handicaps for the organizer.
    if (meta.source) for (let h = 1; h <= holeCount; h++) idxByHole[h] = null;
    else return err(idxProblems[0]);
  }
  const yardsByHole = {};
  for (let h = 1; h <= holeCount; h++) {
    const y = yardage ? parseInt(yardage[String(h)] ?? yardage[h]) : null;
    yardsByHole[h] = y > 0 && y < 1000 ? y : null;
  }

  const courseId = newId('crs_');
  const timestamp = now();
  const checked = par_checked ? 1 : 0;

  try {
    await db.prepare(
      'INSERT INTO courses (id, org_id, name, city, state, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).bind(courseId, orgId, cleanName, city || null, state || null, timestamp).run();
    if (Object.keys(meta).length) {
      const keys = Object.keys(meta);
      await db.prepare(`UPDATE courses SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`)
        .bind(...keys.map((k) => meta[k]), courseId).run();
    }
  } catch (e) {
    if (String(e?.message || '').includes('UNIQUE')) return err('This organization already has a course with that name');
    console.error('[db]', e?.message || e);
    return err('Could not add the course. Please try again.', 500);
  }

  const stmts = [];
  for (let h = 1; h <= holeCount; h++) {
    stmts.push(
      db.prepare(
        'INSERT INTO course_holes (id, course_id, hole_number, par, hcp_index, par_checked, yardage) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).bind(newId('ch_'), courseId, h, parsByHole[h], idxByHole[h], checked, yardsByHole[h])
    );
  }
  await db.batch(stmts);

  return json({
    id: courseId, name: cleanName, city, state,
    holes: holeCount,
    pars_default: !pars,
    source: meta.source || null,
    pars_checked: checked === 1 || Object.values(parsByHole).some((p) => p !== 4),
    reused: false,
  }, 201);
}
