// FL-109: organizers share one list of courses, but a Free group's course stays
// its own: the name is whatever the group typed, and it goes when the group does.
// An organization that already played on one keeps seeing it.
//
// A course whose group is gone lives on as a private copy with that organization
// (_free_retention.js): courses.source is PRIVATE then. It's theirs alone, and in
// no public search, until they give it a name of their own.
export const PRIVATE = 'free';
export const NOT_PRIVATE = `COALESCE(c.source, '') <> '${PRIVATE}'`;

// SQL: may this organization (bound as ?1) see and use course c?
export const OPEN_COURSE = `(c.org_id = ?1
  OR (${NOT_PRIVATE} AND NOT EXISTS (SELECT 1 FROM organizations fo WHERE fo.id = c.org_id AND fo.group_plan = 'group_free'))
  OR EXISTS (SELECT 1 FROM events ue WHERE ue.org_id = ?1 AND ue.course_id = c.id))`;

// The course when this organization may use it, else null.
export async function openCourse(db, orgId, courseId) {
  return db.prepare(`SELECT c.id FROM courses c WHERE c.id = ?2 AND ${OPEN_COURSE}`).bind(orgId, courseId ?? null).first();
}

// May somebody with these organizations open this course by its number?
export async function mayOpenCourse(db, orgIds, courseId) {
  for (const id of orgIds || []) if (await openCourse(db, id, courseId)) return true;
  return false;
}
