// FL-106: a booking, a Free round and a season are made once, however often the
// button is pressed on bad signal. Runs the real routes and the phone's own key.
// Run: node tests/press-once.test.mjs
import assert from 'node:assert/strict';
import { onRequestPost as addSeason } from '../functions/manage/api/orgs/[orgId]/season.js';
import { pressDone, pressKey } from '../src/lib/pressKey.js';
import { CREW, TWO, count, key, newIp, same, t, world } from './helpers/press-world.mjs';

// ── FL-106: a Free round ─────────────────────────────────────────────
await t('Free round: pressed again, arrived twice at once, or late: one round and its code', async () => {
  const w = world(); const body = { ...TWO, once: key() }; const ip = newIp();
  const first = await w.start(body, { ip }); assert.equal(first.status, 201);
  for (let i = 0; i < 6; i++) same(first, await w.start(body, { ip })); // asking again never runs into the limit of 3 an hour
  assert.equal(w.many('events'), 1); assert.equal(first.plan, undefined);
  const v = world(); const all = await Promise.all([1, 2].map(() => v.start({ ...TWO, once: key() }))); // the same names on two phones
  assert.deepEqual(all.map((r) => r.status), [201, 201]); assert.equal(v.many('events'), 2); assert.notEqual(all[0].scorer_url, all[1].scorer_url);
});

// ── FL-106: a booking ────────────────────────────────────────────────
await t('booking: pressed again gives the same booking and the same start link, one mail, one row', async () => {
  for (const pkg of ['Group: Foursome', 'Trip pass', 'Group: League', 'Outing', 'Not sure yet']) {
    const w = world(); const body = { ...CREW, package: pkg, once: key() };
    const first = await w.book(body); assert.equal(first.status, 201);
    const again = await w.book(body, { ip: newIp() }); // another network: wifi to mobile
    assert.equal(again.status, 200); assert.equal(again.id, first.id); assert.equal(again.start_token, first.start_token); assert.equal(again.start_note, first.start_note); assert.equal(again.plan, first.plan);
    assert.equal(!!first.start_token, pkg === 'Group: Foursome' || pkg === 'Trip pass', pkg);
    assert.equal(w.many('leads'), 1); assert.equal(w.mails.length, 1);
    if (again.start_token) assert.equal((await w.start({ ...TWO, held_token: again.start_token, once: key() })).status, 201);
  }
});

await t('booking: at the same moment, in any order, from one network or two', async () => {
  for (let i = 0; i < 30; i++) {
    const w = world(); const body = { ...CREW, once: key() }; const ip = newIp();
    const all = await Promise.all([ip, i % 2 ? ip : newIp(), newIp()].map((x) => w.book(body, { ip: x })));
    assert.deepEqual(all.map((r) => r.status).sort(), [200, 200, 201]);
    assert.equal(new Set(all.map((r) => r.start_token)).size, 1, JSON.stringify(all)); assert.ok(all[0].start_token);
    assert.equal(w.many('leads'), 1); assert.equal(w.mails.length, 1);
  }
});

await t('booking: a typo put right between the presses is the same booking, put right', async () => {
  const w = world(); const once = key();
  await w.book({ ...CREW, email: 'mkie@example.test', notes: 'Hi', once });
  const r = await w.book({ ...CREW, notes: 'Hi', once, changed: true }); assert.equal(r.status, 200); assert.ok(r.start_token);
  assert.equal(w.many('leads'), 1);
  const [row] = w.rows('SELECT * FROM leads'); assert.equal(row.email, 'mike@example.test'); assert.equal(row.notes, 'Hi\n[Sent first as] email: mkie@example.test');
  assert.equal(w.mails.length, 2); assert.match(w.mails[1], /Booking request changed/);
  // The first press arrives only now: it doesn't put the typo back.
  const late = await w.book({ ...CREW, email: 'mkie@example.test', notes: 'Hi', once }); assert.equal(late.status, 200);
  assert.equal(w.rows('SELECT email FROM leads')[0].email, 'mike@example.test'); assert.equal(w.mails.length, 2);
  // Pressed once more with nothing new: no third mail.
  assert.equal((await w.book({ ...CREW, notes: 'Hi', once, changed: true })).start_token, r.start_token); assert.equal(w.mails.length, 2);
  // Changed again: what it said before stays readable.
  await w.book({ ...CREW, organization: 'Wednesday Crew', once, changed: true });
  assert.equal(w.rows('SELECT notes FROM leads')[0].notes, '[Sent first as] email: mkie@example.test / group or event: Tuesday Crew; note: Hi');
});

await t('booking: changed over and over: five times a day, then it asks for an email', async () => {
  const w = world(); const once = key(); await w.book({ ...CREW, once }); const all = [];
  for (let i = 0; i < 8; i++) all.push((await w.book({ ...CREW, notes: `n${i}`, once, changed: true })).status);
  assert.deepEqual(all, [200, 200, 200, 200, 200, 429, 429, 429]); assert.equal(w.mails.length, 6); assert.equal(w.many('leads'), 1);
  assert.equal((await w.book({ ...CREW, notes: 'n4', once, changed: true })).status, 200, 'the same words again are no change');
});

await t('booking: another plan picked between the presses', async () => {
  const w = world(); const once = key();
  const a = await w.book({ ...CREW, once }); assert.ok(a.start_token);
  const o = await w.book({ ...CREW, package: 'Outing', once, changed: true }); assert.equal(o.start_token, undefined);
  assert.equal((await w.start({ ...TWO, held_token: a.start_token, once: key() })).status, 410, 'the Crew link went with the Crew booking');
  const f = await w.book({ ...CREW, package: 'Group: Foursome', once, changed: true }); assert.equal(f.plan, 'foursome');
  assert.equal((await w.start({ ...TWO, held_token: f.start_token, once: key() })).plan, 'foursome'); assert.equal(w.many('leads'), 1);
  // Its group is playing: the booking stays as it is, and no new link.
  const late = await w.book({ ...CREW, organization: 'Other', once, changed: true }); assert.equal(late.start_token, undefined); assert.equal(late.start_note, 'repeat');
  assert.equal(w.rows('SELECT organization FROM leads')[0].organization, 'Tuesday Crew');
});

await t('two bookings on purpose are two; the limits on play-now stay', async () => {
  const w = world(); const ip = newIp();
  const a = await w.book({ ...CREW, once: key() }, { ip }); assert.ok(a.start_token);
  const b = await w.book({ ...CREW, once: key() }); assert.equal(b.status, 201); assert.equal(b.start_token, undefined); assert.equal(b.start_note, 'repeat', 'same email');
  const twoB = { ...CREW, email: 'other@example.test', once: key() };
  const c = await w.book(twoB, { ip }); assert.equal(c.start_token, undefined, 'same network'); assert.equal(c.start_note, undefined);
  assert.equal((await w.book(twoB, { ip })).start_token, undefined, 'asking again doesn\u2019t get past it');
  // Nor does changing to an email that has a group.
  const d = { ...CREW, email: 'third@example.test', once: key() }; assert.ok((await w.book(d)).start_token);
  const e = await w.book({ ...d, email: CREW.email, changed: true }); assert.equal(e.start_token, undefined); assert.equal(e.start_note, 'repeat');
  assert.equal(w.many('leads'), 4);
  const old = await w.book({ ...CREW, email: 'old@example.test' }); assert.equal(old.status, 201, 'a page from before');
});

// ── FL-106: a season ─────────────────────────────────────────────────
await t('season: pressed again, or twice at once: one season; another organization never gets it', async () => {
  const w = world();
  w.DB.raw.exec("INSERT INTO organizations (id, slug, name, group_plan) VALUES ('o1', 'one', 'One', 'league'), ('o2', 'two', 'Two', 'league')");
  const add = (org, body) => w.call(addSeason, body, { params: { orgId: org } });
  const mine = (o) => w.many('seasons WHERE org_id = ?', o);
  const body = { name: 'Spring', points_mode: 'beat_field', picked_only: true, once: key() };
  const a = await add('o1', body); assert.equal(a.status, 201);
  const b = await add('o1', body); assert.equal(b.status, 200); assert.equal(b.id, a.id); assert.equal(b.existing, true); assert.equal(mine('o1'), 1);
  const other = await add('o2', body); assert.equal(other.status, 201); assert.notEqual(other.id, a.id);
  const both = await Promise.all([1, 2].map(() => add('o1', { ...body, once: body.once.split('').reverse().join('') })));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 201]); assert.equal(mine('o1'), 2);
  await add('o1', { name: 'Spring' }); await add('o1', { name: 'Spring' }); assert.equal(mine('o1'), 4, 'two on purpose, and pages from before');
});

// ── The phone's half ─────────────────────────────────────────────────
await t('the phone: one key until the answer is in, kept over a reload, gone after', () => {
  const store = {}; globalThis.window = { sessionStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } } };
  const a = pressKey('start', 'Mike,Dave'); assert.match(a.key, /^[A-Za-z0-9]{40}$/); assert.equal(a.changed, false);
  assert.deepEqual(pressKey('start', 'Mike,Dave'), a); assert.ok(!JSON.stringify(store).includes('Mike'));
  assert.notEqual(pressKey('start', 'Mike,Tom').key, a.key, 'other names, another round');
  pressDone('start'); assert.deepEqual(store, {});
  const b = pressKey('booking', '1', { stick: true }); const c = pressKey('booking', '2', { stick: true });
  assert.deepEqual(c, { key: b.key, changed: true }); assert.equal(pressKey('booking', '1', { stick: true }).changed, true, 'the server may have either');
  assert.notEqual(pressKey('booking', '1', { stick: true, nowMs: Date.now() + 13 * 3600000 }).key, b.key);
  window.sessionStorage = new Proxy({}, { get() { throw new Error('blocked'); } });
  pressDone('start'); const d = pressKey('start', 'x'); assert.equal(pressKey('start', 'x').key, d.key, 'works where nothing can be stored');
  delete globalThis.window;
});
console.log(count());
