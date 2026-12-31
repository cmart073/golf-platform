// FL-54: booking form founding rate, course and town, nonprofit and EIN.
// Runs the real lead route against an in-memory SQLite built from every
// migration, and once without the FL-54 migration.
// Run: node tests/lead-fields.test.mjs
import { EMPTY, PLAN_IDS, bookingBody } from '../src/lib/booking.js';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { cleanEin, foundingOpen } from '../functions/_pricing.js';
import { onRequestPost, leadExtras } from '../functions/api/public/lead.js';
import { onRequestGet as adminLeads } from '../functions/api/admin/leads.js';

const root = fileURLToPath(new URL('..', import.meta.url));
let passed = 0;
const t = async (name, fn) => { await fn(); passed++; console.log('PASS', name); };

function d1({ skip = null } = {}) {
  const db = new DatabaseSync(':memory:');
  const dir = join(root, 'migrations');
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    if (skip && f.startsWith(skip)) continue;
    db.exec(readFileSync(join(dir, f), 'utf8'));
  }
  const stmt = (sql, args = []) => ({
    bind(...a) { return stmt(sql, a); },
    async first() { return db.prepare(sql).get(...args) ?? null; },
    async all() { return { results: db.prepare(sql).all(...args) }; },
    async run() { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
  });
  return { raw: db, prepare: (sql) => stmt(sql), async batch(list) { return Promise.all(list.map((s) => s.run())); } };
}

let ipN = 1;
async function post(db, body) {
  const req = new Request('https://fairwayslive.com/api/public/lead', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': `203.0.113.${ipN++}` },
    body: JSON.stringify(body),
  });
  const res = await onRequestPost({ request: req, env: { DB: db }, data: {} });
  return { status: res.status, data: await res.json() };
}

const base = (pkg, extra = {}) => ({ package: pkg, name: 'Pat Doe', email: `pat${ipN}@example.test`, phone: '555-0100', organization: 'Spring Scramble', ...extra });
const row = (db, id) => db.raw.prepare('SELECT * FROM leads WHERE id = ?').get(id);

await t('EIN cleaner', () => {
  assert.equal(cleanEin('12-3456789'), '12-3456789');
  assert.equal(cleanEin('123456789'), '12-3456789');
  assert.equal(cleanEin(' 12 3456789 '), '12-3456789');
  assert.equal(cleanEin('12-345678'), null);
  assert.equal(cleanEin('ab-cdefghi'), null);
  assert.equal(cleanEin('1-23456789'), null);
  assert.equal(cleanEin(null), null);
});

await t('founding decided by the server date, Central time', () => {
  const before = new Date('2027-03-02T05:59:00Z');
  const after = new Date('2027-03-02T06:00:00Z');
  assert.equal(leadExtras('Course Season', {}, before).founding, 1);
  assert.equal(leadExtras('Course Season', {}, after).founding, 0);
  assert.equal(leadExtras('Outing', { founding: 1 }, before).founding, 0, 'body cannot claim founding');
  assert.equal(leadExtras('Group: Foursome', { nonprofit: true }).nonprofit, 0, 'no nonprofit on group plans');
  assert.equal(leadExtras('Outing', { nonprofit: 'true' }).nonprofit, 0, 'only a real true counts');
  assert.equal(leadExtras('Outing', { ein: '12-3456789' }).ein, null, 'EIN only with nonprofit');
});

await t('Course Season booking saved with founding; Chris sees the chip data', async () => {
  const db = d1();
  const r = await post(db, base('Course Season', { course: 'Pine Hills' }));
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(row(db, r.data.id).founding, foundingOpen() ? 1 : 0);
  const list = await adminLeads({ request: new Request('https://fairwayslive.com/api/admin/leads'), env: { DB: db } });
  const rows = await list.json();
  assert.equal(rows[0].founding, foundingOpen() ? 1 : 0);
  assert.ok('nonprofit' in rows[0] && 'ein' in rows[0]);
});

await t('Outing + On-site needs course and town; Outing does not', async () => {
  const db = d1();
  const no = await post(db, base('Outing + On-site'));
  assert.equal(no.status, 400);
  assert.equal(no.data.error, 'Add the course name and town so I can confirm the on-site day.');
  const blank = await post(db, base('Outing + On-site', { course: '   ' }));
  assert.equal(blank.status, 400);
  const yes = await post(db, base('Outing + On-site', { course: 'Pine Hills, Springfield' }));
  assert.equal(yes.status, 201);
  assert.equal(row(db, yes.data.id).course, 'Pine Hills, Springfield');
  const outing = await post(db, base('Outing'));
  assert.equal(outing.status, 201);
});

await t('nonprofit and EIN', async () => {
  const db = d1();
  const bad = await post(db, base('Outing', { nonprofit: true, ein: '12-34' }));
  assert.equal(bad.status, 400);
  assert.equal(bad.data.error, "EIN looks like 12-3456789. Leave it empty if you'd rather send your letter.");
  const good = await post(db, base('Outing', { nonprofit: true, ein: '123456789' }));
  assert.equal(good.status, 201);
  const g = row(db, good.data.id);
  assert.equal(g.nonprofit, 1);
  assert.equal(g.ein, '12-3456789');
  assert.equal(g.founding, 0);
  const letter = await post(db, base('Course Season', { course: 'Pine Hills', nonprofit: true, ein: '' }));
  assert.equal(letter.status, 201);
  assert.equal(row(db, letter.data.id).nonprofit, 1);
  assert.equal(row(db, letter.data.id).ein, null);
  const group = await post(db, base('Group: Foursome', { nonprofit: true, ein: '12-3456789' }));
  assert.equal(group.status, 201);
  assert.equal(row(db, group.data.id).nonprofit, 0);
  assert.equal(row(db, group.data.id).ein, null);
  const claim = await post(db, base('Outing', { founding: 1 }));
  assert.equal(row(db, claim.data.id).founding, 0, 'body founding ignored');
});

await t('before the FL-54 migration: booking saves, details go in the notes', async () => {
  const db = d1({ skip: '0033_' });
  const r = await post(db, base('Course Season', { course: 'Pine Hills', nonprofit: true, ein: '12-3456789', notes: 'Hi' }));
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const n = row(db, r.data.id).notes;
  assert.ok(n.startsWith('Hi\n'));
  assert.ok(n.includes('[Nonprofit, EIN 12-3456789]'));
  if (foundingOpen()) assert.ok(n.includes('[Founding rate 2027]'));
});

await t('the booking page never sends founding, keeps the one-business-day line', () => {
  const src = readFileSync(join(root, 'src/pages/Book.jsx'), 'utf8');
  for (const id of PLAN_IDS) assert.ok(!('founding' in bookingBody({ ...EMPTY, nonprofit: true }, id)), 'form must not send founding');
  assert.ok(src.includes('I write back within one business day'));
  assert.ok(src.includes('We\u2019re a nonprofit or park district. {nonprofitLine(id)}'));
  assert.ok(src.includes('Your founding rate of $995 for the 2027 season is noted.'));
  assert.ok(src.includes("'Course name, town'"));
});

console.log(`\nAll ${passed} lead field tests passed`);
