// FL-102: a booked group that loses signal as it starts. The server made its
// round, the answer got lost, and the same phone presses again: it gets its
// scorecard and its group code, and nobody else does.
// Run: node tests/start-once.test.mjs
import assert from 'node:assert/strict';
import { onRequestPost as logIn } from '../functions/api/public/group-login.js';
import { onRequestGet as card } from '../functions/api/score/match/[scorerToken]/context.js';
import { CREW, TWO, count, key, same, t, world } from './helpers/press-world.mjs';

for (const [label, pkg, extra] of [['Foursome', 'Group: Foursome', {}], ['Crew', 'Group: Crew', { players: ['A', 'B', 'C', 'D', 'E', 'F', 'G'] }], ['Trip pass teams', 'Trip pass', { players: ['A', 'B', 'C', 'D'], team_size: 2 }]]) {
  await t(`${label}: the answer got lost, the same phone presses again and gets its card and its code`, async () => {
    const w = world();
    const b = await w.book({ ...CREW, package: pkg });
    const body = { ...TWO, ...extra, held_token: b.start_token, once: key() };
    const first = await w.start(body); assert.equal(first.status, 201, JSON.stringify(first));
    const again = await w.start(body); assert.equal(again.status, 200, JSON.stringify(again)); assert.equal(again.existing, true);
    same(first, again);
    assert.equal(w.many('events'), 1); assert.equal(w.many("organizations WHERE plan_pending IS NOT NULL"), 1);
    // The card opens, and the code leads to it.
    const ctx = await card({ request: new Request('https://fairwayslive.com/x'), env: w.env, params: { scorerToken: again.scorer_url.split('/').pop() }, data: {}, waitUntil() {} });
    assert.equal(ctx.status, 200);
    const back = await w.call(logIn, { code: again.group_code }); assert.equal(back.status, 200); assert.equal(back.scorer_url, first.scorer_url);
  });
}

await t('changed names between the presses: the round of the first press, with its own names', async () => {
  const w = world(); const b = await w.book(CREW); const once = key();
  const first = await w.start({ ...TWO, held_token: b.start_token, once });
  const again = await w.start({ ...TWO, players: ['Mike', 'Tom'], held_token: b.start_token, once });
  same(first, again); assert.deepEqual(again.players, ['Mike', 'Dave']); assert.equal(w.many('events'), 1);
});

await t('two at the same moment, or the first one arrives last: one group, the same answer', async () => {
  for (let i = 0; i < 20; i++) {
    const w = world(); const b = await w.book(CREW); const body = { ...TWO, held_token: b.start_token, once: key() };
    const all = await Promise.all([1, 2, 3].map(() => w.start(body)));
    assert.deepEqual(all.map((r) => r.status).sort(), [200, 200, 201], JSON.stringify(all));
    for (const r of all) same(all[0], r);
    assert.equal(w.many('events'), 1);
  }
});

await t('the link alone gives nothing back: no key, another key, a short key', async () => {
  const w = world(); const b = await w.book(CREW); const body = { ...TWO, held_token: b.start_token };
  const first = await w.start({ ...body, once: key() });
  for (const once of [undefined, key(), 'short', 12, { a: 1 }, 'x'.repeat(31), 'é'.repeat(40)]) {
    const r = await w.start({ ...body, once });
    assert.equal(r.status, 410, String(once)); assert.equal(r.scorer_url, undefined); assert.ok(!JSON.stringify(r).includes(first.group_code));
  }
  // One link, two phones at once: one group.
  const v = world(); const c = await v.book(CREW);
  const both = await Promise.all([1, 2].map(() => v.start({ ...TWO, held_token: c.start_token, once: key() })));
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 410]); assert.equal(v.many('events'), 1);
});

await t('a page from before, without a key, still starts its group', async () => {
  const w = world(); const b = await w.book(CREW);
  const r = await w.start({ ...TWO, held_token: b.start_token }); assert.equal(r.status, 201);
  assert.match(r.group_code, /^[a-z]+-[a-z]+-[a-z]+-\d\d$/);
});

await t('the server stops halfway: nothing is left behind, the link still works', async () => {
  for (const at of [/INSERT INTO teams/, /INSERT INTO event_holes/, /UPDATE leads/, /INSERT INTO seasons/]) {
    const w = world(); const b = await w.book(CREW); const body = { ...TWO, held_token: b.start_token, once: key() };
    w.DB.fail = (sql) => at.test(sql);
    await assert.rejects(w.start(body), /storage reset/);
    w.DB.fail = null;
    assert.equal(w.many("organizations WHERE plan_pending IS NOT NULL"), 0); assert.equal(w.many('events'), 0);
    const r = await w.start(body); assert.equal(r.status, 201, String(at)); assert.ok(r.group_code);
  }
});

await t('nothing is handed back after a day, and a code the group has replaced is never shown', async () => {
  const w = world(); const b = await w.book(CREW); const body = { ...TWO, held_token: b.start_token, once: key() };
  const first = await w.start(body);
  w.DB.raw.exec("UPDATE organizations SET access_code_hash = 'another' WHERE plan_pending IS NOT NULL");
  const again = await w.start(body); assert.equal(again.scorer_url, first.scorer_url); assert.equal(again.group_code, null);
  w.DB.raw.prepare('UPDATE organizations SET created_at = ? WHERE plan_pending IS NOT NULL').run(new Date(Date.now() - 25 * 3600000).toISOString());
  const late = await w.start(body); assert.equal(late.status, 409); assert.equal(late.scorer_url, undefined);
});

await t('the key and the code are nowhere in the database', async () => {
  const w = world(); const k = key(); const b = await w.book({ ...CREW, once: k }); const k2 = key();
  const r = await w.start({ ...TWO, held_token: b.start_token, once: k2 });
  for (const { name } of w.rows("SELECT name FROM sqlite_master WHERE type = 'table'")) {
    const all = JSON.stringify(w.rows(`SELECT * FROM "${name}"`));
    for (const secret of [k, k2, b.start_token, r.group_code]) assert.ok(!all.includes(secret), name);
  }
});

console.log(count());
