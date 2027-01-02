// The last launch bugs (FL-88, FL-89, FL-104, FL-109, FL-113, FL-114), on the
// real routes and an in-memory database built from every migration. The same
// things on a phone: tests/smoke/launch-bugs.spec.mjs.
// Run: node tests/launch-bugs.test.mjs
import assert from 'node:assert/strict';
import { world, t, count, newIp, CREW } from './helpers/press-world.mjs';
import { onRequestPost as round } from '../functions/api/score/match/[scorerToken]/round.js';
import { onRequestPost as hole } from '../functions/api/score/match/[scorerToken]/hole.js';
import { onRequestGet as exportCsv } from '../functions/manage/api/events/[eventId]/export.js';
import { onRequestPost as approve } from '../functions/owner/api/leads/[leadId]/approve.js';
import { onRequestGet as courseList, onRequestPost as addCourse } from '../functions/manage/api/orgs/[orgId]/courses.js';
import { onRequestPost as makeEvent } from '../functions/manage/api/orgs/[orgId]/events.js';
import { onRequestPost as bulk } from '../functions/manage/api/events/[eventId]/teams/bulk.js';
import { onRequestPost as addTeam } from '../functions/manage/api/events/[eventId]/teams/index.js';
import { onRequestPatch as setHole } from '../functions/manage/api/events/[eventId]/teams/[teamId]/starting-hole.js';
import { onRequestGet as board } from '../functions/api/public/org/[orgSlug]/event/[eventSlug]/leaderboard.js';
import { onRequestGet as season } from '../functions/api/public/org/[orgSlug]/season.js';
import { todayCT } from '../functions/_free_start.js';
import { showStartingHoles } from '../src/lib/startingHoles.js';
import { planInfo } from '../functions/_plan_limits.js';

const DAY = 86400000;
const ago = (n) => todayCT(new Date(Date.now() - n * DAY));
const OWNER = { access: { owner: true } };
const as = (orgId) => ({ access: { owner: false, orgIds: [orgId] } });
const token = (r) => r.scorer_url.split('/').pop();
const PLANS = { foursome: 'Group: Foursome', crew: 'Group: Crew', trip: 'Trip pass' };

const get = async (w, route, params, { data = {}, query = '' } = {}) => {
  const res = await route({ request: new Request(`https://fairwayslive.com/x${query}`, { headers: { 'CF-Connecting-IP': newIp() } }), env: w.env, params, data, waitUntil: () => {} });
  const text = await res.text();
  return { status: res.status, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })() };
};

// A group that is playing, on any group plan. nine holes, two golfers.
async function playing(plan = 'crew', players = ['Mike', 'Dave']) {
  const w = world(); let made;
  if (PLANS[plan]) {
    const b = await w.book({ ...CREW, package: PLANS[plan] }); assert.ok(b.start_token || b.held_token, JSON.stringify(b));
    made = await w.start({ players, holes: 9, held_token: b.start_token || b.held_token });
  } else {
    made = await w.start({ players, holes: 9 });
    if (plan !== 'group_free') w.DB.raw.exec(`UPDATE organizations SET group_plan = '${plan}'`);
  }
  assert.equal(made.status, 201, JSON.stringify(made));
  const ev = () => w.rows('SELECT * FROM events ORDER BY created_at, rowid');
  const teams = (id) => w.rows('SELECT id, team_name FROM teams WHERE event_id = ? ORDER BY rowid', id);
  // Everyone's score on a hole, typed so many days ago.
  const score = (tok, h, { daysAgo = 0, v = 4 } = {}) => {
    const e = ev().find((x) => x.scorer_token === tok);
    return w.call(hole, { hole_number: h, scores: teams(e.id).map((x) => ({ team_id: x.id, strokes: v, typed_at: Date.now() - daysAgo * DAY })) }, { params: { scorerToken: tok } });
  };
  const act = (tok, body) => w.call(round, body, { params: { scorerToken: tok } });
  // As if the round was made that many days ago.
  const madeAgo = (tok, n) => w.DB.raw.prepare("UPDATE events SET date = ?, slug = replace(slug, date, ?), created_at = ?, name = 'Round on ' || ? WHERE scorer_token = ?")
    .run(ago(n), ago(n), new Date(Date.now() - n * DAY).toISOString(), words(ago(n)), tok);
  return { w, made, tok: token(made), slug: made.leaderboard_url.split('/')[2], ev, teams, score, act, madeAgo };
}
const words = (ymd) => { const [, m, d] = ymd.split('-').map(Number); return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${d}`; };

// ── FL-88: the date of a round ──────────────────────────────────────
for (const plan of ['foursome', 'crew', 'league', 'group_free']) {
  await t(`${plan}: a round made on booking day takes the day it is played`, async () => {
    const g = await playing(plan); g.madeAgo(g.tok, 2);
    assert.equal((await g.score(g.tok, 1)).status, 200);
    const [e] = g.ev(); assert.equal(e.date, ago(0)); assert.equal(e.name, `Round on ${words(ago(0))}`);
  });
}
await t('a Rematch tapped for next week sits on the day it is played, and the season table has it there', async () => {
  const g = await playing('crew'); await g.score(g.tok, 1); await g.act(g.tok, { action: 'finish' });
  const r = await g.act(g.tok, { action: 'rematch' }); assert.equal(r.status, 201, JSON.stringify(r));
  const next = token(r); g.madeAgo(next, 7); await g.score(next, 1); await g.score(next, 2); await g.act(next, { action: 'finish' });
  const e = g.ev().find((x) => x.scorer_token === next); assert.equal(e.date, ago(0));
  const s = await get(g.w, season, { orgSlug: g.slug }); assert.equal(s.status, 200);
  assert.deepEqual(s.json.rounds.map((x) => x.date), [ago(0), ago(0)]);
});
await t('scores that arrive late keep the day they were typed', async () => {
  const g = await playing('crew'); g.madeAgo(g.tok, 5); await g.score(g.tok, 1, { daysAgo: 3 });
  assert.equal(g.ev()[0].date, ago(3));
});
await t('a hole or two tried at home does not fix the date', async () => {
  const g = await playing('crew'); g.madeAgo(g.tok, 6); await g.score(g.tok, 1, { daysAgo: 6 }); await g.score(g.tok, 2, { daysAgo: 6 });
  assert.equal(g.ev()[0].date, ago(6)); await g.score(g.tok, 3); assert.equal(g.ev()[0].date, ago(0));
});
await t('a hole filled in days after the round leaves its date alone', async () => {
  const g = await playing('crew'); g.madeAgo(g.tok, 3);
  for (let h = 1; h <= 8; h++) await g.score(g.tok, h, { daysAgo: 3 });
  await g.score(g.tok, 9); await g.score(g.tok, 4, { v: 5 });
  assert.equal(g.ev()[0].date, ago(3));
});
await t('a day the organizer picked stays, and so does a name they wrote', async () => {
  const g = await playing('league'); g.w.DB.raw.prepare("UPDATE events SET slug = 'week-3', name = 'Week 3', date = ?").run(ago(2));
  await g.score(g.tok, 1); assert.deepEqual([g.ev()[0].date, g.ev()[0].name], [ago(2), 'Week 3']);
  const h = await playing('league'); h.madeAgo(h.tok, 2); h.w.DB.raw.exec("UPDATE events SET name = 'Turkey Day'"); await h.score(h.tok, 1);
  assert.deepEqual([h.ev()[0].date, h.ev()[0].name], [ago(0), 'Turkey Day']);
});
await t('a round dated ahead is not pulled back', async () => {
  const g = await playing('crew'); g.w.DB.raw.prepare('UPDATE events SET date = ?').run(ago(-3)); await g.score(g.tok, 1); assert.equal(g.ev()[0].date, ago(-3));
});

// ── FL-88: a Trip pass gives teams starting holes ───────────────────
async function tripEvent(plan = 'trip') {
  const w = world(); w.DB.raw.exec(`INSERT INTO organizations (id, slug, name, group_plan) VALUES ('o1', 'pals', 'Pals', '${plan}')`);
  const c = await w.call(addCourse, { name: 'Pine', holes: 18 }, { params: { orgId: 'o1' }, data: as('o1') }); assert.equal(c.status, 201);
  const e = await w.call(makeEvent, { name: 'Day 1', slug: 'day-1', holes: 18, course_id: c.id, enabled_games: ['stroke_play'], team_size: 2 }, { params: { orgId: 'o1' }, data: as('o1') }); assert.equal(e.status, 201, JSON.stringify(e));
  const ask = (route, body, params = {}) => w.call(route, body, { params: { eventId: e.id, ...params }, data: as('o1') });
  return { w, e, ask };
}
await t('Trip pass: starting holes go in one by one, with a list and by hand', async () => {
  const { w, ask } = await tripEvent();
  const one = await ask(addTeam, { team_name: 'A', players: ['a', 'b'], starting_hole: 3 }); assert.equal(one.status, 201, one.error);
  const list = await ask(bulk, { rows: 'B, c, d, 7\nC, e, f, 12' }); assert.ok([200, 201].includes(list.status), JSON.stringify(list));
  const moved = await ask(setHole, { starting_hole: 5 }, { teamId: one.id }); assert.equal(moved.status, 200, moved.error);
  assert.deepEqual(w.rows('SELECT team_name, starting_hole FROM teams ORDER BY team_name').map((r) => [r.team_name, r.starting_hole]), [['A', 5], ['B', 7], ['C', 12]]);
});
await t('Crew is still told that starting holes come with the Outing; the Trip pass page shows the boxes', async () => {
  const { ask } = await tripEvent('crew'); const r = await ask(addTeam, { team_name: 'A', players: ['a'], starting_hole: 3 });
  assert.equal(r.status, 403); assert.match(r.error, /Outing plan/);
  const on = (id) => showStartingHoles({ plan: planInfo(id), owner: false, event: { start_type: 'standard' }, teams: [] });
  assert.deepEqual([on('trip'), on('crew'), on('outing')], [true, false, true]);
});
await t('Trip pass: five on a team is refused in its own words', async () => {
  const { ask } = await tripEvent(); const r = await ask(addTeam, { team_name: 'A', players: ['a', 'b', 'c', 'd', 'e'] });
  assert.equal(r.status, 403); assert.match(r.error, /up to 4/); assert.doesNotMatch(r.error, /Outing|teams of up to 2/); assert.equal(r.book_plan, undefined);
});

// ── FL-104: the price of the plan that was picked ───────────────────
let booking = 0;
async function approved(pkg, plan, more = {}, lead = {}) {
  const w = world(); booking += 1;
  w.DB.raw.prepare("INSERT INTO leads (id, name, email, package, status, source, created_at, nonprofit, founding) VALUES ('l1', 'Ann', ?, ?, 'new', 'website', ?, ?, 0)").run(`a${booking}@example.test`, pkg, lead.created_at || '2027-01-02T12:00:00Z', lead.nonprofit || 0);
  const r = await w.call(approve, { name: 'Oak', slug: 'oak', plan, send_email: false, ...more }, { params: { leadId: 'l1' }, data: OWNER });
  assert.equal(r.status, 201, JSON.stringify(r)); return r.invoice;
}
for (const [pkg, plan, more, lead, want] of [
  ['Outing', 'outing_onsite', {}, {}, 499], ['Outing + On-site', 'outing', {}, {}, 299],
  ['Outing', 'outing_onsite', {}, { nonprofit: 1 }, 449], ['Outing + On-site', 'outing', { nonprofit: true }, {}, 249],
  ['Outing', 'course_season', { founding: true }, {}, 995], ['Outing', 'course_season', {}, {}, 1500], ['Outing', 'course_season', { nonprofit: true }, {}, 1200],
  ['Course Season', 'outing', { founding: true }, {}, 299], ['Group: Foursome', 'crew', {}, {}, 79], ['Group: League', 'foursome', { nonprofit: true }, {}, 29],
  ['Group: Crew', 'trip', {}, {}, 99], ['Not sure yet', 'outing', {}, {}, 299], ['Not sure yet', 'league', {}, {}, 149], ['', 'outing_onsite', {}, {}, 499], ['Outing', 'full', {}, {}, null],
  ['Outing', 'outing', {}, {}, 299], ['Course Season', 'course_season', { founding: true }, {}, 995],
]) await t(`booked ${pkg || 'nothing'}, set up as ${plan}${more.nonprofit || lead.nonprofit ? ', nonprofit' : ''}${more.founding ? ', founding' : ''}: ${want == null ? 'no price' : `$${want}`}`, async () => assert.equal(await approved(pkg, plan, more, lead), want));
await t('a group already playing, moved from Foursome to Crew while approving: $79', async () => {
  const { w } = await playing('foursome'); const [l] = w.rows('SELECT id FROM leads');
  const r = await w.call(approve, { plan: 'crew', send_email: false }, { params: { leadId: l.id }, data: OWNER }); assert.equal(r.status, 201, JSON.stringify(r)); assert.equal(r.invoice, 79);
});

// ── FL-113: the results download ────────────────────────────────────
// A reader of its own, so the file is checked as a spreadsheet sees it.
function cells(text) {
  const rows = [[]]; let at = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { at += '"'; i += 1; } else if (c === '"') q = false; else at += c; } else if (c === '"') q = true;
    else if (c === ',') { rows.at(-1).push(at); at = ''; } else if (c === '\n') { rows.at(-1).push(at.replace(/\r$/, '')); rows.push([]); at = ''; } else at += c;
  }
  return rows;
}
await t('no name in the results download can run as a formula, and numbers stay numbers', async () => {
  const bad = ['=1+1', '+1+1', '-1+1', '@SUM(A1)', '\t=1', '\r=1', '=HYPERLINK("http://x","y")', ' =1+1'];
  const fine = ['Mike', 'Bob "Ace" Lee, Jr', 'O\'Neil', 'a;=1+1', 'T-Bone', '2-under'];
  const g = await playing('league'); const [e] = g.ev(); const db = g.w.DB.raw;
  db.exec('DELETE FROM teams'); db.prepare('UPDATE events SET name = ?, enabled_games_json = ?').run('=EVENT()', '["stroke_play","stableford"]'); db.prepare('UPDATE organizations SET name = ?').run('@org');
  [...bad, ...fine].forEach((n, i) => db.prepare('INSERT INTO teams (id, event_id, team_name, players_json, handicap_strokes, access_token, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(`t${i}`, e.id, n, JSON.stringify([n, 'x']), i === 0 ? -2 : 0, `k${i}`, `2027-01-01T00:00:${10 + i}Z`));
  const r = await get(g.w, exportCsv, { eventId: e.id }, { query: '?format=csv' }); assert.equal(r.status, 200);
  const all = cells(r.text.replace(/^\uFEFF/, ''));
  for (const row of all) for (const c of row) assert.ok(!/^\s*[=+@]|^\s*-(?!\d+(\.\d+)?$)|^[\t\r]/.test(c), JSON.stringify(c));
  const teams = all.slice(all.findIndex((x) => x[0] === 'Team') + 1).filter((x) => x.length > 2);
  for (const n of bad) assert.ok(teams.some((x) => x[0] === `'${n}`), n);
  for (const n of fine) assert.ok(teams.some((x) => x[0] === n && x[1] === `${n} | x`), n);
  assert.equal(teams.find((x) => x[0] === "'=1+1")[2], '-2');
  assert.ok(!r.text.includes('\na;') && /"a;=1\+1"/.test(r.text), 'a program that splits on ; gets one cell too');
});

// ── FL-114: the name a Free group gets from us ──────────────────────
await t('a Free group named after its golfers shows no last name on any public page', async () => {
  for (const players of [['Mike Jonesworth', 'Dave Smithfield'], ['Mike Jonesworth', 'Dave Smithfield', 'Tom Quimby', 'Joe Zellweger']]) {
    const g = await playing('group_free', players); await g.score(g.tok, 1);
    const org = { slug: g.slug, name: g.w.rows('SELECT name FROM organizations WHERE slug = ?', g.slug)[0].name }; const [e] = g.ev();
    assert.equal(org.name, players.length === 2 ? 'Mike J. & Dave S.' : 'Mike J., Dave S., Tom Q. & Joe Z.');
    const b = await get(g.w, board, { orgSlug: org.slug, eventSlug: e.slug }); await g.act(g.tok, { action: 'finish' });
    const s = await get(g.w, season, { orgSlug: org.slug }); assert.deepEqual([b.status, s.status], [200, 200]);
    for (const p of [b, s]) assert.doesNotMatch(p.text, /Jonesworth|Smithfield|Quimby|Zellweger/i);
  }
});
await t('a group name they typed stays as typed, and first names alone stay too', async () => {
  const w = world(); const a = await w.start({ players: ['Mike Jones', 'Dave'], holes: 9, group: 'The Jones Gang' }); assert.equal(a.group, 'The Jones Gang');
  const b = await w.start({ players: ['Mike', 'Dave'], holes: 9 }); assert.equal(b.group, 'Mike & Dave');
});

// ── FL-109: a Free group's course stays its own ─────────────────────
await t("organizers don't see or get a Free group's course; one they already use stays on their list", async () => {
  const w = world(); const f = await w.start({ players: ['Mike', 'Dave'], holes: 18, course: 'Bob\u2019s Back Forty' }); assert.equal(f.status, 201);
  w.DB.raw.exec("INSERT INTO organizations (id, slug, name, group_plan) VALUES ('o1', 'club', 'Club', 'outing'), ('o2', 'two', 'Two', 'crew')");
  const mine = async (orgId, data = as(orgId)) => (await get(w, courseList, { orgId }, { data })).json.map((c) => c.name);
  const own = await w.call(addCourse, { name: 'Pine', holes: 18 }, { params: { orgId: 'o2' }, data: as('o2') });
  assert.deepEqual(await mine('o1'), ['Pine']); assert.deepEqual(await mine('o1', OWNER), ['Pine']);
  const added = await w.call(addCourse, { name: 'Bob\u2019s Back Forty', holes: 18 }, { params: { orgId: 'o1' }, data: as('o1') });
  assert.equal(added.status, 201, 'a course of their own, not the Free group\u2019s'); assert.equal(added.reused, false);
  const [free] = w.rows("SELECT c.id, c.org_id FROM courses c JOIN organizations o ON o.id = c.org_id WHERE o.group_plan = 'group_free'");
  const refused = await w.call(makeEvent, { name: 'X', slug: 'x', holes: 18, course_id: free.id, enabled_games: ['stroke_play'] }, { params: { orgId: 'o1' }, data: as('o1') });
  assert.notEqual(refused.status, 201);
  // Used before today: it's still there for that organizer, and a new event can be made on it.
  w.DB.raw.prepare("INSERT INTO events (id, org_id, course_id, slug, name, holes, status) VALUES ('e9', 'o2', ?, 'r9', 'R', 18, 'draft')").run(free.id);
  assert.equal((await mine('o2')).length, 3); assert.equal((await mine('o1')).filter((n) => /Back Forty/.test(n)).length, 1);
  const again = await w.call(makeEvent, { name: 'Y', slug: 'y', holes: 18, course_id: free.id, enabled_games: ['stroke_play'] }, { params: { orgId: 'o2' }, data: as('o2') }); assert.equal(again.status, 201, again.error);
  assert.ok(own.id); assert.ok((await mine(free.org_id, OWNER)).includes('Bob\u2019s Back Forty'), 'the Free group itself has it');
});

console.log(`launch-bugs: ${count()}`);
