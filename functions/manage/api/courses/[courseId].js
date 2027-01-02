// GET   /manage/api/courses/:courseId — course + holes (par, hole handicap)
// PATCH /manage/api/courses/:courseId — edit name/city/state and hole pars /
//        hole handicaps. Body: { name?, city?, state?,
//        holes?: [{ hole_number, par, hcp_index }], par_checked?: true }
//
// Editing a course never touches events already made from it: events keep
// their own copy of the pars in event_holes.

import { strokeIndexProblems } from '../../../_setup_checks.js';
import { courseMeta } from '../orgs/[orgId]/courses.js';
import { json, err } from '../../../_shared.js';
import { isOwner } from '../../../_plan_limits.js';
import { PRIVATE } from '../../../_courses.js';

async function load(db, courseId) {
  const course = await db.prepare(
    `SELECT c.*, o.name AS org_name,
            (SELECT COUNT(*) FROM events e WHERE e.course_id = c.id) AS event_count
     FROM courses c LEFT JOIN organizations o ON o.id = c.org_id WHERE c.id = ?`
  ).bind(courseId).first();
  if (!course) return null;
  const { results: holes } = await db.prepare(
    'SELECT * FROM course_holes WHERE course_id = ? ORDER BY hole_number'
  ).bind(courseId).all();
  const parsChecked = holes.some((h) => h.par !== 4 || h.par_checked === 1);
  return { course: { ...course, pars_checked: parsChecked }, holes };
}

// Organizers share the course catalog but never see another customer's
// name or how many events they run on a course.
function forViewer(context, data) {
  const access = context.data?.access;
  if (!data || isOwner(context) || access?.orgIds?.includes(data.course.org_id)) return data;
  return { ...data, course: { ...data.course, org_id: null, org_name: null, event_count: null } };
}

export async function onRequestGet(context) {
  const data = await load(context.env.DB, context.params.courseId);
  if (!data) return err('Course not found', 404);
  return json(forViewer(context, data));
}

export async function onRequestPatch(context) {
  const db = context.env.DB;
  const { courseId } = context.params;
  const body = await context.request.json().catch(() => ({}));
  const current = await load(db, courseId);
  if (!current) return err('Course not found', 404);

  const stmts = [];
  const fields = {};
  // Organizers may fix pars on any shared course, but only the course's own
  // organization (or the owner) may rename it or move it.
  const access = context.data?.access;
  const ownsCourse = isOwner(context) || !!access?.orgIds?.includes(current.course.org_id);
  if (!ownsCourse) { delete body.name; delete body.city; delete body.state; }
  if (typeof body.name === 'string') {
    const n = body.name.trim().replace(/\s+/g, ' ');
    if (!n) return err('Course name cannot be empty');
    fields.name = n;
  }
  if (body.city !== undefined) fields.city = body.city ? String(body.city).trim() : null;
  if (body.state !== undefined) fields.state = body.state ? String(body.state).trim() : null;
  // Tee, rating, slope, map pin and source stay with the course's own
  // organization too: they change handicaps for everyone on this course.
  if (ownsCourse) Object.assign(fields, courseMeta(body));
  // A private copy stays private until it gets another name.
  if (current.course.source === PRIVATE) {
    if (fields.name && fields.name.toLowerCase() !== String(current.course.name).toLowerCase()) fields.source = fields.source || 'manual';
    else delete fields.source;
  }
  const keys = Object.keys(fields);
  if (keys.length) {
    stmts.push(db.prepare(`UPDATE courses SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`)
      .bind(...keys.map((k) => fields[k]), courseId));
  }

  if (Array.isArray(body.holes)) {
    const holeCount = current.holes.length;
    const idx = {};
    for (const h of body.holes) {
      const n = parseInt(h.hole_number);
      if (!(n >= 1 && n <= holeCount)) return err(`Hole ${h.hole_number} is not on this course`);
      const par = parseInt(h.par);
      if (!(par >= 3 && par <= 6)) return err(`Hole ${n}: par must be 3 to 6`);
      const hi = h.hcp_index === '' || h.hcp_index == null ? null : parseInt(h.hcp_index);
      if (hi != null && !(hi >= 1 && hi <= 18)) return err(`Hole ${n}: handicap must be 1 to 18`);
      idx[n] = hi;
      stmts.push(db.prepare(
        'UPDATE course_holes SET par = ?, hcp_index = ?, par_checked = ? WHERE course_id = ? AND hole_number = ?'
      ).bind(par, hi, body.par_checked === false ? 0 : 1, courseId, n));
      if (h.yardage !== undefined) {
        const y = parseInt(h.yardage);
        stmts.push(db.prepare('UPDATE course_holes SET yardage = ? WHERE course_id = ? AND hole_number = ?')
          .bind(y > 0 && y < 1000 ? y : null, courseId, n));
      }
    }
    if (Object.keys(idx).length === holeCount) {
      const problems = strokeIndexProblems(idx, holeCount);
      if (problems.length) return err(problems[0]);
    } else {
      // Part of the card (e.g. a 9-hole event on an 18-hole course): the
      // holes sent must not repeat a hole handicap among themselves.
      const seen = new Map();
      for (const [n, hi] of Object.entries(idx)) {
        if (hi == null) continue;
        if (seen.has(hi)) return err(`Holes ${seen.get(hi)} and ${n} both have hole handicap ${hi}. Each hole needs a different number.`);
        seen.set(hi, n);
      }
    }
  } else if (body.par_checked === true) {
    stmts.push(db.prepare('UPDATE course_holes SET par_checked = 1 WHERE course_id = ?').bind(courseId));
  }

  if (stmts.length) {
    try { await db.batch(stmts); }
    catch (e) {
      if (String(e?.message || '').includes('UNIQUE')) return err('Another course in this organization already has that name');
      console.error('[db]', e?.message || e);
      return err('Could not save the course. Please try again.', 500);
    }
  }
  return json(forViewer(context, await load(db, courseId)));
}
