// FL-84: the phone's side of scoring with no signal (src/offline). Runs the
// real code against a pretend server whose signal the test controls.
// Run: node tests/offline-outbox.test.mjs
import assert from 'node:assert/strict';
import { phone, stored } from './fake-idb.mjs';

let passed = 0;
const t = async (name, fn) => { try { await fn(); passed += 1; } catch (e) { console.error(`FAIL ${name}`); throw e; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, what, ms = 4000) => {
  const end = Date.now() + ms;
  while (!(await f())) { if (Date.now() > end) throw new Error(`never happened: ${what}`); await sleep(5); }
};

// The pretend server: every request goes to answer(path, body).
let answer = null;
const calls = [];
globalThis.fetch = async (path, o) => {
  const body = o.body ? JSON.parse(o.body) : null;
  calls.push({ path, body });
  const stop = new Promise((_, no) => o.signal?.addEventListener('abort', () => no(new TypeError('aborted'))));
  const r = await Promise.race([answer(path, body), stop]);
  return new Response(JSON.stringify(r.body ?? {}), { status: r.status || 200, headers: { 'Content-Type': 'application/json' } });
};
const noSignal = () => { throw new TypeError('Failed to fetch'); };
const ok = (path, body) => {
  if (!body) return { body: {} }; // the card itself
  const at = body.scores ? body.scores.map((s) => [`t:${s.team_id}:h:${body.hole_number}`, s.strokes, s.typed_at]) : [[`t:A:h:${body.hole_number}`, body.strokes, body.typed_at]];
  return { body: { success: true, cells: Object.fromEntries(at.map(([c, v, tm]) => [c, { v, t: tm }])) } };
};
const no = (status, error) => ({ status, body: { error } });

const box = await import('../src/offline/outbox.js');
const store = await import('../src/offline/store.js');
const card = { token: 'tok', group: false, event_id: 'ev', team_id: 'A' };
const group = { token: 'grp', group: true, event_id: 'ev', team_id: null };
const cell = (h, team = 'A') => `t:${team}:h:${h}`;
const save = (h, v) => box.save({ card, api: 'hole', hole: h, cells: { [cell(h)]: { v } } });
const saveGroup = (h, scores) => box.save({ card: group, api: 'hole', hole: h, cells: Object.fromEntries(Object.entries(scores).map(([k, v]) => [cell(h, k), { v }])) });
const clean = async () => { answer = ok; await store.editRows((rows) => ({ del: rows.map((r) => r.id) })); await sleep(5); calls.length = 0; };

await t('stored before it is sent', async () => {
  await clean();
  let rowsWhenSent = null;
  answer = async (p, b) => { rowsWhenSent = await store.listRows(); return ok(p, b); };
  const a = await save(1, 5);
  assert.equal(a.sent, true);
  assert.equal(rowsWhenSent.length, 1);
  assert.equal(rowsWhenSent[0].cells[cell(1)].v, 5);
  assert.deepEqual(await store.listRows(), []);
});

await t('no signal: kept, one row per hole, newest number, then sent once', async () => {
  await clean(); answer = noSignal;
  assert.deepEqual(await save(1, 5), { waiting: true });
  await save(1, 6);
  let rows = await store.listRows();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'pending');
  calls.length = 0; answer = ok;
  assert.deepEqual(await box.flush({ token: 'tok' }), { left: [] });
  assert.deepEqual(calls.map((c) => c.body.strokes), [6]);
});

await t('changed while on its way: the new number goes next, never the old one after it', async () => {
  await clean();
  let letGo; const held = new Promise((r) => { letGo = r; });
  answer = async (p, b) => { if (b.strokes === 5) await held; return ok(p, b); };
  const first = save(1, 5);
  await until(() => calls.length === 1, 'first send');
  const second = save(1, 6);
  await sleep(30);
  assert.equal(calls.length, 1, 'the same hole is not sent twice at once');
  letGo();
  await until(async () => !(await store.listRows()).length, 'both in');
  await first; assert.equal((await second).sent, true);
  assert.deepEqual(calls.map((c) => c.body.strokes), [5, 6]);
  assert.ok(calls[1].body.typed_at > calls[0].body.typed_at);
});

await t('a send that lost to another phone does not make the next one look newer', async () => {
  await clean();
  let letGo; const held = new Promise((r) => { letGo = r; });
  const others = Date.now() + 50; // the other phone types 7 after our 6
  answer = async (p, b) => { if (b.strokes === 5) await held; return { body: { cells: { [cell(1)]: { v: 7, t: others } } } }; };
  save(1, 5); await until(() => calls.length === 1, 'send of 5');
  save(1, 6); await sleep(10); letGo();
  await until(async () => !(await store.listRows()).length, 'both decided');
  assert.equal(calls[1].body.strokes, 6);
  assert.ok(calls[1].body.typed_at < others, 'the 6 keeps the time it was typed');
  assert.equal(calls[1].body.base, undefined);
});

await t('changing what is on screen counts as later than it, also on a slow clock', async () => {
  await clean();
  const seen = Date.now() + 9e6;
  await box.save({ card, api: 'hole', hole: 1, cells: { [cell(1)]: { v: 5, seen } } });
  assert.equal(calls[0].body.typed_at, seen + 1);
});

await t('changed while a send is failing: 4, 5, 6 ends as 6', async () => {
  await clean();
  let cut; const held = new Promise((r) => { cut = r; });
  answer = async (p, b) => { if (b.strokes === 4) await held; return noSignal(); };
  save(1, 4); await until(() => calls.length === 1, 'send of 4');
  save(1, 5); await sleep(10); cut(); await sleep(30); save(1, 6); await sleep(10);
  assert.equal((await store.listRows()).length, 1);
  calls.length = 0; answer = ok; await box.flush({ token: 'tok' });
  assert.deepEqual(calls.map((c) => c.body.strokes), [6]);
});

await t('one stuck hole does not hold up the others', async () => {
  await clean(); answer = noSignal; await save(1, 5); await save(2, 6); await save(3, 4);
  calls.length = 0;
  let letGo; const held = new Promise((r) => { letGo = r; });
  answer = async (p, b) => { if (b.hole_number === 1) await held; return ok(p, b); };
  box.drain({ now: true });
  await until(async () => (await store.listRows()).length === 1, 'holes 2 and 3 in');
  assert.equal((await store.listRows())[0].hole, 1);
  letGo(); await until(async () => !(await store.listRows()).length, 'hole 1 in');
});

await t('no signal is tried again for good, never given up on', async () => {
  await clean(); answer = () => no(503, 'busy'); await save(1, 5);
  for (let i = 0; i < 25; i++) await box.drain({ now: true }).then(() => sleep(3));
  const [r] = await store.listRows();
  assert.equal(r.status, 'pending');
  answer = ok; assert.deepEqual(await box.flush({ token: 'tok' }), { left: [] });
});

await t('"too many at once" (429) is a pause, not a refusal', async () => {
  await clean(); answer = () => no(429, 'Too many saves at once');
  assert.deepEqual(await save(1, 5), { waiting: true });
  const n = calls.length;
  await box.drain({ now: true }); await sleep(20);
  assert.equal(calls.length, n, 'waits as the server asked');
  const [r] = await store.listRows();
  assert.equal(r.status, 'pending'); assert.ok(r.hold_until > Date.now());
});

await t('a sign-in page of some wifi is trouble, not a refusal', async () => {
  await clean();
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response('<html>Welcome to Club Wifi</html>', { status: 403, headers: { 'Content-Type': 'text/html' } });
  await save(1, 5);
  globalThis.fetch = real;
  assert.equal((await store.listRows())[0].status, 'pending');
});

await t('refused: kept with the reason, sent when the server says yes', async () => {
  await clean(); answer = () => no(403, 'Event is locked');
  assert.deepEqual(await save(1, 5), { refused: 'Event is locked' });
  let [r] = await store.listRows();
  assert.equal(r.status, 'failed'); assert.equal(r.last_error, 'Event is locked');
  const f = await box.flush({ token: 'tok' }); // what "tap to retry" does
  assert.equal(f.left.length, 1, 'retry does not throw it away');
  answer = ok; await box.drain({ refused: true });
  await until(async () => !(await store.listRows()).length, 'in');
  assert.equal(calls.at(-1).body.strokes, 5);
});

await t('refused, then typed again: only the new number goes', async () => {
  await clean(); answer = () => no(403, 'Event is locked'); await save(1, 5);
  calls.length = 0; answer = ok; await save(1, 6); await box.flush({ token: 'tok' });
  assert.deepEqual(calls.map((c) => c.body.strokes), [6]);
});

await t('group hole: boxes add up, and one bad player does not stop the rest', async () => {
  await clean(); answer = noSignal;
  await saveGroup(1, { A: 4 }); await saveGroup(1, { B: 5 }); await saveGroup(1, { B: 6 });
  const [r] = await store.listRows();
  assert.deepEqual(Object.values(r.cells).map((c) => c.v), [4, 6]);
  calls.length = 0;
  answer = (p, b) => (b.scores.some((s) => s.team_id === 'A') ? no(400, 'Unknown player for this match') : ok(p, b));
  const { left } = await box.flush({ token: 'grp', group: true });
  assert.equal(left.length, 1);
  assert.deepEqual(Object.keys(left[0].cells), [cell(1, 'A')]);
  assert.equal(left[0].status, 'failed');
});

await t('best ball: only the players changed here are marked as typed', async () => {
  await clean();
  await box.save({ card, api: 'players', hole: 2, size: 4, cells: { 't:A:p:2:1': { v: 5 } } });
  const b = calls.at(-1).body;
  assert.deepEqual(b.strokes, [null, 5, null, null]);
  assert.deepEqual(b.typed_at.map((x) => x != null), [false, true, false, false]);
});

await t('a mulligan is sent with one id however often it is tried, in order', async () => {
  await clean(); answer = noSignal;
  const m = (delta) => box.add({ card, api: 'mulligan', lane: 0, body: { player_index: 0, hole_number: 1, delta } });
  await m(1); await m(1); await m(-1);
  calls.length = 0;
  let out = 0; let most = 0;
  answer = async () => { out += 1; most = Math.max(most, out); await sleep(5); out -= 1; return { body: { mulligans: {} } }; };
  await box.flush({ token: 'tok' });
  assert.deepEqual(calls.map((c) => c.body.delta), [1, 1, -1]);
  assert.equal(most, 1, 'one at a time, for one player');
  assert.equal(new Set(calls.map((c) => c.body.op_id)).size, 3);
  answer = () => no(400, 'No mulligans to remove');
  assert.deepEqual(await m(-1), { dropped: 'No mulligans to remove' });
  assert.deepEqual(await store.listRows(), []);
});

await t('new link for the same card: what the old link refused goes along', async () => {
  await clean(); answer = () => no(404, 'Invalid access token'); await save(1, 5);
  answer = ok; calls.length = 0;
  await box.adopt({ event: { id: 'other' }, team: { id: 'A' } }, { token: 'new', group: false });
  await box.adopt({ event: { id: 'ev' }, team: { id: 'B' } }, { token: 'new', group: false });
  assert.equal(calls.length, 0, 'not to another card');
  await box.adopt({ event: { id: 'ev' }, team: { id: 'A' } }, { token: 'new', group: false });
  await until(async () => !(await store.listRows()).length, 'moved and in');
  assert.equal(calls[0].path, '/api/score/new/hole');
  assert.equal(calls[0].body.strokes, 5);
});

await t('new link while the old one is still answering: its "no" does not stop the new one', async () => {
  await clean(); answer = () => no(404, 'Invalid access token'); await save(1, 5);
  let letGo; const held = new Promise((r) => { letGo = r; });
  answer = async (p, b) => { if (p.includes('/tok/')) { await held; return no(404, 'Invalid access token'); } return ok(p, b); };
  calls.length = 0;
  box.drain({ refused: true }); await until(() => calls.length === 1, 'the old link is tried once more');
  await box.adopt({ event: { id: 'ev' }, team: { id: 'A' } }, { token: 'new', group: false });
  letGo();
  await until(async () => !(await store.listRows()).length, 'in on the new link', 1500);
});

await t('scores an older page left on the phone are picked up', async () => {
  await clean();
  const old = Date.now() - 60000;
  await store.editRows(() => ({ put: [
    { type: 'team_hole', dedup_key: 'team_hole:tok:3', payload: { accessToken: 'tok', hole_number: 3, strokes: 4 }, created_at: old, updated_at: old, status: 'failed', attempts: 1 },
    { type: 'team_hole', dedup_key: 'team_hole:tok:3', payload: { accessToken: 'tok', hole_number: 3, strokes: 6 }, created_at: old + 5, updated_at: old + 9, status: 'pending', attempts: 0, last_error: null },
    { type: 'match_hole', dedup_key: 'x', payload: { scorerToken: 'grp', hole_number: 1, scores: [{ team_id: 'A', strokes: 5 }] }, created_at: old, updated_at: old, status: 'syncing', attempts: 0 },
    { type: 'players_hole', dedup_key: 'y', payload: { accessToken: 'bb', hole_number: 1, strokes: [5, null] }, created_at: old, updated_at: old, status: 'pending', attempts: 0 },
  ] }));
  await box.tidy();
  assert.equal((await store.listRows()).length, 3);
  await Promise.all(['tok', 'grp', 'bb'].map((x) => box.flush({ token: x, group: x === 'grp' })));
  assert.deepEqual(await store.listRows(), []);
  const by = Object.fromEntries(calls.filter((c) => c.body).map((c) => [c.path, c.body]));
  assert.equal(by['/api/score/tok/hole'].strokes, 6);
  assert.equal(by['/api/score/tok/hole'].typed_at, old + 9, 'never tried: typed when it was last changed');
  assert.equal(by['/api/score/match/grp/hole'].scores[0].strokes, 5);
  assert.equal(by['/api/score/bb/players-hole'].typed_at[1], null, 'an empty box was not a change');
});

await t('an older page\'s score that was tried since counts from its first save', async () => {
  await clean();
  const r = (more) => box.fromOldRow({ type: 'team_hole', payload: { accessToken: 'tok', hole_number: 3, strokes: 4 }, created_at: 1000, updated_at: 9000, ...more });
  const at = (x) => Object.values(x.cells)[0].t;
  assert.equal(at(r({ status: 'pending', last_error: 'Failed to fetch' })), 1000);
  assert.equal(at(r({ status: 'failed', last_error: 'Event is locked' })), 1000);
  assert.equal(at(r({ status: 'syncing', last_error: null })), 1000);
  assert.equal(at(r({ status: 'pending', last_error: null })), 9000);
});

await t('ending a round waits for scores held for the old link, and sends them on the new one', async () => {
  await clean(); answer = noSignal; await save(1, 5);
  const now = { token: 'new', group: false, ctx: { event: { id: 'ev' }, team: { id: 'A' } } };
  assert.equal((await box.rowsFor(now)).length, 1, 'shown on the new link too');
  assert.equal((await box.rowsFor({ ...now, ctx: { event: { id: 'ev' }, team: { id: 'B' } } })).length, 0);
  let letGo; const held = new Promise((r) => { letGo = r; });
  answer = async (p, b) => { if (p.includes('/tok/')) { await held; return no(404, 'Invalid access token'); } return ok(p, b); };
  calls.length = 0;
  let done = false; const f = box.flush(now).then((r) => { done = true; return r; });
  await sleep(600); assert.equal(done, false, 'waits for the old link to answer');
  letGo();
  assert.deepEqual(await f, { left: [] });
  assert.deepEqual(calls.map((c) => c.path.split('/')[3]), ['tok', 'new']);
});

const disk = () => stored('golf-platform-offline', 'submissions');

await t('waiting scores are on the phone, not just in the page', async () => {
  await clean(); answer = noSignal; await save(1, 5);
  assert.deepEqual(disk().map((r) => r.cells[cell(1)].v), [5]);
  assert.equal(disk()[0].loose, undefined);
});

// ── Undo (FL-93) ──
// A tap with an id of its own, and taking it back. The pretend server says
// what each tap replaced, like the real one.
const tapIt = (h, v, id) => box.save({ card, api: 'hole', hole: h, cells: { [cell(h)]: { v, id } } });
const back = (h, id, was, more = {}) => box.takeBack({ card, api: 'hole', hole: h, cell: cell(h), ids: [id].flat(), was, ...more });
const okWas = (was) => (path, body) => (body ? { body: { success: true, cells: { [cell(body.hole_number)]: { v: body.strokes, t: body.typed_at, was } } } } : { body: {} });

await t('Undo of a tap that got in: only names the tap, is no score itself, and shows what the server had', async () => {
  await clean(); answer = okWas(6);
  await tapIt(1, 5, 'undo-tap-0001');
  await back(1, 'undo-tap-0001', null); // this phone never saw the 6
  const [tap, undo] = calls.map((c) => c.body);
  assert.deepEqual(undo.undo, ['undo-tap-0001']); assert.equal(undo.strokes, 6);
  assert.equal(tap.tap, 'undo-tap-0001'); assert.equal(undo.tap, undefined); assert.equal(undo.typed_at, -tap.typed_at);
});

await t('Undo of a tap still on the phone: only the Undo goes, back to blank', async () => {
  await clean(); answer = noSignal; await tapIt(1, 5, 'undo-tap-0002');
  assert.deepEqual(await back(1, 'undo-tap-0002', null), { waiting: true });
  assert.equal((await store.listRows()).length, 1);
  calls.length = 0; answer = ok; await box.flush({ token: 'tok' });
  assert.deepEqual(calls.map((c) => [c.body.strokes, c.body.undo]), [[null, ['undo-tap-0002']]]);
});

await t('a score typed over a waiting one takes that along, with its own time and id', async () => {
  await clean(); answer = noSignal; await tapIt(1, 5, 'undo-tap-0003'); await sleep(3); await tapIt(1, 7, 'undo-tap-0004');
  calls.length = 0; answer = ok; await box.flush({ token: 'tok' });
  const [{ body: b }] = calls;
  assert.deepEqual([calls.length, b.strokes, b.tap, b.before.strokes, b.before.tap], [1, 7, 'undo-tap-0004', 5, 'undo-tap-0003']);
  assert.ok(b.before.typed_at < b.typed_at);
});

await t('Undo of a change to a score still on the phone: the earlier one goes, with the time it was typed', async () => {
  await clean(); answer = noSignal; await tapIt(1, 5, 'undo-tap-0011'); const t5 = (await store.listRows())[0].cells[cell(1)].t; await sleep(3);
  await tapIt(1, 7, 'undo-tap-0012'); await back(1, 'undo-tap-0012', 5);
  calls.length = 0; answer = ok; await box.flush({ token: 'tok' });
  assert.deepEqual(calls.map((c) => [c.body.strokes, c.body.tap, c.body.typed_at, c.body.undo, c.body.before]), [[5, 'undo-tap-0011', t5, ['undo-tap-0012'], undefined]]);
});

await t('a number the server said can never be right is not taken along', async () => {
  await clean(); answer = () => no(400, 'more than 20'); await tapIt(1, 19, 'undo-tap-0013');
  calls.length = 0; answer = ok; await tapIt(1, 5, 'undo-tap-0014');
  assert.equal(calls.at(-1).body.before, undefined);
});

await t('the same number twice, Undo: both taps are named', async () => {
  await clean(); answer = noSignal; await tapIt(1, 8, 'undo-tap-0015'); await tapIt(1, 5, 'undo-tap-0016');
  await box.save({ card, api: 'hole', hole: 1, cells: { [cell(1)]: { v: 5, id: 'undo-tap-0017', again: ['undo-tap-0016'] } } });
  await back(1, ['undo-tap-0016', 'undo-tap-0017'], 8);
  calls.length = 0; answer = ok; await box.flush({ token: 'tok' });
  assert.deepEqual(calls.map((c) => [c.body.strokes, c.body.tap, c.body.undo]), [[8, 'undo-tap-0015', ['undo-tap-0016', 'undo-tap-0017']]]);
});

await t('an Undo waiting on the old link and a score on the new one: both go', async () => {
  await clean(); answer = (p) => (/\/old\//.test(p) ? no(404, 'gone') : noSignal());
  const old = { ...card, token: 'old' };
  await box.save({ card: old, api: 'hole', hole: 1, cells: { [cell(1)]: { v: 8, id: 'undo-tap-0018' } } });
  await box.save({ card: old, api: 'hole', hole: 1, cells: { [cell(1)]: { v: 5, id: 'undo-tap-0019' } } });
  await box.takeBack({ card: old, api: 'hole', hole: 1, cell: cell(1), ids: ['undo-tap-0019'], was: 8 });
  await until(async () => (await store.listRows())[0].status === 'failed', 'the old link said no');
  await sleep(3); await tapIt(1, 6, 'undo-tap-0020');
  calls.length = 0; answer = ok; await box.adopt({ event: { id: 'ev', status: 'live' }, team: { id: 'A', players: [] } }, { token: 'tok', group: false }); await box.flush({ token: 'tok' });
  const b = calls.at(-1).body;
  assert.deepEqual([b.strokes, b.tap, b.undo, b.before.tap], [6, 'undo-tap-0020', ['undo-tap-0019'], 'undo-tap-0018']);
  assert.equal((await store.listRows()).length, 0);
});

await t('tap, Undo, tap, Undo with no signal: both taps are named, still blank', async () => {
  await clean(); answer = noSignal;
  await tapIt(1, 5, 'undo-tap-0005'); await back(1, 'undo-tap-0005', null);
  await tapIt(1, 7, 'undo-tap-0006'); await back(1, 'undo-tap-0006', null);
  calls.length = 0; answer = ok; await box.flush({ token: 'tok' });
  assert.deepEqual(calls.map((c) => [c.body.strokes, c.body.undo]), [[null, ['undo-tap-0005', 'undo-tap-0006']]]);
});

await t('Undo while the tap is on its way: it goes next, with what the tap really replaced', async () => {
  await clean();
  let letGo; const held = new Promise((r) => { letGo = r; });
  answer = async (p, b) => { if (b.strokes === 5) await held; return okWas(6)(p, b); };
  tapIt(1, 5, 'undo-tap-0007'); await until(() => calls.length === 1, 'the tap goes');
  const u = back(1, 'undo-tap-0007', null); await sleep(20);
  assert.equal(calls.length, 1, 'not side by side'); letGo(); await u;
  await until(async () => !(await store.listRows()).length, 'both in');
  assert.deepEqual(calls.map((c) => c.body.strokes), [5, 6]);
});

await t('Undo after the box was changed again on this phone does nothing', async () => {
  await clean(); answer = noSignal; await tapIt(1, 5, 'undo-tap-0008'); await tapIt(1, 7, 'undo-tap-0009');
  await back(1, 'undo-tap-0008', null);
  assert.equal((await store.listRows())[0].cells[cell(1)].v, 7);
});

await t('Undo of a refused tap takes the refusal along', async () => {
  await clean(); answer = () => no(403, 'closed'); assert.deepEqual(await tapIt(1, 5, 'undo-tap-0010'), { refused: 'closed' });
  answer = ok; await back(1, 'undo-tap-0010', null);
  await until(async () => !(await store.listRows()).length, 'nothing left on the phone');
  assert.equal(calls.at(-1).body.strokes, null);
});

await t('no room on the phone: says so, still sends, and keeps the scores already there', async () => {
  await clean(); answer = noSignal; await save(1, 5);
  phone.full = true;
  try {
    assert.deepEqual(await save(2, 6), { waiting: true, loose: true });
    assert.equal((await save(1, 4)).loose, true, 'a change to a stored score too');
    assert.equal(store.anyLoose(), true);
    let rows = await store.listRows();
    assert.deepEqual(rows.map((r) => [r.hole, Object.values(r.cells)[0].v, r.loose]), [[1, 4, true], [2, 6, true]]);
    assert.equal(disk().length, 1, 'the one stored before is still there');
    phone.full = false; // room again: the next change stores them all
    await save(3, 3);
    assert.equal(store.anyLoose(), false);
    assert.deepEqual(disk().map((r) => Object.values(r.cells)[0].v).sort(), [3, 4, 6]);
    phone.full = true;
    calls.length = 0; answer = ok;
    assert.deepEqual(await box.flush({ token: 'tok' }), { left: [] });
    assert.deepEqual(calls.map((c) => c.body.strokes).sort(), [3, 4, 6]);
    assert.equal(disk().length, 0, 'sent scores leave the phone');
    phone.full = false; answer = noSignal; await save(1, 5); await save(2, 5); phone.full = true;
    assert.equal((await save(4, 6)).loose, true);
    await box.drain({ now: true }); await sleep(30); // tried again, no signal: 1 and 2 are still on the phone
    assert.deepEqual((await store.listRows()).map((r) => [r.hole, !!r.loose]), [[1, false], [2, false], [4, true]], 'holes stored before stay on the card, and only 4 is not on the phone');
    calls.length = 0; answer = ok; await box.flush({ token: 'tok' });
    assert.deepEqual(calls.map((c) => c.body.hole_number).sort(), [1, 2, 4]);
    assert.equal(disk().length, 0, 'and do not come back after a reload');
  } finally { phone.full = false; }
});

await t('the phone stops storing altogether: scores on it and new ones still send', async () => {
  await clean(); answer = noSignal; await save(1, 5);
  phone.broken = true; store.dropConnection();
  try {
    assert.equal((await save(2, 6)).loose, true);
    calls.length = 0; answer = ok; await box.flush({ token: 'tok' });
    assert.deepEqual(calls.map((c) => c.body.strokes).sort(), [5, 6]);
    assert.deepEqual(await store.listRows(), []);
  } finally { phone.broken = false; }
});

// ── The card on screen ──
const { withWaiting, withAnswer, overruled, boxInWords, offCard } = await import('../src/offline/card.js');
const teamCtx = { event: { id: 'ev', status: 'live' }, team: { id: 'A', players: [] }, scores: { 1: { strokes: 4 } }, typed: {} };
const row = (h, v, more = {}) => ({ api: 'hole', hole: h, updated_at: 1, cells: { [cell(h)]: { v, t: 5 } }, ...more });

await t('waiting scores are on the card; a refused one is not shown as final', async () => {
  const c = withWaiting(teamCtx, [row(1, 5), row(2, 6)]);
  assert.equal(c.scores[1].strokes, 5); assert.equal(c.scores[2].strokes, 6); assert.ok(c.scores[2].waiting);
  assert.equal(teamCtx.scores[1].strokes, 4, 'the server card is not touched');
  const over = withWaiting({ ...teamCtx, event: { id: 'ev', status: 'completed' } }, [row(1, 5, { status: 'failed' })]);
  assert.equal(over.scores[1].strokes, 4);
});
await t('an answer goes on the card, with what the server really has', async () => {
  const sent = { row: row(1, 5), cells: { [cell(1)]: { v: 5, t: 5 } }, res: { cells: { [cell(1)]: { v: 6, t: 9 } } } };
  const c = withAnswer(teamCtx, sent);
  assert.equal(c.scores[1].strokes, 6); assert.equal(c.typed[cell(1)], 9);
  assert.deepEqual(overruled(sent).map((b) => [b.hole, b.now]), [[1, 6]]);
});
await t('best ball: the waiting player score counts in the team score', async () => {
  const c = withWaiting({ ...teamCtx, event: { id: 'ev', status: 'live', balls_counted: 1 }, player_scores: { 1: { 1: 4 } } },
    [{ api: 'players', hole: 1, updated_at: 1, cells: { 't:A:p:1:0': { v: 3, t: 5 } } }]);
  assert.deepEqual(c.player_scores[1], { 0: 3, 1: 4 }); assert.equal(c.scores[1].strokes, 3);
});

await t('no more than 2 mulligans in 6 holes are counted on screen', async () => {
  const m = (hole, delta = 1) => ({ api: 'mulligan', body: { player_index: 0, hole_number: hole, delta } });
  assert.equal(withWaiting(teamCtx, [m(1), m(6), m(2)]).mulligans[0].used_count, 2);
  assert.equal(withWaiting(teamCtx, [m(1), m(6), m(7)]).mulligans[0].used_count, 3);
  assert.equal(withWaiting(teamCtx, [m(1), m(6), m(1, -1), m(2)]).mulligans[0].used_count, 2, 'one taken back makes room');
});
await t('the same box waiting on two links: the newest shows', async () => {
  const two = [{ ...row(1, 6), cells: { [cell(1)]: { v: 6, t: 9 } } }, row(1, 5)];
  assert.equal(withWaiting(teamCtx, two).scores[1].strokes, 6);
});
await t('a refused score in words, and one for a player who left the card', async () => {
  const g = { event: { id: 'ev' }, teams: [{ id: 'A', team_name: 'Ann', players: ['Ann'] }] };
  assert.equal(boxInWords(g, cell(3), 5), 'Hole 3, Ann: 5');
  assert.equal(boxInWords(teamCtx, cell(3), 5), 'Hole 3: 5');
  assert.equal(boxInWords({ ...teamCtx, team: { id: 'A', players: ['Ann', 'Bob'] } }, 't:A:p:2:1', null), 'Hole 2, Bob: cleared');
  assert.equal(boxInWords(g, 'g:4:bingo', 'A'), 'Hole 4, Bingo: Ann');
  const gone = (id, more) => offCard(g, { api: 'hole', status: 'failed', cells: { [cell(1, id)]: { v: 5, t: 1 } }, ...more });
  assert.equal(gone('C'), true); assert.equal(gone('A'), false, 'still on the card: it holds up the end of the round');
  assert.equal(gone('C', { status: 'pending' }), false, 'not before the server said no');
  assert.equal(gone('A', { api: 'wolf', cells: { 'w:1': { v: { wolf_team_id: 'A', partner_team_id: 'C' }, t: 1 } } }), true, 'half a Wolf pair is no pick');
});

// ── The phone's clock ──
await t('a phone clock that is off is corrected, and a changed clock is noticed', async () => {
  const { noteServerTime, serverNow } = await import('../src/offline/clock.js');
  const near = (a, b) => assert.ok(Math.abs(a - b) < 60, `${a} vs ${b}`);
  const off = 600000;
  noteServerTime(Date.now() - 20, Date.now(), Date.now() - off); // phone 10 minutes ahead
  near(serverNow(), Date.now() - off);
  noteServerTime(Date.now() - 3000, Date.now(), Date.now() - off - 700); // slow answer: less sure, ignored
  near(serverNow(), Date.now() - off);
  noteServerTime(Date.now() - 3000, Date.now(), Date.now()); // clock was put right
  assert.ok(Math.abs(serverNow() - Date.now()) < 2000);
});

await t("an older page's score was timed by the phone's own clock: put right before it goes", async () => {
  await clean();
  const { noteServerTime, serverNow } = await import('../src/offline/clock.js');
  noteServerTime(Date.now(), Date.now(), Date.now() - 600000); // phone 10 minutes ahead
  const at = Date.now() - 60000;
  await store.editRows(() => ({ put: [{ type: 'team_hole', payload: { accessToken: 'tok', hole_number: 3, strokes: 6 }, created_at: at, updated_at: at, status: 'pending', attempts: 0, last_error: null }] }));
  await box.tidy(); await box.flush({ token: 'tok' });
  assert.ok(Math.abs(calls[0].body.typed_at - (at - 600000)) < 60, 'in the server\'s time');
  assert.ok(calls[0].body.typed_at < serverNow());
});

console.log(`offline-outbox: ${passed} passed`);
process.exit(0);
