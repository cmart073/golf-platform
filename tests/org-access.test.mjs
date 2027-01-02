// Organizer logins: route rules and who may see what.
// Run with: node tests/org-access.test.mjs
import assert from 'node:assert/strict';
import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { routeScope, resolveOwner, resolveMember, checkScope } from '../functions/_org_access.js';
import { onRequestPost as addMember, seatCap } from '../functions/owner/api/members/index.js';

let failed = 0;
const queue = [];
const test = (name, fn) => queue.push([name, fn]);

test('route rules', () => {
  const s = (p, m) => routeScope(p, m);
  assert.deepEqual(s('/manage/api/me'), { kind: 'any' });
  assert.deepEqual(s('/manage/api/orgs', 'GET'), { kind: 'any' });
  assert.deepEqual(s('/manage/api/orgs', 'POST'), { kind: 'none' });
  assert.deepEqual(s('/manage/api/orgs/org_a1/events', 'POST'), { kind: 'org', id: 'org_a1' });
  assert.deepEqual(s('/manage/api/orgs/org_a1/seasons/s1', 'DELETE'), { kind: 'org', id: 'org_a1' });
  assert.deepEqual(s('/manage/api/events/evt_9/teams/tm_1/unlock', 'POST'), { kind: 'event', id: 'evt_9' });
  assert.deepEqual(s('/manage/api/courses/catalog'), { kind: 'any' });
  assert.deepEqual(s('/manage/api/courses/crs_1', 'GET'), { kind: 'course', id: 'crs_1' });
  assert.deepEqual(s('/manage/api/courses/crs_1', 'PATCH'), { kind: 'course', id: 'crs_1' });
  // Not in the customers' API: owner work, a new route nobody listed, and
  // anything outside /manage/api.
  for (const p of ['leads', 'settings/course-data', 'members', 'free-retention', 'something-new', 'orgs/../leads', '']) assert.equal(s(`/manage/api/${p}`).kind, 'none', p);
  for (const p of ['/owner/api/orgs', '/owner/api/orgs/org_a1', '/api/admin/orgs', '/x/manage/api/orgs', '/manage/apiorgs']) assert.equal(s(p).kind, 'none', p);
});

// Every customer route file must map to a rule on purpose, so a new route is
// never opened by accident and never shut without notice.
test('every customer route has a rule', () => {
  const files = [];
  const walk = (d) => readdirSync(d).forEach((f) => { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : files.push(p); });
  walk('functions/manage/api');
  assert.ok(files.length > 40, 'routes found');
  for (const f of files) {
    if (!f.endsWith('.js') || f.endsWith('[[path]].js') || f.endsWith('_middleware.js')) continue;
    const route = '/' + f.replace(/^functions\//, '').replace(/\.js$/, '').replace(/\/index$/, '').replace(/\[[^\]]+\]/g, 'X');
    assert.notEqual(routeScope(route, 'GET').kind, 'none', `${route} has no rule in functions/_org_access.js, so it answers "not found"`);
  }
});

function fakeDb({ owners = [], members = [], events = {}, courses = {} } = {}) {
  const admin = new Map(owners.map((e) => [e, 'owner']));
  return {
    admin,
    prepare(sql) {
      const st = { a: [] };
      st.bind = (...a) => { st.a = a; return st; };
      st.first = async () => {
        if (/COUNT\(\*\) AS n FROM admin_users/.test(sql)) return { n: [...admin.values()].filter((r) => r === 'owner').length };
        if (/COUNT\(\*\) AS n FROM org_members/.test(sql)) return { n: members.length };
        if (/FROM admin_users WHERE email/.test(sql)) return admin.has(st.a[0]) ? { role: admin.get(st.a[0]) } : null;
        if (/FROM events WHERE id/.test(sql)) return events[st.a[0]] ? { org_id: events[st.a[0]] } : null;
        if (/FROM courses c WHERE c.id/.test(sql)) return courses[st.a[1]] ? { id: st.a[1] } : null;
        return null;
      };
      st.all = async () => ({ results: /FROM org_members/.test(sql) ? members.filter((m) => m.email === st.a[0]).map((m) => ({ org_id: m.org_id })) : [] });
      st.run = async () => { if (/INSERT OR IGNORE INTO admin_users/.test(sql) && !admin.has(st.a[0])) admin.set(st.a[0], 'owner'); return {}; };
      return st;
    },
  };
}

test('on localhost, first person in becomes the owner; the next does not', async () => {
  const db = fakeDb();
  const a = await resolveOwner(db, 'Chris@Example.com', {}, { allowBootstrap: true });
  assert.equal(a.owner, true);
  assert.equal(a.claimed, true);
  const b = await resolveOwner(db, 'someone@else.com', {}, { allowBootstrap: true });
  assert.equal(b.owner, false);
});

test('ADMIN_EMAILS names the owners and stops the first-in claim', async () => {
  const db = fakeDb();
  const a = await resolveOwner(db, 'stranger@x.com', { ADMIN_EMAILS: 'boss@x.com' });
  assert.equal(a.owner, false);
  assert.equal(db.admin.size, 0);
  assert.equal((await resolveOwner(db, 'BOSS@x.com', { ADMIN_EMAILS: 'boss@x.com' })).owner, true);
});

test('FL-43: no owner row and organizers exist: nobody is made owner', async () => {
  const db = fakeDb({ members: [{ email: 'pat@club.com', org_id: 'org_a' }] });
  const stranger = await resolveOwner(db, 'stranger@x.com');
  assert.equal(stranger.owner, false);
  assert.equal(stranger.ownerMissing, true);
  assert.equal(db.admin.size, 0, 'nothing inserted');
  assert.equal((await resolveOwner(db, 'pat@club.com')).owner, false);
  const pat = await resolveMember(db, 'Pat@Club.com');
  assert.deepEqual(pat.orgIds, ['org_a'], 'FL-85: organizers keep their own organization');
  assert.equal(await checkScope(db, pat, { kind: 'org', id: 'org_a' }), null);
  assert.equal(db.admin.size, 0);
});

test('FL-85: away from localhost, an empty database still makes nobody owner', async () => {
  const db = fakeDb();
  const a = await resolveOwner(db, 'first@x.com');
  assert.equal(a.owner, false);
  assert.equal(a.ownerMissing, true);
  assert.equal(db.admin.size, 0);
});

test('FL-43: ADMIN_EMAILS set and no owner row: listed email is owner, another email is not inserted', async () => {
  const db = fakeDb({ members: [{ email: 'pat@club.com', org_id: 'org_a' }] });
  assert.equal((await resolveOwner(db, 'boss@x.com', { ADMIN_EMAILS: 'boss@x.com' })).owner, true);
  assert.equal((await resolveOwner(db, 'pat@club.com', { ADMIN_EMAILS: 'boss@x.com' })).owner, false);
  assert.equal(db.admin.size, 0);
});

test('FL-85: the owner list is a secret, not a wrangler.toml value (repo is public)', async () => {
  const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  assert.ok(!/^\s*(ADMIN_EMAILS|OWNER_EMAILS|MAIL_TO_ADDRESS)\s*=/m.test(toml), 'owner list or mail address written in wrangler.toml');
  assert.equal((await resolveOwner(fakeDb({}), 'boss@x.com', { OWNER_EMAILS: 'boss@x.com' })).owner, true);
});

test('organizer sees only their organization', async () => {
  const db = fakeDb({ owners: ['chris@x.com'], members: [{ email: 'pat@club.com', org_id: 'org_a' }], events: { evt_a: 'org_a', evt_b: 'org_b' }, courses: { crs_b: 'org_b' } });
  const pat = await resolveMember(db, 'pat@club.com');
  assert.deepEqual(pat, { email: 'pat@club.com', owner: false, orgIds: ['org_a'] });
  assert.equal(await checkScope(db, pat, { kind: 'org', id: 'org_a' }), null);
  assert.equal((await checkScope(db, pat, { kind: 'org', id: 'org_b' })).status, 403);
  assert.equal(await checkScope(db, pat, { kind: 'event', id: 'evt_a' }), null);
  assert.equal((await checkScope(db, pat, { kind: 'event', id: 'evt_b' })).status, 403);
  assert.equal((await checkScope(db, pat, { kind: 'none' })).status, 404);
  assert.equal(await checkScope(db, pat, { kind: 'course', id: 'crs_b' }), null);
  const nobody = await resolveMember(db, 'nobody@x.com');
  assert.equal((await checkScope(db, nobody, { kind: 'any' })).status, 403);
  // FL-91: the owner has no special rights in the customer area.
  const chris = await resolveMember(db, 'chris@x.com');
  assert.equal(chris.owner, false);
  assert.equal((await checkScope(db, chris, { kind: 'event', id: 'evt_b' })).status, 403);
  for (const scope of [{ kind: 'event', id: 'evt_b' }, { kind: 'org', id: 'org_b' }]) assert.equal((await checkScope(db, { ...pat, owner: true }, scope)).status, 403, 'an owner flag changes nothing here');
});

test('organizer logins stop at the Access seat cap', async () => {
  const emails = new Set(['a@x.com', 'b@x.com']);
  let inserted = 0;
  const db = { prepare(sql) {
    const st = { a: [] };
    st.bind = (...a) => { st.a = a; return st; };
    st.first = async () => {
      if (/FROM organizations/.test(sql)) return { id: 'org_a', name: 'A' };
      if (/COUNT\(\*\)/.test(sql)) return { n: emails.size };
      if (/SELECT 1 AS k/.test(sql)) return emails.has(st.a[0]) ? { k: 1 } : null;
      return null; // not in this org yet
    };
    st.run = async () => { inserted++; emails.add(st.a[2]); return {}; };
    return st;
  } };
  const post = (email) => addMember({ env: { DB: db, ACCESS_SEAT_CAP: '3' }, request: new Request('https://x/owner/api/members', { method: 'POST', body: JSON.stringify({ org_id: 'org_a', email }) }) });
  assert.equal((await post('c@x.com')).status, 201);
  assert.equal((await post('d@x.com')).status, 409);
  assert.equal((await post('a@x.com')).status, 201, 'an email that already has a seat can join another org');
  assert.equal(inserted, 2);
  assert.equal(seatCap({}), 45);
});

for (const [name, fn] of queue) {
  try { await fn(); console.log('PASS', name); }
  catch (e) { failed++; console.log('FAIL', name, '\n  ', e.message); }
}
if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nAll organizer access tests passed');
