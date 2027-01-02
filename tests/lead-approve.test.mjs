// FL-55: Chris approves a paid booking; the site sets up the account and
// emails the customer the welcome. Runs the real routes against an in-memory
// SQLite built from every migration, with a fake mail Worker.
// Run: node tests/lead-approve.test.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { onRequestPost as approve } from '../functions/owner/api/leads/[leadId]/approve.js';
import { onRequestPost as resend } from '../functions/owner/api/leads/[leadId]/welcome.js';
import {
  welcomeEmail, mailtoLink, packageInfo, invoiceAmount, foundingEligible, addToOrganizersGroup, sendWelcome, APPROVE_PLANS, nonprofitBooked,
} from '../functions/_welcome.js';
import { routeScope, checkScope } from '../functions/_org_access.js';
import { defaultSeasonEnd, nonprofitPrice, NONPROFIT_PACKAGES, FOUNDING } from '../functions/_pricing.js';

const root = fileURLToPath(new URL('..', import.meta.url));
let passed = 0;
const t = async (name, fn) => { await fn(); passed++; console.log('PASS', name); };

function d1() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  const dir = join(root, 'migrations');
  for (const f of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) db.exec(readFileSync(join(dir, f), 'utf8'));
  db.exec("DELETE FROM organizations WHERE id = 'org_demo_00000001'");
  const stmt = (sql, args = []) => ({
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
      try { const out = list.map(s => s._run()); db.exec('COMMIT'); return out; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}

function seedLead(db, id, over = {}) {
  const l = { name: 'Tara Smith', email: 'tara@example.test', organization: 'Lions Club Outing', package: 'Outing', source: null, nonprofit: 0, created_at: '2026-12-18T20:00:00.000Z', ...over };
  db.raw.prepare('INSERT INTO leads (id, name, email, organization, package, status, source, nonprofit, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, l.name, l.email, l.organization, l.package, 'new', l.source, l.nonprofit, l.created_at);
}

function mailWorker() {
  const sent = [];
  return {
    sent,
    async fetch(url, init) {
      sent.push({ url, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ sent: true, message_id: '<m1@fairwayslive.com>' }), { status: 200, headers: { 'content-type': 'application/json' } });
    },
  };
}

function ctx(db, leadId, body, { host = 'fairwayslive.com', owner = true, mail = mailWorker(), env = {}, origin } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (origin) headers.Origin = origin;
  return {
    request: new Request(`https://${host}/owner/api/leads/${leadId}/approve`, { method: 'POST', headers, body: JSON.stringify(body) }),
    env: { DB: db, MAIL_WORKER: mail, ...env },
    params: { leadId },
    data: { access: { email: owner ? 'owner@example.test' : 'org@example.test', owner, orgIds: owner ? [] : ['org_x'] } },
    mail,
  };
}

const good = { name: 'Lions Club Outing', slug: 'lions-club', plan: 'full', email: 'tara@example.test' };

await t('approve route is owner only (organizers are refused)', async () => {
  // Not in the customers' API at all (FL-91); tests/areas.test.mjs covers the owner area's lock.
  for (const p of ['/manage/api/leads/lead_1/approve', '/manage/api/leads/lead_1/welcome', '/owner/api/leads/lead_1/approve']) {
    assert.deepEqual(routeScope(p, 'POST'), { kind: 'none' });
  }
  const deny = await checkScope(null, { owner: false, orgIds: ['org_x'] }, { kind: 'none' });
  assert.equal(deny.status, 404);
  const db = d1(); seedLead(db, 'lead_1');
  const res = await approve(ctx(db, 'lead_1', good, { owner: false }));
  assert.equal(res.status, 403);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM organizations').get().n, 0);
});

await t('approve makes the org, organizer login and books the lead in one go', async () => {
  const db = d1(); seedLead(db, 'lead_1');
  const c = ctx(db, 'lead_1', good);
  const res = await approve(c);
  assert.equal(res.status, 201);
  const r = await res.json();
  const org = db.raw.prepare('SELECT * FROM organizations WHERE id = ?').get(r.org.id);
  assert.equal(org.slug, 'lions-club');
  assert.equal(org.group_plan, 'full');
  assert.equal(org.season_tracking, 0);
  const m = db.raw.prepare('SELECT * FROM org_members WHERE org_id = ?').all(r.org.id);
  assert.deepEqual(m.map(x => [x.email, x.role]), [['tara@example.test', 'organizer']]);
  const lead = db.raw.prepare('SELECT status, org_id FROM leads WHERE id = ?').get('lead_1');
  assert.deepEqual({ ...lead }, { status: 'booked', org_id: r.org.id });
  assert.equal(r.invoice, null); // FL-104: the price of the plan picked, and Full access has no set price
  assert.equal(r.welcome.sent, true);
  assert.equal(r.access.automatic, true);
  // FL-42: Approve ticks the steps it did; login test and invoice stay open.
  const ob = JSON.parse(db.raw.prepare('SELECT onboarding_json FROM leads WHERE id = ?').get('lead_1').onboarding_json);
  for (const k of ['org', 'organizer', 'plan', 'access', 'welcome_sent']) assert.equal(ob[k].done, true, k);
  for (const k of ['login_tested', 'invoice_sent', 'invoice_paid']) assert.equal(ob[k].done, false, k);
  assert.equal(r.onboarding.org.done, true);
});

await t('the welcome goes only to the booking\'s own address, from the mail Worker\'s welcome path', async () => {
  const db = d1(); seedLead(db, 'lead_1');
  const c = ctx(db, 'lead_1', { ...good, email: 'other-person@example.test' });
  const r = await (await approve(c)).json();
  assert.equal(c.mail.sent.length, 1);
  assert.equal(c.mail.sent[0].url, 'https://fairways-mail/welcome');
  assert.equal(c.mail.sent[0].body.to, 'tara@example.test');
  assert.match(c.mail.sent[0].body.text, /other-person@example\.test/); // their sign-in email
  assert.equal(r.organizer, 'other-person@example.test');
});

await t('a second approve is refused and makes nothing', async () => {
  const db = d1(); seedLead(db, 'lead_1');
  assert.equal((await approve(ctx(db, 'lead_1', good))).status, 201);
  const again = await approve(ctx(db, 'lead_1', { ...good, slug: 'lions-2' }));
  assert.equal(again.status, 409);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM organizations').get().n, 1);
});

await t('a taken web address is refused and nothing is half made', async () => {
  const db = d1(); seedLead(db, 'lead_1'); seedLead(db, 'lead_2', { email: 'b@example.test' });
  await approve(ctx(db, 'lead_1', good));
  const res = await approve(ctx(db, 'lead_2', { ...good, email: 'b@example.test' }));
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /web address/);
  assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM org_members WHERE email = 'b@example.test'").get().n, 0);
  assert.equal(db.raw.prepare("SELECT status FROM leads WHERE id = 'lead_2'").get().status, 'new');
});

await t('upgrade requests, bad input, other sites and missing leads are refused', async () => {
  const db = d1();
  seedLead(db, 'up_1', { source: 'season_upgrade', package: 'Group: Foursome' });
  assert.equal((await approve(ctx(db, 'up_1', good))).status, 409);
  seedLead(db, 'lead_1');
  assert.equal((await approve(ctx(db, 'lead_1', { ...good, plan: 'group_free' }))).status, 400);
  assert.equal((await approve(ctx(db, 'lead_1', { ...good, email: 'nope' }))).status, 400);
  assert.equal((await approve(ctx(db, 'lead_1', { ...good, name: ' ' }))).status, 400);
  assert.equal((await approve(ctx(db, 'lead_1', good, { origin: 'https://evil.example' }))).status, 403);
  assert.equal((await approve(ctx(db, 'nope', good))).status, 404);
});

await t('group plans switch their season on and get the group welcome', async () => {
  const db = d1(); seedLead(db, 'lead_1', { package: 'Group: Crew', organization: 'Tuesday Crew' });
  const c = ctx(db, 'lead_1', { name: 'Tuesday Crew', slug: 'tuesday-crew', plan: 'crew', email: 'tara@example.test' });
  const r = await (await approve(c)).json();
  const org = db.raw.prepare('SELECT group_plan, season_tracking FROM organizations WHERE id = ?').get(r.org.id);
  assert.deepEqual({ ...org }, { group_plan: 'crew', season_tracking: 1 });
  assert.match(c.mail.sent[0].body.text, /Your Crew group is ready/);
  assert.equal(r.invoice, 79);
});

await t('no send off the live site, or when Chris unticks it; mailto is still offered', async () => {
  const db = d1(); seedLead(db, 'lead_1'); seedLead(db, 'lead_2', { email: 'b@example.test' });
  const c1 = ctx(db, 'lead_1', good, { host: 'golf-platform.pages.dev' });
  const r1 = await (await approve(c1)).json();
  assert.equal(r1.welcome.skipped, 'not the live site');
  assert.equal(c1.mail.sent.length, 0);
  assert.match(r1.mailto, /^mailto:tara%40example\.test\?subject=/);
  const c2 = ctx(db, 'lead_2', { ...good, slug: 'two', email: 'b@example.test', send_email: false });
  const r2 = await (await approve(c2)).json();
  assert.equal(r2.welcome.skipped, 'not sent');
  assert.equal(c2.mail.sent.length, 0);
});

await t('a failed send is reported with its code and the booking stays set up', async () => {
  const db = d1(); seedLead(db, 'lead_1');
  const failing = { async fetch() { return new Response(JSON.stringify({ error: 'Recipient not allowed', code: 'E_RECIPIENT_PLAN_RESTRICTED' }), { status: 502 }); } };
  const r = await (await approve(ctx(db, 'lead_1', good, { mail: failing }))).json();
  assert.equal(r.welcome.code, 'E_RECIPIENT_PLAN_RESTRICTED');
  assert.equal(db.raw.prepare("SELECT status FROM leads WHERE id = 'lead_1'").get().status, 'booked');
  const thrower = { async fetch() { throw new Error('down'); } };
  assert.equal((await sendWelcome({ env: { MAIL_WORKER: thrower }, request: new Request('https://fairwayslive.com/x') }, { to: 'a@b.co', subject: 's', text: 't' })).error, 'down');
});

await t('send welcome again uses the booking\'s own address and needs an approved booking', async () => {
  const db = d1(); seedLead(db, 'lead_1'); seedLead(db, 'lead_2', { email: 'b@example.test' });
  await approve(ctx(db, 'lead_1', good));
  const c = ctx(db, 'lead_1', {});
  const r = await (await resend(c)).json();
  assert.equal(r.welcome.sent, true);
  assert.equal(c.mail.sent[0].body.to, 'tara@example.test');
  assert.equal((await resend(ctx(db, 'lead_2', {}))).status, 409);
  assert.equal((await resend(ctx(db, 'lead_1', {}, { owner: false }))).status, 403);
});

await t('welcome text: plain, sign-in steps, invoice line, no other customer data', () => {
  const { subject, text } = welcomeEmail({ name: 'Tara Smith', email: 'tara@example.test', orgName: 'Lions\r\nBcc: x@y.z', plan: 'full' });
  assert.equal(subject, 'Your Fairways Live account is ready');
  assert.match(text, /^Hi Tara,/);
  assert.match(text, /https:\/\/fairwayslive\.com\/manage/);
  assert.match(text, /one-time code/);
  assert.match(text, /invoice comes separately from chris@fairwayslive\.com/);
  assert.ok(!/\r/.test(text));
  assert.ok(!text.includes('Lions\n'));
  assert.ok(!/<|http:\/\//.test(text));
  assert.equal(welcomeEmail({ name: '<script>', email: 'a@b.co', orgName: 'X', plan: 'crew' }).text.split('\n')[0], 'Hi,');
  const link = mailtoLink('tara@example.test', { subject, text });
  assert.ok(!link.includes('\n'));
});

await t('plan and invoice table follows the pricing section', () => {
  assert.equal(packageInfo('Group: League').plan, 'league');
  assert.equal(packageInfo('Not sure yet').plan, 'full');
  assert.equal(invoiceAmount('Outing + On-site'), 499);
  assert.equal(invoiceAmount('Course Season'), 1500);
  assert.equal(invoiceAmount('Course Season', { founding: true }), 995);
  assert.equal(invoiceAmount('Outing'), 299);
  assert.equal(invoiceAmount('Outing', { nonprofit: true }), 249);
  assert.equal(invoiceAmount('Outing + On-site', { nonprofit: true }), 449);
  assert.equal(invoiceAmount('Course Season', { nonprofit: true }), 1200);
  assert.equal(invoiceAmount('Course Season', { nonprofit: true, founding: true }), 995, 'nonprofit never stacks with founding');
  assert.equal(invoiceAmount('Group: Foursome', { nonprofit: true }), 29, 'no nonprofit price on group plans');
  assert.equal(invoiceAmount('Not sure yet'), null);
  assert.ok(foundingEligible({ created_at: '2027-02-28T12:00:00Z' }));
  assert.ok(!foundingEligible({ created_at: '2027-03-03T12:00:00Z' }));
  assert.ok(!APPROVE_PLANS.includes('group_free'));
});

// FL-97: the booking says whether it is a nonprofit; the panel and the server
// start from that, and what the owner chose always wins.
await t('FL-97: a nonprofit booking is known by its own answer, on the plans that have that price', () => {
  for (const pkg of NONPROFIT_PACKAGES) {
    assert.equal(nonprofitBooked({ package: pkg, nonprofit: 1 }), true, pkg);
    assert.equal(nonprofitBooked({ package: pkg, nonprofit: 0 }), false, pkg);
    assert.equal(nonprofitBooked({ package: pkg, nonprofit: null }), false, pkg);
    assert.equal(nonprofitBooked({ package: pkg }), false, pkg);
  }
  for (const pkg of ['Group: Foursome', 'Group: Crew', 'Group: League', 'Trip pass', 'Not sure yet', '', null]) {
    assert.equal(nonprofitBooked({ package: pkg, nonprofit: 1 }), false, String(pkg));
  }
  assert.equal(nonprofitBooked(null), false);
});

await t('FL-97: every nonprofit and founding price on an invoice is the one in the pricing rules', () => {
  for (const pkg of NONPROFIT_PACKAGES) {
    assert.equal(invoiceAmount(pkg, { nonprofit: true }), nonprofitPrice(packageInfo(pkg).plan), pkg);
    assert.ok(invoiceAmount(pkg, { nonprofit: true }) < invoiceAmount(pkg), pkg);
  }
  for (const pkg of ['Group: Foursome', 'Group: Crew', 'Group: League', 'Trip pass']) {
    assert.equal(invoiceAmount(pkg, { nonprofit: true }), invoiceAmount(pkg), pkg);
  }
  assert.equal(invoiceAmount('Course Season'), FOUNDING.standard);
  assert.equal(invoiceAmount('Course Season', { founding: true }), FOUNDING.price);
});

await t('FL-97: Approve keeps what the owner chose, and falls back to the booking when no choice is sent', async () => {
  const cases = [
    ['Outing', 1, undefined, 249], ['Outing', 1, true, 249], ['Outing', 1, false, 299],
    ['Outing', 0, undefined, 299], ['Outing', 0, true, 249], ['Outing', 0, false, 299],
    ['Outing + On-site', 1, undefined, 449], ['Outing + On-site', 1, false, 499], ['Outing + On-site', 0, undefined, 499],
    ['Course Season', 1, undefined, 1200], ['Group: Crew', 1, undefined, 79],
  ];
  for (const [i, [pkg, booked, chosen, want]] of cases.entries()) {
    const db = d1(); seedLead(db, 'lead_1', { package: pkg, nonprofit: booked });
    const { plan, ...body } = good;
    const r = await (await approve(ctx(db, 'lead_1', { ...body, send_email: false, ...(chosen === undefined ? {} : { nonprofit: chosen }) }))).json();
    assert.equal(r.invoice, want, `case ${i}: ${pkg}, booked ${booked}, chosen ${chosen}`);
  }
});

await t('Access step: automatic without a token; adds one email and keeps the rest', async () => {
  assert.deepEqual(await addToOrganizersGroup({}, 'a@b.co'), { automatic: true });
  const calls = [];
  const env = { CF_ACCESS_TOKEN: 'tok', CF_ACCOUNT_ID: 'a'.repeat(32), ACCESS_ORGANIZERS_GROUP_ID: 'grp-1234-5678' };
  const group = { name: 'Organizers', include: [{ email: { email: 'old@example.test' } }, { email_domain: { domain: 'x.test' } }], exclude: [], require: [] };
  const fake = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null, auth: init.headers?.Authorization });
    return new Response(JSON.stringify({ success: true, result: group }), { status: 200 });
  };
  assert.deepEqual(await addToOrganizersGroup(env, 'New@Example.test', fake), { added: true });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].method, 'PUT');
  assert.match(calls[1].url, /\/access\/groups\/grp-1234-5678$/);
  assert.deepEqual(calls[1].body.include, [...group.include, { email: { email: 'new@example.test' } }]);
  assert.equal(calls[1].body.name, 'Organizers');
  calls.length = 0;
  assert.deepEqual(await addToOrganizersGroup(env, 'old@example.test', fake), { already: true });
  assert.equal(calls.length, 1);
  const bad = async () => new Response('{}', { status: 403 });
  const r = await addToOrganizersGroup(env, 'a@b.co', bad);
  assert.match(r.error, /403/);
  assert.ok(!JSON.stringify(r).includes('tok'));
});

// FL-82: the booked package picks the plan, so FL-56's one-event rule and the
// Course Season end date apply without Chris changing the select by hand.
await t('FL-82: outing and season packages start on their own plan ids', async () => {
  assert.equal(packageInfo('Outing').plan, 'outing');
  assert.equal(packageInfo('Outing + On-site').plan, 'outing_onsite');
  assert.equal(packageInfo('Course Season').plan, 'course_season');
  assert.equal(packageInfo('Not sure yet').plan, 'full');
  assert.equal(packageInfo('').plan, 'full');
  for (const p of ['outing', 'outing_onsite', 'course_season', 'full']) assert.ok(APPROVE_PLANS.includes(p), p);
});

await t('FL-82: approving an Outing with no plan sent makes an Outing org (no end date)', async () => {
  const db = d1(); seedLead(db, 'lead_1');
  const { plan, ...noPlan } = good;
  const res = await approve(ctx(db, 'lead_1', noPlan));
  assert.equal(res.status, 201);
  const r = await res.json();
  assert.equal(r.org.plan, 'outing');
  assert.equal(r.org.plan_ends_on, null);
  const org = db.raw.prepare('SELECT group_plan, season_tracking, plan_ends_on, plan_founding FROM organizations WHERE id = ?').get(r.org.id);
  assert.deepEqual({ ...org }, { group_plan: 'outing', season_tracking: 0, plan_ends_on: null, plan_founding: 0 });
});

await t('FL-82: Outing + On-site with no plan sent gets outing_onsite', async () => {
  const db = d1(); seedLead(db, 'lead_1', { package: 'Outing + On-site' });
  const { plan, ...noPlan } = good;
  const r = await (await approve(ctx(db, 'lead_1', noPlan))).json();
  assert.equal(db.raw.prepare('SELECT group_plan FROM organizations WHERE id = ?').get(r.org.id).group_plan, 'outing_onsite');
});

await t('FL-82: Course Season gets its Oct 31 end and the founding flag only from a true box', async () => {
  const db = d1(); seedLead(db, 'lead_1', { package: 'Course Season', organization: 'Weaver Ridge' });
  const base = { name: 'Weaver Ridge', slug: 'weaver-ridge', email: 'tara@example.test', send_email: false };
  const r = await (await approve(ctx(db, 'lead_1', { ...base, founding: true }))).json();
  const org = db.raw.prepare('SELECT group_plan, plan_ends_on, plan_founding FROM organizations WHERE id = ?').get(r.org.id);
  assert.equal(org.group_plan, 'course_season');
  assert.match(org.plan_ends_on, /^\d{4}-10-31$/);
  assert.equal(org.plan_ends_on, defaultSeasonEnd());
  assert.equal(r.org.plan_ends_on, org.plan_ends_on);
  assert.equal(org.plan_founding, 1);
  assert.equal(r.invoice, 995);

  seedLead(db, 'lead_2', { package: 'Course Season', email: 'b@example.test' });
  const r2 = await (await approve(ctx(db, 'lead_2', { ...base, slug: 'cs-2', email: 'b@example.test', founding: 'yes', plan_ends_on: '2099-01-01' }))).json();
  const o2 = db.raw.prepare('SELECT plan_ends_on, plan_founding FROM organizations WHERE id = ?').get(r2.org.id);
  assert.equal(o2.plan_founding, 0);
  assert.equal(o2.plan_ends_on, defaultSeasonEnd());
});

await t('FL-82: Chris can still pick Full access by hand for a season booking', async () => {
  const db = d1(); seedLead(db, 'lead_1', { package: 'Course Season' });
  const r = await (await approve(ctx(db, 'lead_1', { ...good, plan: 'full', founding: true, send_email: false }))).json();
  const org = db.raw.prepare('SELECT group_plan, plan_ends_on, plan_founding FROM organizations WHERE id = ?').get(r.org.id);
  assert.deepEqual({ ...org }, { group_plan: 'full', plan_ends_on: null, plan_founding: 0 });
});

console.log(`\n${passed} passed`);
