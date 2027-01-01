// FL-100: what the event page shows when a refresh fails, comes late, or an
// answer gets lost. Runs the page's own hook (useEvent.js).
// Run: node tests/use-event.test.mjs
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const fake = new URL('./fake-react.mjs', import.meta.url).href;
registerHooks({ resolve: (name, ctx, next) => (name === 'react' ? { url: fake, shortCircuit: true } : next(name, ctx)) });
const { mount } = await import('./fake-react.mjs');

let reloads = 0; const kept = {};
globalThis.window = { location: { reload() { reloads += 1; }, origin: 'https://x.test', hostname: 'x.test' } };
globalThis.location = window.location; globalThis.document = { hidden: false };
globalThis.sessionStorage = { getItem: (k) => kept[k] ?? null, setItem: (k, v) => { kept[k] = v; } };
const ticks = []; globalThis.setInterval = (f, ms) => { ticks.push({ f, ms }); return ticks.length - 1; }; globalThis.clearInterval = (n) => { if (ticks[n]) ticks[n].f = null; };
const wait = (ms = 15) => new Promise((r) => setTimeout(r, ms));

const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const server = { mode: 'ok', status: 'live', name: 'Oak', hold: [], asked: 0, post: 'ok' };
const event = (id) => ({ event: { id, org_id: 'o', status: server.status, name: id, enabled_games_json: '["stroke_play"]' }, holes: [], sponsors: [], teams: [{ id: 't', team_name: server.name, players: [], scores: {}, access_token: 'key' }] });
globalThis.fetch = async (u, o = {}) => {
  const what = String(u);
  if (server.mode === 'down') throw new TypeError('Failed to fetch');
  if (server.mode === 'out') { if (o.redirect === 'manual') return { type: 'opaqueredirect', status: 0, ok: false }; throw new TypeError('Failed to fetch'); }
  if (typeof server.mode === 'number') return reply(server.mode, { error: `answer ${server.mode}` });
  if (/formats/.test(what)) return reply(200, {});
  if (/game-results/.test(what)) return reply(200, { results: {} });
  server.asked += 1;
  const answer = reply(200, event(/events\/([^/?]+)/.exec(what)[1])); // as it was when it was asked
  const gate = server.hold.shift(); if (gate) await gate.open;
  return answer;
};
const gate = () => { let go; const open = new Promise((r) => { go = r; }); const g = { open, go }; server.hold.push(g); return g; };
const { useEvent, staleWords, notSent } = await import('../src/components/event/useEvent.js');

let passed = 0;
const t = async (name, fn) => {
  Object.assign(server, { mode: 'ok', status: 'live', name: 'Oak', hold: [] }); reloads = 0; ticks.length = 0; for (const k of Object.keys(kept)) delete kept[k];
  const p = mount(() => useEvent('A')); await wait();
  try { await fn(p); passed += 1; } catch (e) { console.error(`FAIL ${name}`); throw e; }
};

await t('no answer: the last picture stays and it says no signal', async (p) => {
  server.mode = 'down'; assert.equal(await p.now.load(), null); await wait();
  assert.equal(p.now.data.teams[0].team_name, 'Oak'); assert.match(staleWords(p.now.stale).title, /no signal/); assert.equal(reloads, 0);
});
for (const code of [401, 403, 404]) {
  await t(`${code}: no longer theirs, so the event and its links go`, async (p) => {
    server.mode = code; await p.now.load(); await wait();
    assert.equal(p.now.data, null); assert.match(p.now.error, new RegExp(code)); assert.equal(p.now.stale, null);
  });
}
await t('500: the picture stays, and it does not blame the signal', async (p) => {
  server.mode = 500; await p.now.load(); await wait();
  assert.ok(p.now.data); const w = staleWords(p.now.stale); assert.doesNotMatch(w.title + w.text, /signal/); assert.match(w.text, /\d/, 'when it is from');
});
await t('fresh again: the line goes', async (p) => {
  server.mode = 'down'; await p.now.load(); await wait(); assert.ok(p.now.stale); server.mode = 'ok'; assert.ok(await p.now.load()); await wait(); assert.equal(p.now.stale, null);
});
await t('a page that is behind tries again by itself, also before the day', async (p) => {
  server.status = 'draft'; await p.now.load(); await wait(); assert.equal(ticks.filter((x) => x.f).length, 0, 'a draft does not refresh by itself');
  server.mode = 'down'; await p.now.load(); await wait(); const on = ticks.filter((x) => x.f); assert.equal(on.length, 1);
  server.mode = 'ok'; server.name = 'Oaks'; on[0].f(); await wait(); assert.equal(p.now.data.teams[0].team_name, 'Oaks'); assert.equal(p.now.stale, null);
});
await t('an older refresh that comes late is dropped', async (p) => {
  const slow = gate(); const first = p.now.load(); await wait(5);
  server.name = 'Elm'; await p.now.load(); await wait(); assert.equal(p.now.data.teams[0].team_name, 'Elm');
  slow.go(); await first; await wait(); assert.equal(p.now.data.teams[0].team_name, 'Elm');
});
await t('an older failure that comes late does not say no signal', async (p) => {
  const old = globalThis.fetch; let fail; const late = new Promise((r, no) => { fail = no; });
  globalThis.fetch = () => late; const first = p.now.load(); globalThis.fetch = old;
  await p.now.load(); await wait(); fail(new TypeError('Failed to fetch')); await first; await wait(); assert.equal(p.now.stale, null);
});
await t('the event the page left does not come back over the new one', async (p) => {
  const slow = gate(); p.now.load(); await wait(5); p.again(() => useEvent('B')); await wait(); assert.equal(p.now.data.event.id, 'B');
  slow.go(); await wait(); assert.equal(p.now.data.event.id, 'B'); assert.equal(p.now.loading, false);
});
await t('something started on the event the page left does not put that event back', async (p) => {
  const old = p.now.load; p.again(() => useEvent('B')); await wait(); assert.equal(p.now.data.event.id, 'B');
  assert.equal(await old(), null); await wait(); assert.equal(p.now.data.event.id, 'B');
});

// ── A change whose answer got lost ──
const lost = async () => { throw new TypeError('Failed to fetch'); };
await t('the answer was lost but it went in: that counts as done', async (p) => {
  server.name = 'Oaks'; await p.now.sure(lost, (d) => d.teams[0].team_name === 'Oaks'); await wait(); assert.equal(p.now.data.teams[0].team_name, 'Oaks');
});
await t("the answer was lost and it isn't there: says so, no jargon", async (p) => {
  await assert.rejects(p.now.sure(lost, (d) => d.teams[0].team_name === 'Oaks'), (e) => { assert.equal(notSent(e), "That didn't go through. Please try again."); return true; });
});
await t("no signal at all: it can't be sure, and says what to do", async (p) => {
  server.mode = 'down'; await assert.rejects(p.now.sure(lost, () => true), (e) => { assert.match(notSent(e), /didn't go through, as far as we can see.*signal/); return true; });
});
await t('trouble on our side is not called no signal', async (p) => {
  server.mode = 500; await assert.rejects(p.now.sure(lost, () => true), (e) => { assert.match(notSent(e), /as far as we can see: something went wrong on our side/); assert.doesNotMatch(notSent(e), /signal/); return true; });
  assert.equal(await p.now.load(), null); assert.match(p.now.notIn(), /on our side/); server.mode = 'down'; await p.now.load(); assert.match(p.now.notIn(), /no signal/);
});
await t('a real no from the server is passed on as it is', async (p) => {
  const no = Object.assign(new Error('Name is taken'), { status: 409, fromServer: true }); const asked = server.asked;
  await assert.rejects(p.now.sure(async () => { throw no; }, () => true), no); assert.equal(server.asked, asked); assert.equal(notSent(no), "That didn't go through: Name is taken");
});

console.log(`use-event: ${passed} passed`);
process.exit(0);
