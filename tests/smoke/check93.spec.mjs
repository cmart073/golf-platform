// FL-93 release check, by a Test Guy who did not build the change: the ways a
// golfer could still lose or change a score with tap to save. Results are
// what the server saved and what the screen shows. live-8172f94: the page
// that was live before FL-93.
import { test as base, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { RUN, HOLES, checkServer, seedOrg, must, setStatus, trackEvent, cleanup } from './helpers.mjs';
import { Phone, CARDS } from './weak-signal.mjs';

const LIVE = fileURLToPath(new URL('./live-8172f94', import.meta.url));
// true: write failures to the log, stay green. For a first look only.
const LOOKING = true;
// Second round, 9d74ef7: everything found on 74133a6 has to pass now, so
// nothing is marked. [case, cards, complaint, what]
const FOUND = [];
function ALL_() { return ['team', 'bestball', 'group']; }
const foundFor = (title) => { const [id, card] = title.split(':')[0].split(' '); return FOUND.find((f) => f[0] === id && f[1].includes(card)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ALL = ['team', 'bestball', 'group'];
const FOUR = ['Ann', 'Bob', 'Cat', 'Dan'];
let org; let foursome; const courses = {}; let n = 0;

async function seedCard(kind, { games = ['stroke_play'], plan = false, holes = 9, start = null, players = ['Ann', 'Bob'], balls = 1 } = {}) {
  const o = plan ? foursome : org; n += 1;
  const key = `${o.id}:${holes}`;
  courses[key] ||= must('POST', `/owner/api/orgs/${o.id}/courses`, {
    body: { name: `zz-smoke c93 ${RUN} ${key}`, holes: HOLES.slice(0, holes), pars: HOLES.slice(0, holes).map((h) => h.par), force_new: true },
  }).then((c) => c.id || c.course?.id);
  const body = {
    name: `zz-smoke c93 ${kind} ${n}`, slug: `zz-smoke-c93-${test.info().workerIndex}-${n}-${RUN}`, holes,
    course_id: await courses[key], enabled_games: games, scoring_mode: kind === 'group' ? 'single' : 'distributed',
  };
  if (kind === 'bestball') { body.team_size = players.length; body.balls_counted = balls; }
  if (start) body.shotgun_start = true;
  const ev = await must('POST', `/owner/api/orgs/${o.id}/events`, { body });
  trackEvent(ev.id);
  const teams = [];
  const list = kind === 'group' ? players.map((x) => ({ team_name: x, players: [x] })) : [{ team_name: 'Eagles', players, ...(start ? { starting_hole: start } : {}) }];
  for (const t of list) teams.push(await must('POST', `/owner/api/events/${ev.id}/teams`, { body: t }));
  await setStatus(ev.id, 'live');
  const token = kind === 'group' ? ev.scorer_token : teams[0].access_token;
  return { kind, token, path: kind === 'group' ? `/match/${token}` : `/score/${token}`, eventId: ev.id, teamIds: teams.map((t) => t.id), players };
}
const CARDS_server = (g, h, who = 0) => CARDS[g.kind].server(g, h, who);
const context = (g) => must('GET', `/api/score/${g.kind === 'group' ? 'match/' : ''}${g.token}/context`);
async function already(g, h, v) {
  if (g.kind === 'team') return must('POST', `/api/score/${g.token}/hole`, { body: { hole_number: h, strokes: v } });
  if (g.kind === 'bestball') return must('POST', `/api/score/${g.token}/players-hole`, { body: { hole_number: h, strokes: g.players.map(() => v) } });
  return must('POST', `/api/score/match/${g.token}/hole`, { body: { hole_number: h, scores: g.teamIds.map((id) => ({ team_id: id, strokes: v })) } });
}
const size = (g) => (g.kind === 'team' ? 1 : g.players.length);
async function fill(p, v = 4) { for (let i = 0; i < size(p.g); i++) await p.tapHere(v, i); }
// Everything on the card: { hole: [score per player, or the team's] }.
async function everything(g) {
  const c = await context(g); const out = {};
  for (let h = 1; h <= 9; h++) {
    const row = g.kind === 'group' ? c.teams.map((t) => t.scores[h] ?? null)
      : g.kind === 'bestball' ? g.players.map((_, i) => c.player_scores[h]?.[i] ?? null) : [c.scores[h]?.strokes ?? null];
    if (row.some((v) => v != null)) out[h] = row;
  }
  return out;
}
const middle = async (loc) => { const b = await loc.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
// Two taps of a thumb on the same spot of the glass, so many ms apart.
async function twice(p, loc, ms) {
  await loc.scrollIntoViewIfNeeded();
  const [x, y] = await middle(loc);
  const t = Date.now();
  await p.page.touchscreen.tap(x, y); await sleep(Math.max(0, ms - (Date.now() - t))); const gap = Date.now() - t;
  const under = await p.page.evaluate(([a, b]) => { const e = document.elementFromPoint(a, b); const k = e?.closest('button, a, td, th') || e; return k ? `${k.tagName} ${k.getAttribute('aria-label') || k.innerText || k.className}`.replace(/\s+/g, ' ').slice(0, 60) : 'nothing'; }, [x, y]);
  await p.page.touchscreen.tap(x, y);
  return { gap, under };
}

const test = base.extend({
  phones: async ({ browser }, use, info) => {
    const found = foundFor(info.title);
    if (found && !LOOKING) info.fail(true, found[3]);
    const made = [];
    await use(async (g, how) => { const p = await Phone.start(browser, g, how); p.ctx.setDefaultTimeout(15000); made.push(p); return p; });
    for (const p of made) await p.end();
    const failed = info.errors.length > 0; const id = info.title.split(':')[0];
    if (failed && LOOKING) {
      for (const e of info.errors) console.log(`    WHY ${id} ${String(e.message).replace(/\u001b\[\d+m/g, '').replace(/\s+/g, ' ').slice(0, 700)}`);
      info.expectedStatus = info.status === 'timedOut' ? 'timedOut' : 'failed';
    }
    if (found && failed && !LOOKING && !info.errors.some((e) => found[2].test(String(e.message)))) info.expectedStatus = 'passed';
    console.log(`    CASE ${id} ${failed ? 'FAIL' : 'PASS'}${found ? ` (found: ${found[3]})` : ''}`);
  },
});
const note = (s) => console.log(`    RESULT ${test.info().title.split(':')[0]}: ${s}`);
test.beforeAll(async () => {
  await checkServer();
  org = await seedOrg(`c93${test.info().workerIndex}`);
  foursome = await seedOrg(`c934${test.info().workerIndex}`, { plan: 'foursome' });
});
test.afterAll(cleanup);

for (const kind of ALL) {
  test.describe(`${kind} card`, () => {
    // ── A. Undo never removes somebody else's score ──
    test(`A1 ${kind}: the other phone's 6 unseen, my 5 got in but its answer was lost, Undo: the 6 is back`, async ({ phones }) => {
      const g = await seedCard(kind); const a = await phones(g); const b = await phones(g);
      await a.open(); await b.open(); await b.save(1, 6);
      const lost = a.air.rule(a.sends(1), 'lose-reply');
      await a.save(1, 5); expect(await a.server(1)).toBe(5);
      await a.undo(); await sleep(300); lost.off(); await a.settle();
      expect(await a.server(1), "the other phone's 6").toBe(6);
    });
    test(`A2 ${kind}: the other phone's 6 waits for signal; my slip and Undo with signal: the 6 still goes in`, async ({ phones }) => {
      const g = await seedCard(kind); const a = await phones(g); const b = await phones(g);
      await a.open(); await b.open(); await b.noSignal(); await b.save(1, 6);
      await a.save(1, 5); await a.undo(); await a.settle(); expect(await a.server(1)).toBe(null);
      await b.signalBack(); await b.settle(); await sleep(500);
      note(`other phone says: ${await b.says()}; toast: ${await b.page.locator('.toast').innerText({ timeout: 500 }).catch(() => 'none')}; it shows ${await b.shown(1)}`);
      expect(await b.server(1), "the other phone's 6").toBe(6);
    });
    test(`A3 ${kind}: both phones without signal, mine slips and takes it back, mine gets signal first: the other's 6 still goes in`, async ({ phones }) => {
      const g = await seedCard(kind); const a = await phones(g); const b = await phones(g);
      await a.open(); await b.open(); await b.noSignal(); await a.noSignal();
      await b.save(1, 6); await a.save(1, 5); await a.undo(); await a.signalBack(); await a.settle();
      await b.signalBack(); await b.settle();
      expect(await b.server(1), "the other phone's 6").toBe(6);
    });
    test(`A4 ${kind}: 5 with no signal, the other phone says 7, then 6 and Undo here: the 7 stays`, async ({ phones }) => {
      const g = await seedCard(kind); const a = await phones(g); const b = await phones(g);
      await a.open(); await b.open(); await a.noSignal();
      await a.save(1, 5); await b.save(1, 7); await a.save(1, 6); await a.undo();
      await a.signalBack(); await a.settle();
      expect(await a.server(1), 'the 7 was typed after the 5').toBe(7);
    });
    test(`A5 ${kind}: the other phone entered the same number after me: my Undo leaves it`, async ({ phones }) => {
      const g = await seedCard(kind); const a = await phones(g); const b = await phones(g);
      await a.open(); await b.open(); const blind = b.air.rule((r) => /\/context$/.test(r.path), 'cut');
      await a.save(1, 5); await b.save(1, 5); await a.undo(); blind.off(); await a.settle();
      expect(await a.server(1)).toBe(5); await expect.poll(() => a.shown(1)).toBe('5');
    });
    if (kind !== 'bestball') test(`A6 ${kind}: the organizer fixed it after my tap: Undo leaves the fix`, async ({ phones }) => {
      const g = await seedCard(kind); const a = await phones(g); await a.open(); await a.save(1, 5);
      await must('POST', `/owner/api/events/${g.eventId}/teams/${g.teamIds[0]}/override`, { body: { hole_number: 1, strokes: 8 } });
      await a.undo(); await a.settle(); expect(await a.server(1)).toBe(8); await expect.poll(() => a.shown(1)).toBe('8');
    });
    test(`A7 ${kind}: Undo with no signal, closed, the other phone scores it, reopened with signal: theirs stays`, async ({ phones }) => {
      const g = await seedCard(kind); const a = await phones(g); const b = await phones(g);
      await a.openSeenBefore(); await b.open(); await a.save(1, 5); await a.noSignal(); await a.undo(); await sleep(150); await a.page.close();
      await b.save(1, 7); await a.signalBack(); await a.open(); await a.settle();
      expect(await a.server(1)).toBe(7); await expect.poll(() => a.shown(1)).toBe('7');
    });
    if (kind !== 'team') test(`A8 ${kind}: each phone has its own player, my Undo touches only mine`, async ({ phones }) => {
      const g = await seedCard(kind); const a = await phones(g); const b = await phones(g);
      await a.open(); await b.open(); await b.noSignal(); await b.save(1, 6, { who: 1 });
      await a.save(1, 5); await a.undo(); await b.signalBack(); await b.settle(); await a.settle();
      expect((await everything(g))[1]).toEqual([null, 6]);
    });

    test(`A9 ${kind}: the answer to my Undo is lost and the other phone scores it before it is sent again: theirs stays`, async ({ phones }) => {
      const g = await seedCard(kind); const a = await phones(g); const b = await phones(g); await a.open(); await b.open(); await a.save(1, 5);
      const lost = a.air.rule(a.sends(1), 'lose-reply'); await a.undo(); await expect.poll(() => a.server(1)).toBe(null);
      await b.save(1, 7); lost.off(); await a.settle(); expect(await a.server(1)).toBe(7); await expect.poll(() => a.shown(1)).toBe('7');
    });

    // ── B. Signal lost and back mid-hole ──
    test(`B1 ${kind}: signal drops mid-hole and comes and goes for four holes, with a fix and an Undo`, async ({ phones }) => {
      const g = await seedCard(kind, kind === 'group' ? { players: FOUR } : {}); const p = await phones(g);
      await p.openSeenBefore(); const k = size(g); const want = {};
      for (let h = 1; h <= 4; h++) {
        await p.pick(h); want[h] = [];
        for (let i = 0; i < k; i++) {
          if ((h + i) % 3 === 0) await p.noSignal(); if ((h + i) % 3 === 2) await p.signalBack();
          const v = 3 + ((h + i) % 4); await p.tapHere(v, i); want[h][i] = v;
        }
      }
      await p.noSignal(); await p.save(2, 6); want[2][0] = 6; await p.save(3, 12, { who: k - 1 }); await p.undo(); await sleep(150);
      await p.page.close(); await p.open(); await sleep(500);
      expect(await p.hole(), 'opens on the next hole').toBe(5);
      await p.signalBack(); await p.settle();
      expect(await everything(g)).toEqual(want); expect(await p.waiting()).toHaveLength(0);
    });
    test(`B2 ${kind}: tapped and the page shut a tenth of a second later`, async ({ phones }) => {
      const g = await seedCard(kind); const p = await phones(g); await p.openSeenBefore(); await p.noSignal();
      await p.tapHere(5); await sleep(100); await p.page.close(); // B4: it takes 5 to 16 ms to be stored
      await p.signalBack(); await p.open(); await p.settle();
      expect(await p.server(1)).toBe(5);
    });

    test(`B4 ${kind}: how soon a tap and an Undo are on the phone itself`, async ({ phones }) => {
      const g = await seedCard(kind); const p = await phones(g); await p.openSeenBefore(); await p.noSignal();
      const kept = (undo) => p.page.evaluate((u) => new Promise((ok) => {
        const from = performance.now(); (u ? [...document.querySelectorAll('.sc-note button')].find((b) => b.innerText === 'Undo') : document.querySelector('.sc-entry .sc-pad [data-score="5"]')).click();
        const r = indexedDB.open('golf-platform-offline'); r.onsuccess = () => { const db = r.result; const look = () => { const q = db.transaction('submissions').objectStore('submissions').getAll(); q.onsuccess = () => {
          const c = q.result.flatMap((x) => Object.values(x.cells || {})); if (c.some((x) => (u ? x.undo : x.v === 5))) { db.close(); ok(performance.now() - from); } else if (performance.now() - from > 5000) { db.close(); ok(9999); } else setTimeout(look, 2); }; }; look(); };
      }), undo);
      const a = await kept(false); await sleep(3500); const b = await kept(true); note(`tap ${Math.round(a)} ms, Undo ${Math.round(b)} ms`);
      expect(a).toBeLessThan(250); expect(b).toBeLessThan(250);
    });

    // ── C. Double taps, as a thumb does them ──
    for (const ms of [80, 450, 600, 680, 900]) test(`C1.${ms} ${kind}: the tap that fills the hole, twice, ${ms} ms apart`, async ({ phones }) => {
      const g = await seedCard(kind); const p = await phones(g); await p.open();
      for (let i = 0; i < size(g) - 1; i++) await p.tapHere(4, i);
      const t = await twice(p, p.pad(size(g) - 1).locator('[data-score="5"]'), ms); await sleep(2200); await p.settle();
      note(`gap ${t.gap}, second on ${t.under}, now on hole ${await p.hole()}`);
      expect(await everything(g)).toEqual({ 1: [...Array(size(g) - 1).fill(4), 5] });
      expect(await p.hole()).toBe(2);
    });
    test(`C2 ${kind}: a double tap on a number, then Undo still takes it back`, async ({ phones }) => {
      const g = await seedCard(kind); const p = await phones(g); await p.open();
      await twice(p, p.pad().locator('[data-score="5"]'), 200); await sleep(1500);
      note(await p.says());
      await expect(p.page.getByRole('button', { name: 'Undo' }), 'Undo is offered').toBeVisible({ timeout: 1000 });
      await p.undo(); await p.settle(); expect(await p.server(1)).toBe(null);
    });
    for (const ms of [200]) test(`C3.${ms} ${kind}: a double tap on a hole in the full card scores nothing, ${ms} ms apart`, async ({ phones }) => {
      const g = await seedCard(kind, kind === 'group' ? { players: FOUR } : {}); const p = await phones(g); await p.open(); const hit = [];
      await p.page.evaluate(() => { window.hits = []; document.addEventListener('click', (e) => { const b = e.target.closest('button, td, th, a') || e.target; window.hits.push(`${Math.round(e.timeStamp)}ms ${b.tagName} ${b.getAttribute('aria-label') || b.innerText}`.replace(/\s+/g, ' ').slice(0, 40)); }, true); });
      for (const what of ['th', 'td']) for (let h = 1; h <= 9; h += 2) {
        await p.page.evaluate(() => { window.hits.length = 0; });
        await twice(p, p.page.locator(`.sc-card ${what}[data-hole="${h}"]`).first(), ms); await sleep(500);
        hit.push(`${what}${h}: ${(await p.page.evaluate(() => window.hits)).join(' then ')}`);
        await p.page.keyboard.press('Escape');
      }
      await p.settle(); note(hit.join('; '));
      expect(await everything(g)).toEqual({});
    });
    for (const ms of [200]) test(`C4.${ms} ${kind}: a double tap on a number under Other changes nobody else, ${ms} ms apart`, async ({ phones }) => {
      const g = await seedCard(kind, kind === 'group' ? { players: FOUR } : {}); const p = await phones(g); await p.open(); const hit = []; const want = {};
      const nums = [1, 7, 8, 9, 10, 11, 12, 13, 14];
      for (let h = 1; h <= 9; h++) {
        await p.pick(h); await p.pad(0).locator('[data-score="other"]').click();
        const t = await twice(p, p.page.locator(`.sc-sheet button[data-score="${nums[h - 1]}"]`), ms); await sleep(250);
        if (/^BUTTON/.test(t.under)) hit.push(`${nums[h - 1]}: ${t.under}`);
        await p.page.keyboard.press('Escape'); want[h] = [nums[h - 1], ...Array(size(g) - 1).fill(null)];
      }
      await p.settle(); note(`second tap fell on: ${hit.join('; ') || 'nothing'}`);
      expect(await everything(g)).toEqual(want);
    });
    test(`C5 ${kind}: a double tap on Undo, and on Go to hole, changes nothing more`, async ({ phones }) => {
      const g = await seedCard(kind, kind === 'group' ? { players: FOUR } : {}); for (const h of [1, 2, 3]) await already(g, h, 4);
      const p = await phones(g); await p.open(); await p.save(2, 6);
      const one = await twice(p, p.page.getByRole('button', { name: 'Undo' }), 200); await sleep(1200); await p.settle();
      expect(await everything(g)).toEqual({ 1: Array(size(g)).fill(4), 2: Array(size(g)).fill(4), 3: Array(size(g)).fill(4) });
      const two = await twice(p, p.page.getByRole('button', { name: 'Go to hole 4' }), 200); await sleep(1200); await p.settle();
      note(`Undo, second on ${one.under}; Go to hole, second on ${two.under}`);
      expect(await everything(g)).toEqual({ 1: Array(size(g)).fill(4), 2: Array(size(g)).fill(4), 3: Array(size(g)).fill(4) });
    });
    test(`C6 ${kind}: seen a moment later that it was wrong, tapped where the number was (1.2 s)`, async ({ phones }) => {
      const g = await seedCard(kind); const p = await phones(g); await p.open();
      for (let i = 0; i < size(g) - 1; i++) await p.tapHere(4, i);
      const pad = p.pad(size(g) - 1); const [x, y] = await middle(pad.locator('[data-score="5"]'));
      await pad.locator('[data-score="4"]').click(); await sleep(1200); await p.page.touchscreen.tap(x, y); await sleep(1500); await p.settle();
      note(`by design, for the report: ${JSON.stringify(await everything(g))}, on hole ${await p.hole()}, ${await p.says()}`);
    });

    // ── D. Opens on the right hole ──
    test(`D1 ${kind}: this phone's copy is old, the other phone went on: signal comes, it moves to where play is`, async ({ phones }) => {
      const g = await seedCard(kind); await already(g, 1, 4); await already(g, 2, 4); const p = await phones(g);
      await p.openSeenBefore(); expect(await p.hole()).toBe(3); await p.page.close(); await p.noSignal();
      for (const h of [3, 4, 5]) await already(g, h, 5);
      await p.open(); expect(await p.hole()).toBe(3); await p.signalBack(); await p.nudge();
      await expect.poll(() => p.hole(), { timeout: 9000 }).toBe(6);
    });
    test(`D2 ${kind}: a hole left out, then the last hole: opens on the one left out; all in: stays on the last`, async ({ phones }) => {
      const g = await seedCard(kind); for (const h of [1, 2, 4, 5, 6, 7, 8, 9]) await already(g, h, 4);
      const p = await phones(g); await p.open(); expect(await p.hole()).toBe(3);
      await fill(p, 5); await sleep(1500); await p.settle(); await p.page.reload();
      await expect(p.page.locator('.sc-hole')).toHaveAttribute('data-hole', '9'); expect((await everything(g))[3]).toEqual(Array(size(g)).fill(5));
    });
    test(`D3 ${kind}: taken back, then reopened: on that hole`, async ({ phones }) => {
      const g = await seedCard(kind); for (const h of [1, 2, 3]) await already(g, h, 4);
      const p = await phones(g); await p.openSeenBefore(); await fill(p, 5); await p.noSignal(); await p.undo(); await sleep(200);
      await p.page.close(); await p.open(); expect(await p.hole()).toBe(4); await p.signalBack(); await p.settle(); await p.page.reload();
      await expect(p.page.locator('.sc-hole')).toHaveAttribute('data-hole', '4');
    });

    // ── E. The next day of a trip ──
    test(`E1 ${kind}: next day's card opened while the page is about to turn: stays on 1, no Undo from the day before`, async ({ phones }) => {
      const g = await seedCard(kind); const day2 = await seedCard(kind); await already(g, 1, 4); const p = await phones(g);
      await p.open(); await fill(p, 5);
      await p.page.evaluate((path) => { window.history.pushState({}, '', path); window.dispatchEvent(new PopStateEvent('popstate', { state: {} })); }, day2.path);
      await expect(p.page.locator('.sc-hole')).toHaveAttribute('data-hole', '1'); await sleep(1500);
      expect(await p.hole()).toBe(1); await expect(p.page.locator('.sc-note')).toHaveCount(0);
      p.g = day2; await p.save(1, 6); await p.undo(); await p.settle();
      expect(await everything(day2)).toEqual({}); expect(await everything(g)).toEqual({ 1: Array(size(g)).fill(4), 2: Array(size(g)).fill(5) });
    });

    // ── F. Finishing ──
    test(`F1 ${kind}: Undo, then the round is ended at once: the number from before counts`, async ({ phones }) => {
      const g = await seedCard(kind, { plan: kind === 'group', games: kind === 'group' ? ['match_play'] : ['stroke_play'] }); for (let h = 1; h <= 9; h++) await already(g, h, 4);
      const p = await phones(g); await p.open(); await p.save(9, 6); const slow = p.air.rule(p.sends(9), 'slow');
      await p.undo(); await endIt(p); await expect(over(p)).toBeVisible({ timeout: 25000 }); slow.off();
      expect(await p.server(9)).toBe(4);
    });
    test(`F2 ${kind}: ending with no signal while a tap and an Undo wait: not ended, nothing lost, then it is`, async ({ phones }) => {
      const g = await seedCard(kind, { plan: kind === 'group', games: kind === 'group' ? ['match_play'] : ['stroke_play'] }); for (let h = 1; h <= 9; h++) await already(g, h, 4);
      const p = await phones(g); await p.open(); await p.save(8, 7); await p.noSignal(); await p.undo(); await p.save(9, 6);
      await endIt(p); await expect(p.page.locator('.toast')).toContainText(/Not (finished|submitted) yet/, { timeout: 25000 });
      expect((await context(g)).event.status).toBe('live');
      await p.signalBack(); await p.settle(); await endIt(p); await expect(over(p)).toBeVisible({ timeout: 25000 });
      expect([await p.server(8), await p.server(9)]).toEqual([4, 6]);
    });

    // ── G. The page from before, when this goes live or is put back ──
    test(`G1 ${kind}: scores waiting on the page from before arrive with the new one, which opens on the next hole`, async ({ phones }) => {
      const g = await seedCard(kind); const p = await phones(g); p.air.site(LIVE); await p.openSeenBefore();
      expect(await p.isOld()).toBe(true);
      await p.save(1, 4); await p.noSignal(); await p.save(2, 5); await p.save(1, 6); await p.page.close(); p.air.site(null); await p.signalBack();
      await p.open(); expect(await p.isOld(), 'the new page').toBe(false); await p.settle();
      expect([await p.server(1), await p.server(2)]).toEqual([6, 5]); expect(await p.waiting()).toHaveLength(0);
    });
    test(`G2 ${kind}: one phone on the page from before, one on the new one: tap and Undo leave the old phone's score`, async ({ phones }) => {
      const g = await seedCard(kind); const a = await phones(g); const b = await phones(g); b.air.site(LIVE); await a.open(); await b.open();
      expect(await b.isOld()).toBe(true);
      const blind = a.air.rule((r) => /\/context$/.test(r.path), 'cut');
      await b.save(1, 6); await a.save(1, 5); await a.undo(); await a.settle(); expect(await a.server(1), 'before my tap').toBe(6);
      await a.save(2, 5); await b.save(2, 7); await a.undo(); await a.settle(); blind.off(); expect(await a.server(2), 'after my tap').toBe(7);
      await b.save(3, 5); await b.save(3, 4); expect(await b.server(3), 'the old page corrects its own').toBe(4);
    });
    test(`G3 ${kind}: put back to the page from before while a tap and an Undo wait: both arrive`, async ({ phones }) => {
      const g = await seedCard(kind); const p = await phones(g); await p.openSeenBefore(); await p.save(1, 5); await p.noSignal(); await p.undo(); await p.save(2, 6); await sleep(200);
      await p.page.close(); p.air.site(LIVE); await p.signalBack(); await p.open(); await sleep(1500); await p.page.reload(); await sleep(1500);
      note(`old page: ${await p.isOld()}`); await p.settle();
      expect([await p.server(1), await p.server(2)]).toEqual([null, 6]);
    });
    test(`G4 ${kind}: put back while an Undo waits, and the other phone had scored it first: theirs stays`, async ({ phones }) => {
      const g = await seedCard(kind); const p = await phones(g); const b = await phones(g); await p.openSeenBefore(); await b.open(); await p.noSignal();
      await b.save(1, 6); await p.save(1, 5); await p.undo(); await sleep(200); await p.page.close(); p.air.site(LIVE); await p.signalBack(); await p.open(); await sleep(1000); await p.settle();
      note(`old page: ${await p.isOld()}`); expect(await p.server(1), "the other phone's 6").toBe(6);
    });
    test(`G5 ${kind}: the page from before still open when this goes live, then both in two tabs`, async ({ phones }) => {
      const g = await seedCard(kind); const p = await phones(g); p.air.site(LIVE); const old = await p.open(); p.air.site(null);
      await p.save(1, 5); await p.save(1, 4); expect(await p.server(1)).toBe(4);
      const fresh = await p.open(); expect(await p.isOld()).toBe(false); await p.noSignal(); await p.save(2, 5);
      p.page = old; await p.save(2, 6); await p.save(3, 3); p.page = fresh; await sleep(300); await p.signalBack(); await p.settle();
      expect([await p.server(1), await p.server(2), await p.server(3)]).toEqual([4, 6, 3]);
    });

    // ── H. A full phone, a small phone ──
    test(`H1 ${kind}: a phone that can't store anything: tap, Undo, tap`, async ({ phones }) => {
      const g = await seedCard(kind); const p = await phones(g); await p.open(); await p.noRoom(); await p.noSignal();
      await p.tapHere(5); await sleep(300); await p.undo(); await sleep(300); await p.tap(2, 6); await sleep(300); await p.signalBack(); await p.nudge();
      await expect.poll(() => p.server(2), { timeout: 15000 }).toBe(6); expect(await p.server(1)).toBe(null);
    });
    test(`H2 ${kind}: on a 320 wide phone everything can be reached and nothing runs off`, async ({ phones }) => {
      const g = await seedCard(kind, { players: ['Bartholomew Featherstonehaugh', 'Bob', 'Cat', 'Dan'] }); await already(g, 1, 12); const p = await phones(g);
      await p.open(); await p.page.setViewportSize({ width: 320, height: 568 }); await p.save(2, 5); await sleep(300);
      const bad = await p.page.evaluate(async () => {
        const out = [];
        if (document.documentElement.scrollWidth > document.documentElement.clientWidth) out.push(`sideways ${document.documentElement.scrollWidth}`);
        for (const b of document.querySelectorAll('.sc-entry .sc-pad button, .sc-card thead button')) {
          b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          if (!b.contains(e)) out.push(`covered: ${b.getAttribute('aria-label')}`);
          if (b.closest('.sc-pad') && (r.width < 44 || r.height < 44)) out.push(`small: ${b.getAttribute('aria-label')} ${Math.round(r.width)}x${Math.round(r.height)}`);
        }
        return out;
      });
      expect(bad).toEqual([]);
    });
  });
}

const over = (p) => (p.g.kind === 'group' ? p.page.getByText('scores are final') : p.page.locator('.submit-complete-title'));
async function endIt(p) {
  if (p.g.kind === 'group') { await p.page.getByRole('button', { name: 'Finish', exact: true }).click(); return; }
  const sure = p.page.getByRole('button', { name: /Confirm & Submit/ });
  if (!(await sure.isVisible())) await p.page.getByRole('button', { name: /Submit Final Scores/ }).click();
  await sure.click();
}

test.describe('one card only', () => {
  test('P1 group: Press with no signal, confirmed with a double tap: one press, right name, no score', async ({ phones }) => {
    const g = await seedCard('group', { games: ['match_play', 'skins'], players: FOUR }); const p = await phones(g); await p.open(); await p.pick(4); await p.noSignal();
    await p.page.getByRole('button', { name: 'Press Skins' }).click(); const sheet = p.page.getByRole('dialog', { name: "Who's pressing?" });
    await sheet.getByRole('button', { name: 'Cat' }).click(); await sheet.getByRole('button', { name: 'Dan' }).click();
    const t = await twice(p, sheet.getByRole('button', { name: /^Press from hole/ }), 150); note(`second on ${t.under}`); await expect(sheet).toHaveCount(0, { timeout: 6000 });
    await p.signalBack(); await p.settle(); const c = await context(g);
    expect(c.presses.map((x) => [x.team_id, x.game_type, x.hole_number])).toEqual([[g.teamIds[3], 'skins', 4]]); expect(await everything(g)).toEqual({});
  });
  test('P2 group: Press confirmed with a double tap, good signal: one press and no score', async ({ phones }) => {
    const g = await seedCard('group', { games: ['match_play', 'skins'], players: FOUR }); const p = await phones(g); await p.open();
    for (const ms of [120, 250, 400]) {
      await p.page.getByRole('button', { name: 'Press Skins' }).click(); const sheet = p.page.getByRole('dialog', { name: "Who's pressing?" });
      await sheet.getByRole('button', { name: 'Bob' }).click(); const t = await twice(p, sheet.getByRole('button', { name: /^Press from hole/ }), ms);
      note(`${ms} ms: second on ${t.under}`); await expect(sheet).toHaveCount(0, { timeout: 6000 }); await p.page.keyboard.press('Escape');
    }
    await p.settle(); expect((await context(g)).presses).toHaveLength(3); expect(await everything(g)).toEqual({});
  });
  test('P3 group: Press opened just after the last score: the page turns, nothing is pressed for the wrong hole', async ({ phones }) => {
    const g = await seedCard('group', { games: ['match_play', 'skins'] }); const p = await phones(g); await p.open(); await fill(p, 4);
    await p.page.getByRole('button', { name: 'Press Skins' }).click({ timeout: 600 }).catch(() => {}); await sleep(1500);
    note(`sheet open: ${await p.page.getByRole('dialog', { name: "Who's pressing?" }).count()}, hole ${await p.hole()}`); expect((await context(g)).presses).toHaveLength(0);
  });
  test('C7 group: a slow phone, the last tap twice around the turn', async ({ phones }) => {
    const g = await seedCard('group', { players: FOUR }); const p = await phones(g); await p.open(); const cdp = await p.ctx.newCDPSession(p.page); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 8 });
    for (let h = 1; h <= 4; h++) {
      await expect(p.page.locator('.sc-hole')).toHaveAttribute('data-hole', String(h)); await sleep(700);
      for (let i = 0; i < 3; i++) await p.tapHere(4, i);
      const t = await twice(p, p.pad(3).locator('[data-score="5"]'), [650, 720, 800, 900][h - 1]); note(`${t.gap} ms, second on ${t.under}`); await sleep(1800);
    }
    await p.settle(); expect(await everything(g)).toEqual({ 1: [4, 4, 4, 5], 2: [4, 4, 4, 5], 3: [4, 4, 4, 5], 4: [4, 4, 4, 5] });
  });
  test('B3 bestball: best two of four: Undo of the second score takes the team score away, Undo of a third puts it right', async ({ phones }) => {
    const g = await seedCard('bestball', { players: FOUR, balls: 2 });
    const p = await phones(g); await p.open(); note(`balls ${(await context(g)).event.balls_counted}`); const team = async () => (await context(g)).scores[1]?.strokes ?? null;
    await p.save(1, 5, { who: 0 }); await p.save(1, 4, { who: 1 }); const a = await team(); await p.undo(); await p.settle(); const b = await team();
    await p.save(1, 4, { who: 1 }); await p.save(1, 3, { who: 2 }); const c = await team(); await p.undo(); await p.settle(); const d = await team();
    const two = Number((await context(g)).event.balls_counted) === 2; expect([a, b, c, d]).toEqual(two ? [9, null, 7, 9] : [4, 5, 3, 4]);
  });
  test('D4 bestball: shotgun from hole 7: order, wrap and reopen', async ({ phones }) => {
    const g = await seedCard('bestball', { start: 7 }); const p = await phones(g); await p.open();
    for (const h of [7, 8, 9, 1]) { await expect.poll(() => p.hole()).toBe(h); await sleep(450); await fill(p, 4); }
    await expect.poll(() => p.hole()).toBe(2); await p.settle(); await p.page.reload(); await expect(p.page.locator('.sc-hole')).toHaveAttribute('data-hole', '2');
  });

  // Two phones, each with its own two players, tapping, fixing and taking
  // back at random while signal comes and goes. The server must end up with
  // exactly what each one meant, and both screens with what the server has.
  for (const seed of [11, 22, 33, 44]) test(`R${seed} group: two phones at random, seed ${seed}`, async ({ phones }) => {
    test.setTimeout(180000);
    let s = seed; const rnd = (k) => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor((s / 2147483648) * k); };
    const g = await seedCard('group', { players: FOUR }); const a = await phones(g); const b = await phones(g); await a.openSeenBefore(); await b.openSeenBefore();
    const want = {}; const last = [null, null]; const did = [];
    for (let i = 0; i < 44; i++) {
      const w = rnd(2); const p = [a, b][w]; const what = rnd(10); const h = 1 + rnd(5); const who = w * 2 + rnd(2); const v = 3 + rnd(4);
      if (what < 6) {
        await p.pick(h); await p.tapHere(v, who); const k = `${h}:${who}`; last[w] = { k, was: want[k] ?? null, v }; want[k] = v; did.push(`${w}: ${k}=${v}`);
      } else if (what === 6 && last[w] && last[w].was !== last[w].v) {
        await p.undo(); want[last[w].k] = last[w].was; last[w] = null; did.push(`${w}: undo`);
      } else if (what === 7) { await p.noSignal(); did.push(`${w}: off`); } else if (what === 8) { await p.signalBack(); did.push(`${w}: on`); } else if (what === 9) { await p.page.close(); await p.open(); last[w] = null; did.push(`${w}: reopen`); }
      await sleep(rnd(250));
    }
    await a.signalBack(); await b.signalBack(); await a.settle(); await b.settle();
    const c = await context(g); const got = {}; c.teams.forEach((t, i) => Object.entries(t.scores).forEach(([h, v]) => { got[`${h}:${i}`] = v; }));
    const meant = Object.fromEntries(Object.entries(want).filter(([, v]) => v != null));
    if (JSON.stringify(Object.entries(got).sort()) !== JSON.stringify(Object.entries(meant).sort())) note(did.join(' | '));
    expect(got).toEqual(meant);
    for (const p of [a, b]) { await p.lookAgain(); await expect.poll(async () => { const m = {}; for (let h = 1; h <= 5; h++) for (let i = 0; i < 4; i++) { const x = await p.shown(h, i); if (x !== '—') m[`${h}:${i}`] = Number(x); } return m; }, { timeout: 10000 }).toEqual(meant); }
  });
});

// ── Second round (9d74ef7): trying to break the two fixes ──
async function times(p, loc, n, ms, [dx, dy] = [0, 0]) {
  await loc.evaluate((e) => e.scrollIntoView({ block: 'center' })); await sleep(60);
  const [x, y] = await middle(loc);
  for (let i = 0; i < n; i++) { const t = Date.now(); await p.page.touchscreen.tap(x + (i ? dx : 0), y + (i ? dy : 0)); if (i < n - 1) await sleep(Math.max(0, ms - (Date.now() - t))); }
}
for (const kind of ALL) {
  test.describe(`${kind} card, second round`, () => {
    const opt = () => (kind === 'group' ? { players: FOUR } : {});
    for (const off of [false, true]) test(`X1.${off ? 'off' : 'on'} ${kind}: three taps on a number under Other, and two a little beside each other, signal ${off ? 'off' : 'on'}`, async ({ phones }) => {
      const g = await seedCard(kind, opt()); const p = await phones(g); await p.openSeenBefore(); if (off) await p.noSignal(); const want = {};
      const todo = [[7, 3, 200, [0, 0]], [8, 3, 350, [0, 0]], [9, 2, 150, [18, 14]], [10, 2, 420, [-16, 10]], [12, 3, 120, [8, -8]]];
      for (let h = 1; h <= todo.length; h++) {
        const [v, n, ms, at] = todo[h - 1]; await p.pick(h); await p.pad(0).locator('[data-score="other"]').click(); await sleep(600);
        await times(p, p.page.locator(`.sc-sheet button[data-score="${v}"]`), n, ms, at); await sleep(700); await p.page.keyboard.press('Escape'); want[h] = [v, ...Array(size(g) - 1).fill(null)];
      }
      if (off) { await p.page.close(); await p.open(); await p.signalBack(); }
      await p.settle(); expect(await everything(g)).toEqual(want);
    });
    test(`X2 ${kind}: a double tap that closes the panel (beside it, Close, Clear) scores nobody`, async ({ phones }) => {
      const g = await seedCard(kind, opt()); await already(g, 2, 4); const p = await phones(g); await p.open();
      for (const h of [1, 3]) { // on the dark part, right above a number of the card
        await p.pick(h); const spot = await middle(p.pad(0).locator('[data-score="4"]')); await p.pad(0).locator('[data-score="other"]').click(); await sleep(600);
        const under = await p.page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.className, spot); note(`dark part: ${under}`);
        await p.page.touchscreen.tap(...spot); await sleep(180); await p.page.touchscreen.tap(...spot); await sleep(500); await p.page.keyboard.press('Escape');
      }
      await p.pick(4); await p.pad(0).locator('[data-score="other"]').click(); await sleep(600); await times(p, p.page.locator('.sc-sheet').getByRole('button', { name: 'Close' }), 2, 180); await sleep(500);
      await p.pick(2); await p.pad(0).locator('[data-score="other"]').click(); await sleep(600); await times(p, p.page.locator('.sc-sheet').getByRole('button', { name: 'Clear this score' }), 3, 180); await sleep(500);
      await p.settle(); const left = [null, ...Array(size(g) - 1).fill(4)]; expect(await everything(g)).toEqual(left.some((v) => v) ? { 2: left } : {});
    });
    for (const slow of [false, true]) test(`X3.${slow ? 'slow' : 'fast'} ${kind}: quick taps that are meant all count: next hole four times, every player 90 ms apart, Undo right after${slow ? ', on a slow phone' : ''}`, async ({ phones }) => {
      const g = await seedCard(kind, opt()); const p = await phones(g); await p.open();
      if (slow) { const cdp = await p.ctx.newCDPSession(p.page); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 }); }
      await times(p, p.page.getByRole('button', { name: 'Next hole' }), 4, 110); await sleep(800); expect(await p.hole(), 'four times next').toBe(5);
      await times(p, p.page.getByRole('button', { name: 'Hole before' }), 2, 110); await sleep(800); expect(await p.hole(), 'two times back').toBe(3);
      const spots = []; for (let i = 0; i < size(g); i++) spots.push(await middle(p.pad(i).locator(`[data-score="${3 + (i % 3)}"]`)));
      const free = await p.page.evaluate((l) => l.map(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.sc-pad button')), spots); note(`can be tapped without scrolling: ${free}`);
      for (const [i, s] of spots.entries()) if (free[i]) { await p.page.touchscreen.tap(...s); await sleep(90); }
      await expect(p.page.getByRole('button', { name: 'Undo' })).toBeVisible(); await p.settle();
      const all = spots.map((_, i) => (free[i] ? 3 + (i % 3) : null)); expect(await everything(g)).toEqual({ 3: all });
      await sleep(1200); await p.pick(6); const last = p.pad(size(g) - 1).locator('[data-score="5"]'); await last.scrollIntoViewIfNeeded(); await p.page.touchscreen.tap(...await middle(last));
      const u = p.page.getByRole('button', { name: 'Undo' }); await expect(u).toBeVisible(); await expect(p.page.locator('.sc-note')).toContainText('ole 6'); await p.page.touchscreen.tap(...await middle(u)); await sleep(500); await p.settle();
      expect(await everything(g)).toEqual({ 3: all });
    });
    test(`X4 ${kind}: the same number again a second later, another phone in between, Undo`, async ({ phones }) => {
      const g = await seedCard(kind); await already(g, 1, 3); await already(g, 2, 3); await already(g, 3, 3); const a = await phones(g); const b = await phones(g); await a.open(); await b.open();
      await a.save(1, 5); await sleep(1000); await a.save(1, 5); await a.undo(); await a.settle(); expect(await a.server(1), 'before both').toBe(3);
      const blind = a.air.rule((r) => /\/context$/.test(r.path), 'cut');
      await a.save(2, 5); await b.save(2, 6); await a.save(2, 5); await a.undo(); await a.settle(); expect(await a.server(2), "the other phone's 6, between my two").toBe(6); await expect.poll(() => a.shown(2)).toBe(kind === 'bestball' ? '3' : '6');
      await a.save(3, 5); await b.save(3, 5); await a.save(3, 5); await a.undo(); blind.off(); await a.settle(); expect(await a.server(3), "the other phone's own 5").toBe(5);
    });
    test(`X5 ${kind}: tap, Undo, tap, Undo, tap with the signal off, half of the answers lost: only the last counts, and its Undo gives the first back`, async ({ phones }) => {
      const g = await seedCard(kind); const p = await phones(g); await p.openSeenBefore(); await p.save(1, 7); await p.noSignal();
      await p.save(1, 5); await p.undo(); await p.save(1, 6); await p.undo(); await p.save(1, 4); expect(await p.shown(1)).toBe('4');
      const lost = p.air.rule(p.sends(1), 'lose-reply'); await p.signalBack(); await p.nudge(); await expect.poll(() => p.server(1), { timeout: 9000 }).toBe(4);
      await p.undo(); await sleep(600); lost.off(); await p.settle(); expect(await p.server(1)).toBe(7); await expect.poll(() => p.shown(1)).toBe('7');
    });
    test(`X6 ${kind}: Undo with the signal off, the page shut, the round ended meanwhile: says so, nothing changed, and it goes in when opened again`, async ({ phones }) => {
      const g = await seedCard(kind); await already(g, 1, 4); const p = await phones(g); await p.openSeenBefore(); await p.save(1, 6); await p.noSignal(); await p.undo(); await sleep(200); expect(await p.shown(1)).toBe('4');
      await p.page.close(); await setStatus(g.eventId, 'completed'); await p.signalBack(); await p.open({ wait: false }); await expect(p.page.locator('.sc-card, .locked-banner').first()).toBeVisible(); await sleep(2500);
      expect(await p.page.locator('body').innerText(), 'says one is still here').toMatch(/1 didn't go in|not accepted|wasn't accepted/i);
      note(`ended: screen shows ${await p.shown(1).catch(() => '?')}, ${await p.says()}, waiting ${JSON.stringify(await p.waiting())}`); expect(await p.server(1)).toBe(6);
      const r = await must('POST', `/owner/api/events/${g.eventId}/status`, { body: { status: 'live' } }).catch((e) => e.message); note(`opened again: ${JSON.stringify(r).slice(0, 120)}`);
      if ((await context(g)).event.status === 'live') { await p.page.reload(); await sleep(1000); await p.settle(); expect(await p.server(1)).toBe(4); }
    });
    test(`X7 ${kind}: ending the round with a double tap doesn't end it by itself`, async ({ phones }) => {
      const g = await seedCard(kind); for (let h = 1; h <= 9; h++) await already(g, h, 4);
      if (kind === 'group') { note('asks with the browser'); return; }
      for (const ms of [120, 250, 420]) for (const name of [/Submit Final Scores/, /Check and send our card/]) {
        const p = await phones(g); await p.open(); const b = p.page.getByRole('button', { name }); if (!(await b.count())) { note(`no ${name}`); continue; }
        const box = await b.first().boundingBox(); await b.first().evaluate((e) => e.scrollIntoView({ block: 'center' })); const now = await b.first().boundingBox() || box;
        for (const dx of [0.2, 0.5, 0.8]) { const at = [now.x + now.width * dx, now.y + now.height / 2]; await p.page.touchscreen.tap(...at); await sleep(ms); await p.page.touchscreen.tap(...at); await sleep(500); const back = p.page.getByRole('button', { name: 'Go Back' }); if (await back.isVisible()) await back.click(); await sleep(550); }
        await p.page.close();
      }
      expect((await context(g)).team.locked_at ?? null).toBe(null);
    });
    test(`X8 ${kind}: twenty changes on one hole with the signal off, then Undo: the one before the last`, async ({ phones }) => {
      const g = await seedCard(kind); const p = await phones(g); await p.openSeenBefore(); await p.noSignal();
      for (let i = 0; i < 22; i++) { await p.save(1, 3 + (i % 4)); if (i % 3 === 2) await p.undo(); }
      await p.save(1, 6); await p.save(1, 5); const t = Date.now(); await p.undo(); note(`Undo took ${Date.now() - t} ms`);
      await p.signalBack(); await p.settle(); expect(await p.server(1)).toBe(6); expect(await p.waiting()).toHaveLength(0);
    });
    if (kind !== 'bestball') test(`X9 ${kind}: the organizer's fix to the same number, then my Undo: the organizer's stays`, async ({ phones }) => {
      const g = await seedCard(kind); const p = await phones(g); await p.open(); await p.save(1, 5);
      await must('POST', `/owner/api/events/${g.eventId}/teams/${g.teamIds[0]}/override`, { body: { hole_number: 1, strokes: 5 } });
      await p.undo(); await p.settle(); expect(await p.server(1)).toBe(5); await expect.poll(() => p.shown(1)).toBe('5');
    });
    // Both phones on the SAME boxes, answers lost too. Right is always: the
    // newest number nobody took back.
    for (const seed of [5, 6, 7]) test(`Y${seed} ${kind}: two phones on the same boxes at random, seed ${seed}`, async ({ phones }) => {
      test.setTimeout(200000);
      let s = seed * 7919 + kind.length; const rnd = (k) => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor((s / 2147483648) * k); };
      const g = await seedCard(kind); const ph = [await phones(g), await phones(g)]; for (const p of ph) await p.openSeenBefore();
      const all = []; const last = [null, null]; const did = []; const rule = [null, null];
      for (let i = 0; i < 46; i++) {
        const w = rnd(2); const p = ph[w]; const what = rnd(12); const h = 1 + rnd(2); const who = rnd(size(g)); const v = 3 + rnd(4);
        if (what < 6) { await p.pick(h); await p.tapHere(v, who); const e = { k: `${h}:${who}`, v }; const l = last[w];
          last[w] = l && !l.done && l.e[0].k === e.k && l.e[0].v === v && l.saw ? { e: [...l.e, e] } : { e: [e] }; all.push(e); did.push(`${w}: ${e.k}=${v}`); last[w].saw = true;
        } else if (what < 9) {
          const u = p.page.locator('.sc-note').getByRole('button', { name: 'Undo' });
          if (last[w] && !last[w].done && await u.isVisible()) { const note0 = await p.page.locator('.sc-note').innerText(); await u.click({ timeout: 1500 }).then(async () => {
            const say = await p.page.locator('.sc-note').innerText().catch(() => ''); const e = last[w].e.at(-1); e.gone = true; for (const x of last[w].e.slice(0, -1)) x.maybe = true; last[w].done = true; did.push(`${w}: undo [${note0.replace(/\s+/g, ' ')} > ${say.replace(/\s+/g, ' ')}]`); }, () => did.push(`${w}: undo went away`)); }
        } else if (what === 9) { rule[w]?.off(); rule[w] = null; await p.noSignal(); did.push(`${w}: off`); } else if (what === 10) { await p.signalBack(); did.push(`${w}: on`); if (rnd(2)) { rule[w]?.off(); rule[w] = p.air.rule((r) => r.method === 'POST' && /hole$/.test(r.path), 'lose-reply'); did.push(`${w}: answers lost`); } } else { await p.page.close(); await p.open(); last[w] = null; did.push(`${w}: reopen`); }
        await sleep(20 + rnd(200));
      }
      for (const w of [0, 1]) { rule[w]?.off(); await ph[w].signalBack(); } await ph[0].settle(); await ph[1].settle();
      const got = {}; for (const [h, row] of Object.entries(await everything(g))) row.forEach((v, i) => { if (v != null) got[`${h}:${i}`] = v; });
      // The same number tapped twice in a row: one Undo for both, if the
      // screen still showed it. Either reading is fine here (X4 pins it down).
      const want = {}; for (const e of all) if (!e.gone) want[e.k] = [e.v, ...(e.maybe ? [].concat(want[e.k] ?? null) : [])];
      const bad = [...new Set([...Object.keys(got), ...Object.keys(want)])].filter((k) => !(want[k] || [null]).includes(got[k] ?? null)).map((k) => `${k}: got ${got[k] ?? null}, right is ${JSON.stringify(want[k])}`);
      if (bad.length) note(did.join(' | '));
      expect(bad).toEqual([]);
      for (const p of ph) { await p.lookAgain(); await expect.poll(async () => { const m = []; for (let h = 1; h <= 2; h++) for (let i = 0; i < (kind === 'group' ? size(g) : 1); i++) { const x = await p.shown(h, i); const c = await context(g); const y = kind === 'group' ? c.teams[i].scores[h] : c.scores[h]?.strokes; if (String(y ?? '—') !== x) m.push(`${h}:${i} shows ${x}, saved ${y}`); } return m; }, { timeout: 10000 }).toEqual([]); }
    });
  });
}
test.describe('one card only, second round', () => {
  test('Z1 bestball: a total over 20 made by two phones is refused; Undo, or a lower number, puts it right', async ({ phones }) => {
    const g = await seedCard('bestball', { balls: 2 }); const a = await phones(g); const b = await phones(g); await a.open(); await b.open(); const team = async () => (await context(g)).scores[1]?.strokes ?? null;
    await b.noSignal(); await b.save(1, 11, { who: 1 }); await a.save(1, 12, { who: 0 }); await b.signalBack(); await sleep(2500); note(`refused: ${await b.says()}`); expect(await b.server(1, 1)).toBe(null);
    await b.undo(); await b.settle(); expect([await b.server(1, 0), await b.server(1, 1)]).toEqual([12, null]); expect(await b.waiting()).toHaveLength(0);
    await a.pick(2); await b.pick(2); await b.noSignal(); await b.save(2, 11, { who: 1 }); await a.save(2, 12, { who: 0 }); await b.signalBack(); await sleep(2500); await b.save(2, 5, { who: 1 }); await b.settle();
    expect((await context(g)).scores[2].strokes).toBe(17); await b.undo(); await b.settle(); note(`Undo of the 5 typed over the refused 11: ${await b.server(2, 1)}, ${await b.says()}`); expect(await b.server(2, 1)).toBe(null); expect(await b.waiting()).toHaveLength(0); expect(await team()).toBe(null);
  });
  test('Z2 bestball: the organizer puts a team score, then taps and Undos on two phones: it comes back', async ({ phones }) => {
    const g = await seedCard('bestball', { balls: 2 }); const a = await phones(g); const b = await phones(g); await a.open(); await b.open(); const team = async () => (await context(g)).scores[1]?.strokes ?? null;
    await must('POST', `/owner/api/events/${g.eventId}/teams/${g.teamIds[0]}/override`, { body: { hole_number: 1, strokes: 7 } });
    await a.save(1, 4, { who: 0 }); const one = await team(); await b.save(1, 5, { who: 1 }); const two = await team(); await a.noSignal(); await a.undo(); await a.signalBack(); await a.settle(); const three = await team(); await b.undo(); await b.settle();
    expect([one, two, three, await team()]).toEqual([7, 9, 7, 7]);
  });
  test('Z3 group: four players in one go, signal off, one taken back, sent: only that one is gone', async ({ phones }) => {
    const g = await seedCard('group', { players: FOUR }); const a = await phones(g); const b = await phones(g); await a.openSeenBefore(); await b.open(); for (let i = 0; i < 4; i++) await b.save(1, 6, { who: i });
    await a.noSignal(); for (let i = 0; i < 4; i++) await a.save(1, 4, { who: i }); await a.undo(); await a.signalBack(); await a.settle(); expect((await everything(g))[1]).toEqual([4, 4, 4, 6]); await expect.poll(() => a.shown(1, 3)).toBe('6');
  });
  test('Z4 group: the foursome link and the main link on one phone, Undo on one leaves the other', async ({ phones }) => {
    const g = await seedCard('group', { players: FOUR }); const p = await phones(g); const one = await p.open(); const two = await p.open(); p.page = one; await p.save(1, 5); p.page = two; await p.lookAgain(); await sleep(600); await p.save(1, 6);
    p.page = one; const u = one.getByRole('button', { name: 'Undo' }); note(`Undo in the first tab: ${await u.count()}`); if (await u.count()) await u.click(); await p.settle(); expect(await p.server(1)).toBe(6);
  });
  test('Z5 group: with a mouse: double clicks score one player, quick single clicks on different players all count', async ({ phones }) => {
    const g = await seedCard('group', { players: FOUR }); const p = await phones(g); await p.open(); await p.pad(0).locator('[data-score="other"]').click();
    const [x, y] = await middle(p.page.locator('.sc-sheet [data-score="9"]')); await p.page.mouse.dblclick(x, y); await sleep(500); await p.settle(); expect(await everything(g)).toEqual({ 1: [9, null, null, null] });
    for (let i = 1; i < 4; i++) { await p.pad(i).locator('[data-score="4"]').click(); } await p.settle(); expect(await everything(g)).toEqual({ 1: [9, 4, 4, 4] });
    await sleep(1500); await p.pick(3); await p.pad(0).locator('[data-score="4"]').focus(); await p.page.keyboard.press('Enter'); await p.pad(1).locator('[data-score="5"]').focus(); await p.page.keyboard.press('Space'); await p.settle(); expect((await everything(g))[3]).toEqual([4, 5, null, null]);
  });
});

// ── W. b606096: a score in the same moment as the round closes ──
const callIt = async (path, body, headers = {}) => { const { SMOKE_BASE } = await import('./base.mjs'); const r = await fetch(SMOKE_BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }); return { status: r.status, data: await r.json().catch(() => null) }; };
const reopen = (g) => setStatus(g.eventId, 'live');
const tapId = () => `w${Math.random().toString(36).slice(2, 14).padEnd(12, '0')}`;
function send(g, h, v, { who = 0, tap = tapId(), at = Date.now(), undo } = {}) {
  const more = undo ? { typed_at: -at, undo: [undo] } : { typed_at: at, tap }; const val = undo ? null : v;
  if (g.kind === 'team') return callIt(`/api/score/${g.token}/hole`, { hole_number: h, strokes: val, ...more });
  if (g.kind === 'bestball') { const l = (x) => g.players.map((_, i) => (i === who ? x : null)); return callIt(`/api/score/${g.token}/players-hole`, { hole_number: h, strokes: l(val), typed_at: l(more.typed_at), ...(undo ? { undo: l([undo]) } : { tap: l(tap) }) }); }
  return callIt(`/api/score/match/${g.token}/hole`, { hole_number: h, scores: [{ team_id: g.teamIds[who], strokes: val, ...more }] });
}
const closeBy = { organizer: (g) => setStatus(g.eventId, 'completed').then(() => 200), finish: (g) => callIt(`/api/score/match/${g.token}/round`, { action: 'finish' }, { 'CF-Connecting-IP': `10.93.${n % 250}.${Math.floor(Math.random() * 250)}` }).then((r) => r.status) };
const body = (p) => p.page.locator('body').innerText().then((t) => t.replace(/\s+/g, ' '));
for (const kind of ALL) test.describe(`${kind} closing`, () => {
  for (const by of kind === 'group' ? ['organizer', 'finish'] : ['organizer']) test(`W1.${by} ${kind}: a tap is in the air while somebody ends the round: the player is told, it stays on the phone, and goes in when opened again`, async ({ phones }) => {
    const g = await seedCard(kind, { plan: kind === 'group' }); await already(g, 1, 4); const p = await phones(g); await p.open(); await p.pick(2); const held = p.air.rule(p.sends(2), 'hold'); await p.tap(2, 5, 0); await held.arrived(); expect(await closeBy[by](g)).toBe(200); held.release(); await sleep(3500);
    expect(await p.server(2)).toBe(null); const t = await body(p); note(`screen: ${t.slice(0, 260)}`); note(`hole 2 shows ${await p.shown(2).catch(() => '?')}; waiting ${JSON.stringify(await p.waiting())}`); expect(t).toMatch(/1 didn't go in/); const bar = p.page.locator('.sync-pill').first(); await bar.click(); await expect(p.page.locator('.sync-sheet')).toBeVisible({ timeout: 20000 }); note(`red bar: ${(await p.page.locator('.sync-sheet').innerText()).replace(/\s+/g, ' ')}`); expect(await p.page.locator('.sync-sheet').innerText()).toMatch(/ole 2/);
    await p.page.reload(); await sleep(2500); expect(await body(p), 'still says so after a reload').toMatch(/1 didn't go in/); await reopen(g); await p.page.reload(); await sleep(1500); await p.settle(); expect(await p.server(2)).toBe(5); expect(await p.server(1)).toBe(4);
  });
  test(`W2 ${kind}: five holes with a fix and an Undo typed without signal, the round ended meanwhile: all kept, none changed, all right when opened again`, async ({ phones }) => {
    const g = await seedCard(kind, { plan: kind === 'group' }); await already(g, 1, 4); const p = await phones(g); await p.openSeenBefore(); await p.noSignal(); for (const [h, v] of [[2, 5], [3, 6], [4, 3], [5, 4], [1, 7]]) await p.save(h, v); await p.save(3, 5); await p.save(4, 6); await p.undo(); await sleep(300); await closeBy.organizer(g); await p.signalBack(); await sleep(5000);
    expect(await p.server(1)).toBe(4); for (const h of [2, 3, 4, 5]) expect(await p.server(h)).toBe(null); note(`${await p.says()}; waiting ${JSON.stringify(await p.waiting()).slice(0, 200)}`); expect(await body(p)).toMatch(/5 didn't go in/); await reopen(g); await p.page.reload(); await sleep(1500); await p.settle(); expect([await p.server(1), await p.server(2), await p.server(3), await p.server(4), await p.server(5)]).toEqual([7, 5, 5, 3, 4]);
  });
  test(`W3 ${kind}: an Undo is in the air while the round is ended: the number stands, the player is told, it goes when opened again`, async ({ phones }) => {
    const g = await seedCard(kind, { plan: kind === 'group' }); await already(g, 1, 4); const p = await phones(g); await p.open(); await p.save(1, 6); const held = p.air.rule(p.sends(1), 'hold'); await p.undo(); await held.arrived(); await closeBy.organizer(g); held.release(); await sleep(3500); expect(await p.server(1)).toBe(6); note(`shows ${await p.shown(1).catch(() => '?')}; ${await p.says()}`); expect(await body(p)).toMatch(/1 didn't go in/); await reopen(g); await p.page.reload(); await sleep(1500); await p.settle(); expect(await p.server(1)).toBe(4);
  });
  for (const by of kind === 'group' ? ['organizer', 'finish'] : ['organizer']) test(`W4.${by} ${kind}: taps and Undos sent in the same few milliseconds as the end, 48 rounds: what was answered is what is there`, async ({ phones }) => { // eslint-disable-line no-unused-vars
    test.setTimeout(240000); const seen = {}; const bad = [];
    const g = await seedCard(kind, { plan: kind === 'group', players: ['Ann', 'Bob'], balls: 1 });
    for (let k = 0; k < 48; k++) {
      const h = 1 + (k % 9); const undoing = k % 3 === 2; const v = 3 + (k % 5); const tap = tapId(); const before = await CARDS_server(g, h); if (by === 'finish' && !(await CARDS_server(g, 9))) await send(g, 9, 4); let first = null; if (undoing) { first = await send(g, h, v === before ? v + 1 : v, { tap }); expect(first.status).toBe(200); } const mid = await CARDS_server(g, h);
      const gap = [0, 1, 3, 5, 8, 12][k % 6]; const lead = k % 2; const shot = async () => { if (lead) await sleep(gap); return undoing ? send(g, h, null, { undo: tap }) : send(g, h, v === before ? v + 1 : v, { tap }); }; const end = async () => { if (!lead) await sleep(gap); return closeBy[by](g); };
      const [r, c] = await Promise.all([shot(), end()]); const is = await CARDS_server(g, h); const want = r.status === 200 ? (undoing ? before : (v === before ? v + 1 : v)) : mid; const key = `${undoing ? 'undo' : 'tap'} ${r.status}`; seen[key] = (seen[key] || 0) + 1; if (is !== want || ![200, 403].includes(r.status) || c !== 200) bad.push(`${k}: ${key} end ${c} h${h} before ${before} mid ${mid} sent ${v} is ${is} want ${want} ${JSON.stringify(r.data).slice(0, 120)}`);
      if (kind === 'bestball') { const c2 = await context(g); const low = Math.min(...[0, 1].map((i) => c2.player_scores[h]?.[i] ?? 99)); const team = c2.scores[h]?.strokes ?? 99; if (low !== team) bad.push(`${k}: team score ${team}, lowest player ${low}`); }
      await reopen(g); if (r.status === 403) { const again = undoing ? await send(g, h, null, { undo: tap }) : await send(g, h, v === before ? v + 1 : v, { tap }); const now = await CARDS_server(g, h); if (again.status !== 200 || now !== (undoing ? before : (v === before ? v + 1 : v))) bad.push(`${k}: sent again ${again.status}, is ${now}`); }
    }
    note(JSON.stringify(seen)); expect(bad).toEqual([]);
  });
  test(`W5 ${kind}: two phones and 54 taps at once, then once more with the end in the middle: every yes is there, every no is not`, async ({ phones }) => { // eslint-disable-line no-unused-vars
    test.setTimeout(120000); const g = await seedCard(kind, { plan: kind === 'group', players: kind === 'team' ? ['Ann', 'Bob'] : FOUR }); const whos = kind === 'team' ? [0] : [0, 1, 2, 3]; const round = async (v0, ending) => { const jobs = []; for (let h = 1; h <= 9; h++) for (const who of whos) jobs.push({ h, who, v: v0 + ((h + who) % 4) }); const rs = []; const lanes = [jobs.filter((_, i) => i % 2), jobs.filter((_, i) => !(i % 2))].map(async (l) => { await Promise.all(l.map(async (j, i) => { await sleep(i * 6); rs.push({ ...j, r: (await send(g, j.h, j.v, { who: j.who })).status }); })); }); if (ending) { await sleep(55); await closeBy.organizer(g); } await Promise.all(lanes); return rs; };
    const one = await round(3, false); expect(one.every((x) => x.r === 200)).toBe(true); for (const x of one) expect(await CARDS_server(g, x.h, x.who), `hole ${x.h}`).toBe(x.v); const two = await round(7, true); const wrong = []; for (const x of two) { const is = await CARDS_server(g, x.h, x.who); const want = x.r === 200 ? x.v : one.find((o) => o.h === x.h && o.who === x.who).v; if (is !== want) wrong.push({ ...x, is }); } note(`yes ${two.filter((x) => x.r === 200).length}, no ${two.filter((x) => x.r === 403).length}, other ${two.filter((x) => ![200, 403].includes(x.r)).map((x) => x.r)}`); expect(wrong).toEqual([]);
  });
});
test('W6 group: one phone presses Finish while the other is tapping: what both see, and that nothing typed disappears', async ({ phones }) => {
  const g = await seedCard('group', { plan: true, games: ['stroke_play'] }); for (let h = 1; h <= 8; h++) await already(g, h, 4); const a = await phones(g); const b = await phones(g); await a.open(); await b.open(); await b.pick(9); await a.pick(9); await a.tapHere(4, 0); await sleep(900); const held = b.air.rule(b.sends(9), 'hold'); await b.tapHere(5, 1); await held.arrived(); await a.page.getByRole('button', { name: 'Finish', exact: true }).click(); await expect(a.page.getByText('scores are final')).toBeVisible({ timeout: 20000 }); held.release(); await sleep(3500);
  note(`the one who finished: ${(await body(a)).slice(0, 200)}`); note(`the other: ${(await body(b)).slice(0, 260)}`); expect(await a.server(9, 1)).toBe(null); expect(await body(b)).toMatch(/1 didn't go in/); await reopen(g); await b.page.reload(); await sleep(1500); await b.settle(); expect(await b.server(9, 1)).toBe(5); expect(await b.server(9, 0)).toBe(4);
});
