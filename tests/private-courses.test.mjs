// A private course (source 'free', functions/_courses.js) is its own organization's
// alone until they give it another name (FL-109), and a round whose date somebody
// set by hand keeps it (FL-88). The real routes on an in-memory database.
// Run: node tests/private-courses.test.mjs
import assert from 'node:assert/strict';
import { world, t, count } from './helpers/press-world.mjs';
import { searchSavedCourses, savedCourseCard, todayCT } from '../functions/_free_start.js';
import { checkScope, routeScope } from '../functions/_org_access.js';
import { redatedName } from '../functions/_multiday.js';
import { onRequestGet as courseList } from '../functions/manage/api/orgs/[orgId]/courses.js';
import { onRequestGet as readCourse, onRequestPatch as editCourse } from '../functions/manage/api/courses/[courseId].js';
import { onRequestPatch as editEvent } from '../functions/manage/api/events/[eventId]/index.js';
import { onRequestPost as hole } from '../functions/api/score/match/[scorerToken]/hole.js';

const DAY = 86400000; const as = (...orgIds) => ({ access: { owner: false, orgIds } }); const OWNER = { access: { owner: true } };
function site() {
  const w = world(); const r = w.DB.raw;
  const org = (id, plan) => r.prepare('INSERT INTO organizations (id, slug, name, group_plan) VALUES (?, ?, ?, ?)').run(id, `s-${id}`, `Group ${id}`, plan);
  const course = (id, orgId, name, source = null) => { r.prepare('INSERT INTO courses (id, org_id, name, source) VALUES (?, ?, ?, ?)').run(id, orgId, name, source); for (let h = 1; h <= 9; h++) r.prepare('INSERT INTO course_holes (id, course_id, hole_number, par) VALUES (?, ?, ?, 4)').run(`${id}h${h}`, id, h); };
  const event = (id, orgId, courseId) => r.prepare('INSERT INTO events (id, org_id, course_id, slug, name, holes) VALUES (?, ?, ?, ?, ?, 9)').run(id, orgId, courseId, id, `Event ${id}`);
  const ask = async (route, { params = {}, data, body } = {}) => { const res = await route({ request: new Request('https://fairwayslive.com/x', body ? { method: 'POST', body: JSON.stringify(body) } : {}), env: w.env, params, data, waitUntil: () => {} }); return { status: res.status, json: await res.json() }; };
  const names = async (orgId, data = as(orgId)) => (await ask(courseList, { params: { orgId }, data })).json.map((c) => c.name);
  return { ...w, org, course, event, ask, names };
}
await t("the course page opens the courses on your own list", async () => {
  const w = site(); w.org('f1', 'group_free'); w.course('c1', 'f1', 'Bob Forty'); w.org('o1', 'outing'); w.event('e1', 'o1', 'c1'); w.org('o2', 'outing'); w.course('c2', 'o2', 'Elm'); const may = (orgId, id) => checkScope(w.DB, as(orgId).access, routeScope(`/manage/api/courses/${id}`, 'GET'));
  assert.equal((await may('o2', 'c1')).status, 404); assert.deepEqual(await may('o2', 'c1'), await may('o2', 'crs_none')); assert.equal(await may('o1', 'c1'), null); assert.equal(await may('f1', 'c1'), null); assert.equal(await may('o1', 'c2'), null);
  assert.equal((await w.ask(readCourse, { params: { courseId: 'c1' }, data: OWNER })).status, 200);
});
await t('a private course is on no other list and in no public search, until it gets another name', async () => {
  const w = site(); w.org('o1', 'outing'); w.org('o2', 'course_season'); w.course('p1', 'o1', 'Back Forty', 'free'); w.course('p2', 'o1', 'Elm', 'gca');
  assert.deepEqual((await searchSavedCourses(w.DB, 'Back Forty')).length, 0); assert.equal(await savedCourseCard(w.DB, 'p1'), null); assert.ok(await savedCourseCard(w.DB, 'p2'));
  assert.ok((await w.names('o1')).includes('Back Forty')); for (const data of [as('o2'), OWNER]) { const n = await w.names('o2', data); assert.ok(!n.includes('Back Forty')); assert.ok(n.includes('Elm')); }
  const source = () => w.rows("SELECT source FROM courses WHERE id = 'p1'")[0].source; const edit = (body) => w.ask(editCourse, { params: { courseId: 'p1' }, data: as('o1'), body });
  for (const body of [{ holes: [{ hole_number: 1, par: 5, hcp_index: null }], source: 'gca' }, { name: ' back  FORTY ', city: 'Peru' }, { source: 'manual' }]) { assert.equal((await edit(body)).status, 200); assert.equal(source(), 'free', JSON.stringify(body)); }
  assert.equal((await edit({ name: 'Pine Hills' })).status, 200); assert.equal(source(), 'manual'); assert.ok((await w.names('o2')).includes('Pine Hills')); assert.ok(await savedCourseCard(w.DB, 'p1'));
});

// ── FL-88: a date somebody set by hand ──────────────────────────────
const ago = (n) => todayCT(new Date(Date.now() - n * DAY));
async function round(daysAgo) {
  const w = world(); const made = await w.start({ players: ['Mike', 'Dave'], holes: 9 }); const tok = made.scorer_url.split('/').pop(); w.DB.raw.exec("UPDATE organizations SET group_plan = 'crew'");
  const [{ id }] = w.rows('SELECT id FROM events'); const ev = () => w.rows('SELECT * FROM events')[0]; w.DB.raw.prepare('UPDATE events SET date = ?, slug = ?, name = ?').run(ago(daysAgo), `round-${ago(daysAgo)}`, redatedName(ev().name, ago(daysAgo)));
  const score = (h, d = 0) => w.call(hole, { hole_number: h, scores: w.rows('SELECT id FROM teams').map((x) => ({ team_id: x.id, strokes: 4, typed_at: Date.now() - d * DAY })) }, { params: { scorerToken: tok } });
  const set = (body) => w.call(editEvent, body, { params: { eventId: id }, data: OWNER });
  return { w, ev, score, set };
}
await t('a date the organizer set stays at the first score, and one we moved can move again', async () => {
  const a = await round(6); assert.equal((await a.set({ date: ago(3) })).status, 200); for (let h = 1; h <= 9; h++) await a.score(h); assert.equal(a.ev().date, ago(3));
  const b = await round(6); await b.score(1, 5); assert.equal(b.ev().date, ago(5)); await b.score(2); assert.equal(b.ev().date, ago(0));
  const c = await round(6); await c.score(1, 5); await c.set({ date: ago(4) }); await c.score(2); assert.equal(c.ev().date, ago(4), 'set after ours');
  const d = await round(6); await d.score(1); assert.equal(d.ev().date, ago(0), 'nobody touched it');
});
await t('an organizer\u2019s event called "Round 2027-01-09" keeps its day', async () => {
  for (const name of ['Round 2027-01-09', 'round - 2027/01/09']) { const a = await round(4); await a.set({ name }); await a.score(1); assert.equal(a.ev().date, ago(4), name); }
});

console.log(`private-courses: ${count()}`);
