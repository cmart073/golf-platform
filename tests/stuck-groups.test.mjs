// A Free group whose course somebody else's event stands on goes too (FL-109),
// and the name the group typed stays private. The real clean-up and routes on
// an in-memory database built from every migration.
// Run: node tests/stuck-groups.test.mjs
import assert from 'node:assert/strict';
import { world, t, count } from './helpers/press-world.mjs';
import { runSweep, deleteEmptyFreeOrg } from '../functions/_free_retention.js';
import { searchSavedCourses, savedCourseCard } from '../functions/_free_start.js';
import { checkScope, routeScope } from '../functions/_org_access.js';
import { onRequestGet as courseList, onRequestPost as addCourse } from '../functions/manage/api/orgs/[orgId]/courses.js';
import { onRequestPatch as editCourse } from '../functions/manage/api/courses/[courseId].js';
import { onRequestPost as makeEvent } from '../functions/manage/api/orgs/[orgId]/events.js';
import { onRequestGet as season } from '../functions/api/public/org/[orgSlug]/season.js';

const DAY = 86400000; const LONG = '2026-11-01T00:00:00Z'; const PARS = [5, 4, 3, 4, 4, 5, 3, 4, 4];
const as = (...orgIds) => ({ access: { owner: false, orgIds } }); const OWNER = { access: { owner: true } };
const log = console.error; const quiet = async (fn) => { const said = []; console.error = (...a) => said.push(a.join(' ')); try { await fn(); } finally { console.error = log; } return said; };

function site() {
  const w = world(); const r = w.DB.raw; w.env.FREE_RETENTION_ENABLED = '1';
  const org = (id, plan, { made = LONG, since = null } = {}) => r.prepare('INSERT INTO organizations (id, slug, name, group_plan, created_at, free_since, season_tracking) VALUES (?, ?, ?, ?, ?, ?, 1)').run(id, `s-${id}`, `Group ${id}`, plan, made, since);
  const course = (id, orgId, name) => {
    r.prepare("INSERT INTO courses (id, org_id, name, city, state, tee_name, slope_rating, created_at) VALUES (?, ?, ?, 'Peru', 'IN', 'White', 121, ?)").run(id, orgId, name, LONG);
    PARS.forEach((p, i) => r.prepare('INSERT INTO course_holes (id, course_id, hole_number, par, hcp_index, par_checked, yardage) VALUES (?, ?, ?, ?, ?, 1, ?)').run(`${id}h${i + 1}`, id, i + 1, p, i + 1, 300 + i));
  };
  const event = (id, orgId, courseId) => {
    r.prepare("INSERT INTO events (id, org_id, course_id, slug, name, holes, status, date) VALUES (?, ?, ?, ?, ?, 9, 'completed', '2027-01-01')").run(id, orgId, courseId, id, `Event ${id}`);
    PARS.forEach((p, i) => r.prepare('INSERT INTO event_holes (id, event_id, hole_number, par) VALUES (?, ?, ?, ?)').run(`${id}h${i + 1}`, id, i + 1, p));
  };
  const all = () => JSON.stringify(['organizations', 'courses', 'course_holes', 'events', 'event_holes', 'seasons', 'org_members'].map((x) => w.rows(`SELECT * FROM ${x} ORDER BY id`)));
  const ask = async (route, { params = {}, data, body } = {}) => { const res = await route({ request: new Request('https://fairwayslive.com/x', body ? { method: 'POST', body: JSON.stringify(body) } : {}), env: w.env, params, data, waitUntil: () => {} }); return { status: res.status, json: await res.json() }; };
  return { ...w, org, course, event, all, ask, sweep: (limit) => runSweep(w.env, { limit }), free: () => w.rows("SELECT id FROM organizations WHERE group_plan = 'group_free' ORDER BY id").map((x) => x.id), names: async (orgId, data = as(orgId)) => (await ask(courseList, { params: { orgId }, data })).json.map((c) => c.name) };
}
// A Free group with no rounds left, and a club that made an event on its course.
function stuck(w, { plan = 'outing' } = {}) { w.org('f1', 'group_free'); w.course('c1', 'f1', "Bob's Back Forty"); w.org('o1', plan); w.event('e1', 'o1', 'c1'); }

await t('the group goes, and the club keeps the course with everything on it', async () => {
  const w = site(); stuck(w); const before = w.rows('SELECT hole_number, par, hcp_index, par_checked, yardage FROM course_holes ORDER BY hole_number');
  assert.equal((await w.sweep()).groups_removed, 1); assert.deepEqual(w.free(), []);
  const [c, ...more] = w.rows('SELECT * FROM courses WHERE id NOT IN (SELECT id FROM courses WHERE name = \'Demo Course\')'); assert.equal(more.length, 0);
  assert.notEqual(c.id, 'c1'); assert.deepEqual([c.org_id, c.name, c.city, c.state, c.tee_name, c.slope_rating, c.source], ['o1', "Bob's Back Forty", 'Peru', 'IN', 'White', 121, 'free']);
  assert.deepEqual(w.rows('SELECT hole_number, par, hcp_index, par_checked, yardage FROM course_holes WHERE course_id = ? ORDER BY hole_number', c.id), before);
  assert.deepEqual(w.rows("SELECT course_id, name FROM events WHERE id = 'e1'").map((x) => ({ ...x })), [{ course_id: c.id, name: 'Event e1' }]);
  assert.equal(w.many('course_holes WHERE course_id = ?', 'c1'), 0); assert.equal(w.DB.raw.prepare('PRAGMA foreign_key_check').all().length, 0);
});
await t('the name stays private: no public search and no other list; the club uses and corrects it', async () => {
  const w = site(); stuck(w); w.org('o2', 'course_season'); await w.sweep(); const [{ course_id: id }] = w.rows("SELECT course_id FROM events WHERE id = 'e1'");
  assert.deepEqual(await searchSavedCourses(w.DB, 'Back Forty'), []); assert.equal(await savedCourseCard(w.DB, id), null);
  assert.ok((await w.names('o1')).includes("Bob's Back Forty")); for (const data of [as('o2'), OWNER]) assert.ok(!(await w.names('o2', data)).includes("Bob's Back Forty"));
  const scope = (m) => routeScope(`/manage/api/courses/${id}`, m);
  for (const m of ['GET', 'PATCH']) { assert.equal((await checkScope(w.DB, as('o2').access, scope(m))).status, 404, m); assert.equal(await checkScope(w.DB, as('o2', 'o1').access, scope(m)), null, m); }
  const mine = await w.ask(makeEvent, { params: { orgId: 'o1' }, data: as('o1'), body: { name: 'Next', slug: 'next', holes: 9, course_id: id, enabled_games: ['stroke_play'] } }); assert.equal(mine.status, 201, JSON.stringify(mine.json));
  const not = await w.ask(makeEvent, { params: { orgId: 'o2' }, data: as('o2'), body: { name: 'Next', slug: 'next', holes: 9, course_id: id, enabled_games: ['stroke_play'] } }); assert.notEqual(not.status, 201);
  const own = await w.ask(addCourse, { params: { orgId: 'o2' }, data: as('o2'), body: { name: "Bob's Back Forty", holes: 9 } }); assert.deepEqual([own.status, own.json.reused], [201, false]);
  const source = () => w.rows('SELECT source FROM courses WHERE id = ?', id)[0].source;
  const edit = (body) => w.ask(editCourse, { params: { courseId: id }, data: as('o1'), body });
  assert.equal((await edit({ holes: [{ hole_number: 1, par: 4, hcp_index: 1 }], source: 'gca', name: "Bob's Back Forty" })).status, 200); assert.equal(source(), 'free', 'corrected, still private');
  assert.equal((await edit({ name: "BOB'S back forty" })).status, 200); assert.equal(source(), 'free', 'the same name in capitals');
  assert.equal((await edit({ name: 'Pine Hills' })).status, 200); assert.equal(source(), 'manual'); assert.ok((await w.names('o2')).includes('Pine Hills'), 'a name of their own is on the shared list');
});
await t('two clubs, a name that is taken twice, two courses and a Free group among them: each gets its own', async () => {
  const w = site(); stuck(w); w.course('c1b', 'f1', 'Elm'); w.org('o2', 'crew'); w.org('f2', 'group_free'); w.course('o2a', 'o2', "Bob's Back Forty"); w.course('o2b', 'o2', "Bob's Back Forty (2)");
  w.event('e2', 'o2', 'c1'); w.event('e3', 'o2', 'c1'); w.event('e4', 'o2', 'c1b'); w.event('e5', 'f2', 'c1'); w.event('e6', 'o2', 'o2a');
  await w.sweep(); assert.deepEqual(w.free().filter((x) => x === 'f1'), []);
  const on = (id) => w.rows('SELECT c.name, c.org_id FROM events e JOIN courses c ON c.id = e.course_id WHERE e.id = ?', id).map((x) => `${x.org_id}: ${x.name}`)[0];
  assert.deepEqual(['e1', 'e2', 'e3', 'e4', 'e6'].map(on), ["o1: Bob's Back Forty", "o2: Bob's Back Forty (3)", "o2: Bob's Back Forty (3)", 'o2: Elm', "o2: Bob's Back Forty"]);
  w.DB.raw.exec("DELETE FROM event_holes WHERE event_id = 'e5'; DELETE FROM events WHERE id = 'e5'"); await w.sweep(); assert.deepEqual(w.free(), []); assert.equal(w.many("courses WHERE org_id = 'f2'"), 0);
});
await t('a paid group that moved to Free goes after its 30 days too, not before', async () => {
  const w = site(); const ago = (d) => new Date(Date.now() - d * DAY).toISOString(); w.org('o1', 'outing');
  w.org('f1', 'group_free', { since: ago(29) }); w.course('c1', 'f1', 'Oak'); w.event('e1', 'o1', 'c1'); const was = w.all(); await w.sweep(); assert.equal(w.all(), was);
  w.DB.raw.prepare("UPDATE organizations SET free_since = ? WHERE id = 'f1'").run(ago(31)); await w.sweep(); assert.deepEqual(w.free(), []);
});
await t('an upgrade, an upgrade request, a new round or a new event at the same moment: nothing copied, nothing gone', async () => {
  for (const [what, sql, later] of [
    ['upgrade', "UPDATE organizations SET group_plan = 'crew' WHERE id = 'f1'"],
    ['request', `INSERT INTO leads (id, name, email, package, status, source, created_at, org_id) VALUES ('l1', 'A', 'a@example.test', 'Group: Crew', 'new', 'season_upgrade', '${new Date().toISOString()}', 'f1')`],
    ['round', "INSERT INTO events (id, org_id, course_id, slug, name, holes) VALUES ('new', 'f1', 'c1', 'new', 'R', 9)"],
    ['event of another club', "INSERT INTO events (id, org_id, course_id, slug, name, holes) VALUES ('new', 'o2', 'c1', 'new', 'R', 9)", true],
    ['same name just added', "INSERT INTO courses (id, org_id, name) VALUES ('zz', 'o1', 'Bob''s Back Forty')", true],
  ]) {
    const w = site(); stuck(w); w.org('o2', 'outing'); let was; const batch = w.DB.batch;
    w.DB.batch = async (list) => { w.DB.batch = batch; w.DB.raw.exec(sql); was = w.all(); return batch(list); };
    await quiet(() => w.sweep()); assert.ok(was, what); assert.equal(w.all(), was, what);
    if (later) { await w.sweep(); assert.deepEqual(w.free(), [], `${what}: the next pass does it`); }
  }
});
await t('a fault at any step leaves everything as it was', async () => {
  const fresh = () => { const w = site(); stuck(w); w.org('o2', 'crew'); w.event('e2', 'o2', 'c1'); return w; };
  let steps = 0; { const w = fresh(); w.DB.fail = (sql) => { if (/INSERT INTO course|UPDATE events SET course|DELETE FROM/.test(sql)) steps += 1; return false; }; await deleteEmptyFreeOrg(w.DB, 'f1'); } assert.ok(steps >= 11, String(steps));
  for (let k = 1; k <= steps; k++) { const w = fresh(); const was = w.all(); let n = 0; w.DB.fail = (sql) => /INSERT INTO course|UPDATE events SET course|DELETE FROM/.test(sql) && (n += 1) === k; await assert.rejects(deleteEmptyFreeOrg(w.DB, 'f1')); w.DB.fail = null; assert.equal(w.all(), was, `step ${k}`); assert.equal(await deleteEmptyFreeOrg(w.DB, 'f1'), true); }
});
await t("groups that won't go don't keep the others from going", async () => {
  const w = site(); for (let i = 0; i < 130; i++) { w.org(`a${String(i).padStart(3, '0')}`, 'group_free', { made: new Date(Date.parse(LONG) + i * 1000).toISOString() }); }
  // Something nobody knows of yet holds the first 120: a table of its own.
  w.DB.raw.exec("CREATE TABLE holds (org_id TEXT REFERENCES organizations(id)); INSERT INTO holds SELECT id FROM organizations WHERE id < 'a120' AND id LIKE 'a%'");
  const errors = await quiet(async () => { for (let k = 0; k < 200 && w.free().length > 120; k++) await runSweep(w.env, { limit: 10 }); });
  assert.equal(w.free().length, 120); assert.ok(errors.length > 0);
});
await t('one pass clears the others when a few at the front fail', async () => {
  const w = site(); for (let i = 0; i < 15; i++) w.org(`a${i + 10}`, 'group_free', { made: new Date(Date.parse(LONG) + i * 1000).toISOString() });
  w.DB.raw.exec("CREATE TABLE holds (org_id TEXT REFERENCES organizations(id)); INSERT INTO holds SELECT id FROM organizations WHERE id BETWEEN 'a10' AND 'a21'");
  const errors = await quiet(async () => assert.equal((await w.sweep(3)).groups_removed, 3)); assert.equal(w.free().length, 12); assert.equal(errors.length, 12);
});
await t('the season table and the events of the club read the same before and after', async () => {
  const w = site(); stuck(w, { plan: 'crew' }); w.DB.raw.exec("INSERT INTO seasons (id, org_id, name, starts_on, ends_on) VALUES ('s1', 'o1', 'S', '2026-12-01', '2027-12-31')");
  for (const [i, n] of ['Ann', 'Ben'].entries()) { w.DB.raw.prepare("INSERT INTO teams (id, event_id, team_name, players_json, access_token) VALUES (?, 'e1', ?, ?, ?)").run(`t${i}`, n, JSON.stringify([n]), `k${i}`); for (let h = 1; h <= 9; h++) w.DB.raw.prepare('INSERT INTO hole_scores (id, team_id, hole_number, strokes) VALUES (?, ?, ?, ?)').run(`t${i}h${h}`, `t${i}`, h, 4 + i); }
  const read = async () => JSON.stringify((await w.ask(season, { params: { orgSlug: 's-o1' } })).json).replace(/crs_\w+|"c1"/g, '"c"').replace(/""c""/g, '"c"'); const was = await read(); assert.match(was, /"Ann"/);
  await w.sweep(); assert.deepEqual(w.free(), []); assert.equal(await read(), was);
});

console.log(`stuck-groups: ${count()}`);
