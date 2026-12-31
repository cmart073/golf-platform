// FL-56: pricing rules in the product. Outing = one event, Course Season
// ends and goes read-only, founding rate hidden after March 1, 2027.
// Runs the real routes against an in-memory SQLite built from every migration.
// Run: node tests/pricing.test.mjs
import { planList } from '../src/lib/planList.js';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import {
  FOUNDING, FOUNDING_LINE, ONSITE_LINE, NONPROFIT_LINE, SEASON_ONSITE_LINE, SEASON_ONSITE_DAYS, EXTRA_ONSITE_DAY, ctToday, foundingOpen, nonprofitPrice, cleanDate,
  defaultSeasonEnd, seasonState, endsWithin, longDate, shortDate, seasonCardNote, seasonOption, seasonCardPrice,
} from '../functions/_pricing.js';
import { GROUP_PLANS, planFor } from '../functions/_season.js';
import { PLAN_FEATURES, checkEventLimit, OUTING_LIMIT_NOTE, loadPlanTerms } from '../functions/_plan_limits.js';
import { settleDefault } from '../functions/_settle_policy.js';
import * as eventsRoute from '../functions/manage/api/orgs/[orgId]/events.js';
import * as statusRoute from '../functions/manage/api/events/[eventId]/status.js';
import * as cloneRoute from '../functions/manage/api/events/[eventId]/clone.js';
import * as seasonRoute from '../functions/manage/api/orgs/[orgId]/season.js';
import * as summaryRoute from '../functions/manage/api/orgs/[orgId]/summary.js';

const root = fileURLToPath(new URL('..', import.meta.url));
let passed = 0;
const t = async (name, fn) => { await fn(); passed++; console.log('PASS', name); };

// Minimal D1 over node:sqlite. `upTo` stops before a migration file, to act
// like a database where the FL-56 migration hasn't run yet.
function d1({ skip = null } = {}) {
  const db = new DatabaseSync(':memory:');
  const dir = join(root, 'migrations');
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    if (skip && f.startsWith(skip)) continue;
    db.exec(readFileSync(join(dir, f), 'utf8'));
  }
  const stmt = (sql, args = []) => ({
    sql, args,
    bind(...a) { return stmt(sql, a); },
    async first() { return db.prepare(sql).get(...args) ?? null; },
    async all() { return { results: db.prepare(sql).all(...args) }; },
    async run() { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
    _run() { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
  });
  return {
    raw: db,
    prepare: (sql) => stmt(sql),
    async batch(list) {
      db.exec('BEGIN');
      try { const out = list.map((s) => s._run()); db.exec('COMMIT'); return out; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}

const ORGANIZER = (orgId) => ({ owner: false, orgIds: [orgId], email: 'org@example.test' });
const OWNER = { owner: true, orgIds: [], email: 'owner@example.test' };

function ctx(db, { params = {}, body, access, method = 'POST', url = 'https://fairwayslive.com/api/x' } = {}) {
  return {
    env: { DB: db },
    params,
    data: { access },
    request: new Request(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }),
  };
}

function seedOrg(db, id, plan, endsOn = null) {
  db.raw.prepare("INSERT INTO organizations (id, slug, name, created_at, group_plan) VALUES (?, ?, ?, '2026-12-01T00:00:00Z', ?)")
    .run(id, `slug-${id}`, `Org ${id}`, plan);
  if (endsOn) db.raw.prepare('UPDATE organizations SET plan_ends_on = ? WHERE id = ?').run(endsOn, id);
  db.raw.prepare("INSERT INTO courses (id, org_id, name) VALUES (?, ?, 'Course')").run(`c-${id}`, id);
  for (let h = 1; h <= 18; h++) {
    db.raw.prepare('INSERT INTO course_holes (id, course_id, hole_number, par) VALUES (?, ?, ?, 4)').run(`ch-${id}-${h}`, `c-${id}`, h);
  }
}

async function create(db, orgId, slug, access) {
  const res = await eventsRoute.onRequestPost(ctx(db, {
    params: { orgId }, access,
    body: { name: `Event ${slug}`, slug, holes: 18, course_id: `c-${orgId}`, enabled_games: ['stroke_play'] },
  }));
  return { status: res.status, data: await res.json() };
}

async function setStatus(db, eventId, status, access) {
  const res = await statusRoute.onRequestPost(ctx(db, { params: { eventId }, access, body: { status } }));
  return { status: res.status, data: await res.json() };
}

async function clone(db, eventId, slug, access, extra = {}) {
  const res = await cloneRoute.onRequestPost(ctx(db, { params: { eventId }, access, body: { slug, name: `Clone ${slug}`, ...extra } }));
  return { status: res.status, data: await res.json() };
}

function addChildRound(db, parentId, orgId, id) {
  db.raw.prepare(
    "INSERT INTO events (id, org_id, course_id, slug, name, holes, status, created_at, parent_event_id) VALUES (?, ?, ?, ?, 'Round 2', 18, 'draft', '2026-12-02T00:00:00Z', ?)"
  ).run(id, orgId, `c-${orgId}`, `r2-${id}`, parentId);
}

// ---- pure rules ----

await t('founding open through the end of March 1, 2027 Central time', () => {
  // 2027-03-01 23:59 CST = 2027-03-02 05:59 UTC.
  assert.equal(foundingOpen(new Date('2027-03-02T05:59:00Z')), true);
  // 2027-03-02 00:00 CST = 06:00 UTC.
  assert.equal(foundingOpen(new Date('2027-03-02T06:00:00Z')), false);
  assert.equal(foundingOpen(new Date('2026-12-18T21:00:00Z')), true);
  assert.equal(FOUNDING.price, 995);
  assert.equal(FOUNDING.bookBy, '2027-03-01');
});

await t('Central date follows daylight saving', () => {
  assert.equal(ctToday(new Date('2027-07-01T04:59:00Z')), '2027-06-30'); // CDT, UTC-5
  assert.equal(ctToday(new Date('2027-07-01T05:00:00Z')), '2027-07-01');
  assert.equal(ctToday(new Date('2027-01-01T05:59:00Z')), '2026-12-31'); // CST, UTC-6
});

await t('nonprofit prices and plans', () => {
  assert.equal(nonprofitPrice('outing'), 249);
  assert.equal(nonprofitPrice('outing_onsite'), 449);
  assert.equal(nonprofitPrice('course_season'), 1200);
  for (const id of ['group_free', 'foursome', 'crew', 'league', 'full', 'nope']) assert.equal(nonprofitPrice(id), null);
});

await t('new plans are outing and course plans, not group plans', () => {
  for (const id of ['outing', 'outing_onsite', 'course_season']) {
    assert.ok(GROUP_PLANS[id], id);
    assert.equal(GROUP_PLANS[id].group, false);
    assert.equal(GROUP_PLANS[id].players, null);
    assert.equal(GROUP_PLANS[id].extras, true);
    assert.equal(planFor(id).id, id);
    assert.deepEqual(PLAN_FEATURES[id], PLAN_FEATURES.full, `${id} has Full access features`);
    assert.equal(settleDefault(id), false, `${id} tally off by default like outings`);
  }
  assert.equal(GROUP_PLANS.outing.price, 299);
  assert.equal(GROUP_PLANS.outing_onsite.price, 499);
  assert.equal(GROUP_PLANS.course_season.price, 1500);
  assert.equal(GROUP_PLANS.outing.event_limit, 1);
  assert.equal(GROUP_PLANS.course_season.season_end, true);
  assert.deepEqual(Object.keys(PLAN_FEATURES).sort(), Object.keys(GROUP_PLANS).sort());
});

await t('dates, season state and labels', () => {
  assert.equal(cleanDate('2027-10-31'), '2027-10-31');
  assert.equal(cleanDate('2027-02-30'), null);
  assert.equal(cleanDate('10/31/2027'), null);
  assert.equal(cleanDate(20271031), null);
  assert.equal(defaultSeasonEnd(new Date('2027-05-01T12:00:00Z')), '2027-10-31');
  assert.equal(defaultSeasonEnd(new Date('2027-11-01T12:00:00Z')), '2028-10-31');
  assert.equal(defaultSeasonEnd(new Date('2027-11-01T04:00:00Z')), '2027-10-31', 'still Oct 31 in Central time');
  assert.equal(seasonState('2027-10-31', new Date('2027-08-31T17:00:00Z')), 'on');
  assert.equal(seasonState('2027-10-31', new Date('2027-09-01T17:00:00Z')), 'ending');
  assert.equal(seasonState('2027-10-31', new Date('2027-10-31T17:00:00Z')), 'ending');
  assert.equal(seasonState('2027-10-31', new Date('2027-11-01T17:00:00Z')), 'ended');
  assert.equal(seasonState(null), 'on');
  assert.equal(endsWithin('2027-10-31', 30, new Date('2027-10-01T17:00:00Z')), true);
  assert.equal(endsWithin('2027-10-31', 30, new Date('2027-09-30T17:00:00Z')), false);
  assert.equal(endsWithin('2027-10-31', 30, new Date('2027-11-01T17:00:00Z')), false);
  assert.equal(longDate('2027-10-31'), 'Oct 31, 2027');
  assert.equal(shortDate('2027-10-31'), 'Oct 31');
});

await t('home page Course Season copy by date', () => {
  assert.equal(seasonCardNote(new Date('2027-02-01T12:00:00Z')), FOUNDING_LINE);
  assert.equal(seasonCardNote(new Date('2027-03-02T06:00:00Z')), null);
  // FL-92: same large price on the card and in the form, and both prices in both.
  const [form, card] = [seasonOption(new Date('2027-02-01T12:00:00Z')), seasonCardPrice(new Date('2027-02-01T12:00:00Z'))];
  assert.equal(form.price, '$995');
  assert.equal(card.price, form.price);
  assert.ok(form.sub.includes('$1,500') && form.sub.includes('March 1'), form.sub);
  assert.ok(card.per.includes('$1,500') && card.per.includes('April 1 to October 31'), card.per);
  const after = seasonOption(new Date('2027-03-02T06:00:00Z'));
  assert.equal(after.price, '$1,500');
  assert.ok(!JSON.stringify(after).includes('995'), 'no $995 after the cutoff');
  assert.deepEqual(seasonCardPrice(new Date('2027-03-02T06:00:00Z')), { price: '$1,500', per: 'April 1 to October 31' });
});

await t('public pages: prices from the pricing rules, no town, founding rate only while it is on', () => {
  for (const f of ['Landing', 'Courses', 'Pricing', 'Outings', 'Groups', 'Trips', 'Book']) {
    const src = readFileSync(join(root, `src/pages/${f}.jsx`), 'utf8').replace('Your founding rate of $995 for the 2027 season is noted.', '');
    assert.ok(!/Peoria|Edwards|Weaver Ridge|miles/i.test(src), `${f}: no town or distance in public copy`);
    assert.ok(!/\$(995|1,500|299|499|249|449|1,200)/.test(src), `${f}: no price typed in by hand`);
  }
  const season = (now) => planList(now).find((p) => p.id === 'season');
  const before = season(new Date('2027-02-01T18:00:00Z')); const after = season(new Date('2027-03-02T06:00:00Z'));
  assert.deepEqual([before.price, before.per], ['$995', 'for 2027']);
  assert.match(before.plus, /March 1, 2027\. \$1,500 after that/);
  assert.equal(after.price, '$1,500');
  assert.ok(!JSON.stringify(after).includes('995'));
  assert.equal(SEASON_ONSITE_DAYS, 1);
  assert.equal(EXTRA_ONSITE_DAY, 250);
  assert.equal(SEASON_ONSITE_LINE, 'One on-site event day included, extra days $250 each');
  assert.ok(before.items.includes(SEASON_ONSITE_LINE));
  assert.ok(!/Peoria|miles/i.test(ONSITE_LINE + FOUNDING_LINE));
});

// ---- routes ----

await t('Outing: one event plus one test draft, one goes live', async () => {
  const db = d1();
  seedOrg(db, 'o1', 'outing');
  const a = ORGANIZER('o1');
  const e1 = await create(db, 'o1', 'ev1', a);
  assert.equal(e1.status, 201, JSON.stringify(e1.data));
  assert.equal((await setStatus(db, e1.data.id, 'live', a)).status, 200);
  const draft = await create(db, 'o1', 'test-draft', a);
  assert.equal(draft.status, 201, 'one test draft allowed');
  const third = await create(db, 'o1', 'ev3', a);
  assert.equal(third.status, 403);
  assert.equal(third.data.error, OUTING_LIMIT_NOTE);
  assert.equal(third.data.plan_limit, true);
  assert.equal(third.data.book_plan, 'outing');
  const live2 = await setStatus(db, draft.data.id, 'live', a);
  assert.equal(live2.status, 403, 'test draft cannot go live while the event is live');
  assert.equal(live2.data.book_plan, 'outing');
  // Round 2 of the multi-day event is part of it: allowed.
  addChildRound(db, e1.data.id, 'o1', 'r2');
  assert.equal((await setStatus(db, 'r2', 'live', a)).status, 200, 'multi-day round goes live');
  // Completing and reopening the same event is fine.
  assert.equal((await setStatus(db, e1.data.id, 'completed', a)).status, 200);
  assert.equal((await setStatus(db, e1.data.id, 'live', a)).status, 200, 'reopen the same event');
  // A completed event still counts against a second one.
  assert.equal((await setStatus(db, e1.data.id, 'completed', a)).status, 200);
  assert.equal((await setStatus(db, draft.data.id, 'live', a)).status, 403, 'completed event still counts');
  // Review guy: putting the played event back to draft doesn't free a second.
  assert.equal((await setStatus(db, e1.data.id, 'draft', a)).status, 200);
  assert.equal((await setStatus(db, draft.data.id, 'live', a)).status, 403, 'played event back in draft still counts');
  // ...nor does a played round 2 alone, or scores alone.
  db.raw.prepare("UPDATE events SET status = 'draft' WHERE id = 'r2'").run();
  db.raw.prepare("INSERT INTO teams (id, event_id, team_name, access_token, created_at) VALUES ('tm-r2', 'r2', 'T', 'tok-r2-xx', '2026-12-02T00:00:00Z')").run();
  db.raw.prepare("INSERT INTO hole_scores (id, team_id, hole_number, strokes, updated_at) VALUES ('hs-r2', 'tm-r2', 1, 4, '2026-12-02T00:00:00Z')").run();
  assert.equal((await setStatus(db, draft.data.id, 'live', a)).status, 403, 'a scored round counts');
  db.raw.prepare("UPDATE events SET status = 'completed' WHERE id = ?").run(e1.data.id);
  // Clone and rematch are new events.
  const cl = await clone(db, e1.data.id, 'clone1', a);
  assert.equal(cl.status, 403);
  assert.equal(cl.data.book_plan, 'outing');
  const rm = await clone(db, e1.data.id, 'rematch1', a, { copy_teams: true });
  assert.equal(rm.status, 403);
  // Reads stay open.
  const list = await eventsRoute.onRequestGet(ctx(db, { params: { orgId: 'o1' }, access: a, method: 'GET' }));
  assert.equal(list.status, 200);
  // Owner goes past it.
  assert.equal((await create(db, 'o1', 'owner-ev', OWNER)).status, 201);
  assert.equal((await setStatus(db, draft.data.id, 'live', OWNER)).status, 200);
  assert.equal((await clone(db, e1.data.id, 'owner-clone', OWNER)).status, 201);
});

await t('Outing + On-site: same limit, books its own plan', async () => {
  const db = d1();
  seedOrg(db, 'o2', 'outing_onsite');
  const a = ORGANIZER('o2');
  assert.equal((await create(db, 'o2', 'a', a)).status, 201);
  assert.equal((await create(db, 'o2', 'b', a)).status, 201);
  const c = await create(db, 'o2', 'c', a);
  assert.equal(c.status, 403);
  assert.equal(c.data.book_plan, 'outing_onsite');
});

await t('Course Season: ended season adds nothing and opens nothing; reads stay', async () => {
  const db = d1();
  seedOrg(db, 'cs', 'course_season', '2026-10-31');
  const a = ORGANIZER('cs');
  // Owner made an event before; it's still there.
  const old = await create(db, 'cs', 'old', OWNER);
  assert.equal(old.status, 201);
  const made = await create(db, 'cs', 'new', a);
  assert.equal(made.status, 403);
  assert.equal(made.data.renew, true);
  assert.equal(made.data.error, 'Your Course Season ended on Oct 31, 2026. Every event and result is still here. Renew to set up new events.');
  const live = await setStatus(db, old.data.id, 'live', a);
  assert.equal(live.status, 403);
  assert.equal(live.data.renew, true);
  assert.equal((await clone(db, old.data.id, 'cl', a)).status, 403);
  const list = await eventsRoute.onRequestGet(ctx(db, { params: { orgId: 'cs' }, access: a, method: 'GET' }));
  assert.equal(list.status, 200);
  // A season that hasn't ended has no event limit.
  db.raw.prepare("UPDATE organizations SET plan_ends_on = '2099-10-31' WHERE id = 'cs'").run();
  for (const s of ['x1', 'x2', 'x3']) assert.equal((await create(db, 'cs', s, a)).status, 201);
  assert.equal((await setStatus(db, old.data.id, 'live', a)).status, 200);
});

await t('Existing Full access and group orgs are unchanged', async () => {
  const db = d1();
  seedOrg(db, 'f', 'full');
  seedOrg(db, 'g', 'league');
  for (const id of ['f', 'g']) {
    const a = ORGANIZER(id);
    for (const s of ['a', 'b', 'c']) {
      const r = await create(db, id, s, a);
      assert.equal(r.status, 201, `${id} ${s}`);
      assert.equal((await setStatus(db, r.data.id, 'live', a)).status, 200);
    }
  }
});

await t('Owner-only plan end date and founding flag', async () => {
  const db = d1();
  seedOrg(db, 'p', 'full');
  const a = ORGANIZER('p');
  const patch = (body, access) => seasonRoute.onRequestPatch(ctx(db, { params: { orgId: 'p' }, access, body, method: 'PATCH' }));
  assert.equal((await patch({ plan_ends_on: '2027-10-31' }, a)).status, 403);
  assert.equal((await patch({ plan_founding: true }, a)).status, 403);
  assert.equal((await patch({ group_plan: 'course_season' }, a)).status, 403);
  assert.equal((await patch({ plan_ends_on: '2027-02-30' }, OWNER)).status, 400);
  assert.equal((await patch({ plan_founding: 'yes' }, OWNER)).status, 400);
  // Picking Course Season fills Oct 31.
  assert.equal((await patch({ group_plan: 'course_season' }, OWNER)).status, 200);
  const terms = await loadPlanTerms(db, 'p');
  assert.equal(terms.plan_ends_on, defaultSeasonEnd());
  assert.equal((await patch({ plan_ends_on: '2027-10-31', plan_founding: true }, OWNER)).status, 200);
  const row = db.raw.prepare('SELECT group_plan, plan_ends_on, plan_founding FROM organizations WHERE id = ?').get('p');
  assert.equal(row.group_plan, 'course_season');
  assert.equal(row.plan_ends_on, '2027-10-31');
  assert.equal(row.plan_founding, 1);
  // Re-picking Course Season keeps a date that's set.
  await patch({ group_plan: 'course_season' }, OWNER);
  assert.equal(db.raw.prepare('SELECT plan_ends_on FROM organizations WHERE id = ?').get('p').plan_ends_on, '2027-10-31');
  // Clearing.
  assert.equal((await patch({ plan_ends_on: null }, OWNER)).status, 200);
  assert.equal(db.raw.prepare('SELECT plan_ends_on FROM organizations WHERE id = ?').get('p').plan_ends_on, null);
  // GET and summary carry the terms.
  await patch({ plan_ends_on: '2027-10-31' }, OWNER);
  const g = await seasonRoute.onRequestGet(ctx(db, { params: { orgId: 'p' }, access: a, method: 'GET' }));
  const gd = await g.json();
  assert.equal(gd.plan_ends_on, '2027-10-31');
  assert.equal(gd.plan_founding, true);
  assert.ok(['on', 'ending', 'ended'].includes(gd.season_state));
  const s = await summaryRoute.onRequestGet(ctx(db, { params: { orgId: 'p' }, access: a, method: 'GET' }));
  const sd = await s.json();
  assert.equal(sd.plan.id, 'course_season');
  assert.equal(sd.plan_ends_on, '2027-10-31');
  assert.equal(sd.top_events, 0);
});

await t('Before the migration: no end date, no break; date field says not switched on', async () => {
  const db = d1({ skip: '0033_' });
  seedOrg2(db, 'pre', 'course_season');
  const a = ORGANIZER('pre');
  const r = await create(db, 'pre', 'e1', a);
  assert.equal(r.status, 201, 'no end date means no season limit');
  assert.equal((await setStatus(db, r.data.id, 'live', a)).status, 200);
  const patch = (body) => seasonRoute.onRequestPatch(ctx(db, { params: { orgId: 'pre' }, access: OWNER, body, method: 'PATCH' }));
  assert.equal((await patch({ plan_ends_on: '2027-10-31' })).status, 503);
  assert.equal((await patch({ group_plan: 'course_season' })).status, 200, 'plan still saves');
  const terms = await loadPlanTerms(db, 'pre');
  assert.deepEqual(terms, { plan_ends_on: null, plan_founding: false, ready: false });
  const s = await summaryRoute.onRequestGet(ctx(db, { params: { orgId: 'pre' }, access: a, method: 'GET' }));
  assert.equal(s.status, 200);
  assert.equal(await checkEventLimit({ env: { DB: db }, data: { access: a } }, 'pre', 'create'), null);
});

function seedOrg2(db, id, plan) {
  db.raw.prepare("INSERT INTO organizations (id, slug, name, created_at, group_plan) VALUES (?, ?, ?, '2026-12-01T00:00:00Z', ?)")
    .run(id, `slug-${id}`, `Org ${id}`, plan);
  db.raw.prepare("INSERT INTO courses (id, org_id, name) VALUES (?, ?, 'Course')").run(`c-${id}`, id);
  for (let h = 1; h <= 18; h++) {
    db.raw.prepare('INSERT INTO course_holes (id, course_id, hole_number, par) VALUES (?, ?, ?, 4)').run(`ch-${id}-${h}`, `c-${id}`, h);
  }
}

console.log(`\nAll ${passed} pricing rule tests passed`);
