// FL-109: organizers share one list of courses, but a Free group's course stays
// its own: the name is whatever the group typed, and it goes when the group does.
// An organization that already played on one keeps seeing it.

// SQL: may this organization (bound as ?1) see and use course c?
export const OPEN_COURSE = `(c.org_id = ?1
  OR NOT EXISTS (SELECT 1 FROM organizations fo WHERE fo.id = c.org_id AND fo.group_plan = 'group_free')
  OR EXISTS (SELECT 1 FROM events ue WHERE ue.org_id = ?1 AND ue.course_id = c.id))`;

// The course when this organization may use it, else null.
export async function openCourse(db, orgId, courseId) {
  return db.prepare(`SELECT c.id FROM courses c WHERE c.id = ?2 AND ${OPEN_COURSE}`).bind(orgId, courseId ?? null).first();
}
