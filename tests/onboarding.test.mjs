// FL-42: onboarding checklist on booking requests + runbook prices.
// Run with: node tests/onboarding.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ONBOARDING_KEYS, parseOnboarding, applyOnboarding, onboardingCount } from '../functions/_onboarding.js';
import { onRequestPatch, onRequestGet } from '../functions/api/admin/leads.js';
import { routeScope } from '../functions/_org_access.js';

let failed = 0;
const queue = [];
const test = (name, fn) => queue.push([name, fn]);
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

function fakeDb({ hasColumn = true, rows = { l1: { onboarding_json: null } } } = {}) {
  return {
    rows,
    prepare(sql) {
      const st = { a: [] };
      st.bind = (...a) => { st.a = a; return st; };
      st.first = async () => {
        if (/onboarding_json/.test(sql) && !hasColumn) throw new Error('D1_ERROR: no such column: onboarding_json');
        return rows[st.a[0]] ? { ...rows[st.a[0]] } : null;
      };
      st.run = async () => { if (/UPDATE leads SET onboarding_json/.test(sql)) rows[st.a[1]].onboarding_json = st.a[0]; return {}; };
      st.all = async () => ({ results: Object.entries(rows).map(([id, r]) => (hasColumn ? { id, ...r } : { id })) });
      return st;
    },
  };
}
const patch = (db, body) => onRequestPatch({ env: { DB: db }, request: new Request('https://x/api/admin/leads', { method: 'PATCH', body: JSON.stringify(body) }) });

test('8 fixed steps', () => {
  assert.deepEqual(ONBOARDING_KEYS, ['org', 'organizer', 'plan', 'access', 'login_tested', 'welcome_sent', 'invoice_sent', 'invoice_paid']);
  const empty = parseOnboarding(null);
  assert.equal(onboardingCount(empty), 0);
  assert.equal(onboardingCount(parseOnboarding('not json')), 0);
});

test('unknown key and non-boolean are refused', async () => {
  const db = fakeDb();
  assert.equal((await patch(db, { id: 'l1', onboarding: { hack: true } })).status, 400);
  assert.equal((await patch(db, { id: 'l1', onboarding: { org: 'yes' } })).status, 400);
  assert.equal((await patch(db, { id: 'l1', onboarding: [] })).status, 400);
  assert.equal((await patch(db, { id: 'l1', onboarding: {} })).status, 400);
  assert.equal(db.rows.l1.onboarding_json, null, 'nothing written');
  assert.equal(applyOnboarding(null, { org: 1 }).error, 'Onboarding step org must be true or false');
});

test('round trip: tick two, untick one, read back', async () => {
  const db = fakeDb();
  let r = await patch(db, { id: 'l1', onboarding: { org: true, organizer: true } });
  assert.equal(r.status, 200);
  const at = (await r.json()).onboarding.org.at;
  assert.ok(at);
  r = await patch(db, { id: 'l1', onboarding: { org: true, organizer: false } });
  const ob = (await r.json()).onboarding;
  assert.equal(ob.org.at, at, 're-ticking keeps the first time');
  assert.deepEqual(ob.organizer, { done: false, at: null });
  const list = await (await onRequestGet({ env: { DB: db }, request: new Request('https://x/api/admin/leads') })).json();
  assert.equal(list[0].onboarding.org.done, true);
  assert.equal(onboardingCount(list[0].onboarding), 1);
  assert.equal('onboarding_json' in list[0], false);
  assert.equal((await patch(db, { id: 'nope', onboarding: { org: true } })).status, 404);
});

test('before migration 0034: PATCH says not switched on, GET has no onboarding field', async () => {
  const db = fakeDb({ hasColumn: false });
  const r = await patch(db, { id: 'l1', onboarding: { org: true } });
  assert.equal(r.status, 409);
  assert.match((await r.json()).error, /not switched on/);
  const list = await (await onRequestGet({ env: { DB: db }, request: new Request('https://x/api/admin/leads') })).json();
  assert.equal(list[0].onboarding, undefined);
});

test('Approve ticking is best effort: no column means no tick and no error', async () => {
  const { tickApproved } = await import('../functions/_onboarding.js');
  const db = fakeDb({ hasColumn: false });
  assert.equal(await tickApproved(db, 'l1', { access: { automatic: true }, welcome: { sent: true } }), null);
});

test('status PATCH still works', async () => {
  const db = fakeDb();
  assert.equal((await patch(db, { id: 'l1', status: 'booked' })).status, 200);
  assert.equal((await patch(db, { id: 'l1', status: 'bogus' })).status, 400);
});

test('leads route is owner only (organizers get 403 from the middleware)', () => {
  assert.equal(routeScope('/api/admin/leads', 'PATCH').kind, 'owner');
});

test('migration is additive', () => {
  const sql = read('migrations/0034_lead_onboarding.sql').replace(/--.*$/gm, '');
  assert.match(sql, /ALTER TABLE leads ADD COLUMN onboarding_json TEXT/);
  assert.doesNotMatch(sql, /\b(DROP|DELETE|RENAME|UPDATE)\b/i);
});

test('runbook names every plan and price the home page shows', () => {
  const landing = read('src/pages/Landing.jsx');
  const block = landing.slice(landing.indexOf('const PLAN_OPTIONS'), landing.indexOf('];', landing.indexOf('const PLAN_OPTIONS')));
  const plans = [...block.matchAll(/name: '([^']+)', price: '(\$[0-9,]+)'/g)].map((m) => [m[1], m[2]]);
  assert.ok(plans.length >= 7, 'found the plan list');
  const runbook = read('docs/runbook.md');
  for (const [name, price] of plans) {
    assert.ok(runbook.includes(name), `runbook names ${name}`);
    if (price !== '$0') assert.ok(runbook.includes(`${name} (${price}`), `runbook shows ${name} at ${price}`);
  }
  assert.ok(runbook.includes('$995'), 'founding rate');
  assert.ok(read('docs/README.md').includes('runbook.md'), 'docs index links the runbook');
});

for (const [name, fn] of queue) {
  try { await fn(); console.log('PASS', name); }
  catch (e) { failed++; console.log('FAIL', name, '\n  ', e.message); }
}
if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nAll onboarding tests passed');
