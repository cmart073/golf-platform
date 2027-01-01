// A button that makes something new makes it once, whatever gets lost on the
// way (src/lib/makeOnce.js). Run: node tests/make-once.test.mjs
import assert from 'node:assert/strict';
import { makeOnce } from '../src/lib/makeOnce.js';
let n = 0; const t = async (name, f) => { await f(); n += 1; console.log('PASS', name); };
const lost = () => new TypeError('Failed to fetch');
const said = (m) => Object.assign(new Error(m), { fromServer: true });
// how: what happens to each press's request: ok | never (nothing arrives) | lost (arrives, no answer) | late (arrives when tick() is called)
function world(how, { looks = [] } = {}) {
  const rows = [{ id: 'old', name: 'Day 1' }]; let k = 0; let l = 0; const late = [];
  const put = () => { const r = { id: `n${rows.length}`, name: 'New' }; rows.push(r); return r; };
  return { rows, tick: () => { while (late.length) late.shift()(); }, memo: {}, press(key = 'x') {
    return makeOnce(this.memo, key, { before: async () => [...rows], list: async () => { if (looks[l++] === 'no') throw lost(); return [...rows]; },
      make: async () => { const h = how[k++] || 'ok'; if (h === 'never') throw lost(); if (h === 'late') { late.push(put); throw lost(); } if (h === 'no') throw said('Not on your plan'); const r = put(); if (h === 'lost') throw lost(); return r; } });
  } };
}
const made = (w) => w.rows.length - 1;
await t('made once: straight away, with a lost answer, or when it gets there after the page looked', async () => {
  for (const how of [['ok'], ['lost'], ['never', 'ok'], ['late', 'ok'], ['late', 'lost'], ['never', 'late', 'ok'], ['never', 'never', 'lost']]) for (const looks of [[], ['no'], ['ok', 'no'], ['no', 'no']]) {
    const w = world(how, { looks }); let r; let presses = 0;
    while (!r && presses < 8) { presses += 1; try { r = await w.press(); } catch (e) { assert.ok(e.unsure, `${how} ${looks}: ${e.message}`); assert.match(e.message, /won't be made twice/); } w.tick(); }
    assert.equal(made(w), 1, `${how} / ${looks}`); assert.equal(r.id, 'n1');
  }
});
await t('two on purpose are two; a refusal is passed on and the next press is a fresh one', async () => {
  const w = world([]); await w.press(); await w.press(); assert.equal(made(w), 2);
  const x = world(['no', 'ok']); await assert.rejects(x.press(), /Not on your plan/); await x.press(); assert.equal(made(x), 1);
});
await t('no signal before anything was sent says so', async () => {
  await assert.rejects(makeOnce({}, 'x', { before: async () => { throw lost(); }, list: async () => [], make: async () => assert.fail('sent') }), /Nothing was sent/);
});
console.log(`${n} checks`);
