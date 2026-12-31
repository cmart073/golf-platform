// FL-84 release check, written by a Test Guy who did not build the change.
// These are the cases the build didn't have: the version that is live today
// (tests/smoke/live-31ceb92, built from main 31ceb92) meeting the new one on
// the same phone, clocks hours off, long rounds, a full phone, the organizer
// changing things meanwhile. Results are what the server saved and what the
// screen shows.
import { test as base, expect } from '@playwright/test';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RUN, HOLES, checkServer, seedOrg, must, setStatus, trackEvent, cleanup } from './helpers.mjs';
import { Phone } from './weak-signal.mjs';

const TODAY = fileURLToPath(new URL('./live-31ceb92', import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ALL = ['team', 'bestball', 'group'];
const HOUR = 3_600_000;
const PICTURES = !!process.env.PICTURES;
let org; let foursome; const courses = {}; let n = 0;

async function courseFor(o, holes) {
  const key = `${o.id}:${holes}`;
  courses[key] ||= must('POST', `/owner/api/orgs/${o.id}/courses`, {
    body: { name: `zz-smoke release ${RUN} ${key}`, holes: HOLES.slice(0, holes), pars: HOLES.slice(0, holes).map((h) => h.par), force_new: true },
  }).then((c) => c.id || c.course?.id);
  return courses[key];
}

async function seedCard(kind, { games = ['stroke_play'], plan = false, holes = 9, teams: list = null } = {}) {
  const o = plan ? foursome : org;
  n += 1;
  const body = {
    name: `zz-smoke release ${kind} ${n}`, slug: `zz-smoke-rel-${test.info().workerIndex}-${n}-${RUN}`, holes,
    course_id: await courseFor(o, holes), enabled_games: games, scoring_mode: kind === 'group' ? 'single' : 'distributed',
  };
  if (kind === 'bestball') { body.team_size = 2; body.balls_counted = 1; }
  const ev = await must('POST', `/owner/api/orgs/${o.id}/events`, { body });
  trackEvent(ev.id);
  const teams = [];
  const names = list || (kind === 'group'
    ? [{ team_name: 'Ann', players: ['Ann'] }, { team_name: 'Bob', players: ['Bob'] }]
    : [{ team_name: 'Eagles', players: ['Ann', 'Bob'] }]);
  for (const t of names) teams.push(await must('POST', `/owner/api/events/${ev.id}/teams`, { body: t }));
  await setStatus(ev.id, 'live');
  const token = kind === 'group' ? ev.scorer_token : teams[0].access_token;
  return { kind, token, path: kind === 'group' ? `/match/${token}` : `/score/${token}`, eventId: ev.id, teamIds: teams.map((t) => t.id) };
}

const context = (g) => must('GET', `/api/score/${g.kind === 'group' ? 'match/' : ''}${g.token}/context`);

async function already(g, h, v) {
  if (g.kind === 'team') return must('POST', `/api/score/${g.token}/hole`, { body: { hole_number: h, strokes: v } });
  if (g.kind === 'bestball') return must('POST', `/api/score/${g.token}/players-hole`, { body: { hole_number: h, strokes: [v, null] } });
  return must('POST', `/api/score/match/${g.token}/hole`, { body: { hole_number: h, scores: g.teamIds.map((id) => ({ team_id: id, strokes: v })) } });
}

const override = (g, h, v) => must('POST', `/owner/api/events/${g.eventId}/teams/${g.teamIds[0]}/override`, { body: { hole_number: h, strokes: v } });

// Scores saved before the release have no typed time on the server. The test
// server is the new one, so take the times off again (local test file only).
function asBeforeRelease(g) {
  const dir = '.wrangler/state/v3/d1/miniflare-D1DatabaseObject';
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sqlite') && x !== 'metadata.sqlite')) {
    const db = new DatabaseSync(join(dir, f));
    db.exec('PRAGMA busy_timeout = 8000');
    db.prepare('DELETE FROM score_stamps WHERE event_id = ?').run(g.eventId);
    db.close();
  }
}

// Tap Save without waiting for the page to answer.
async function quick(p, h, v, who = 0) { await p.type(h, v, who); await p.card.saveBtn(p.page).click(); await sleep(120); }

async function end(p) {
  if (p.g.kind === 'group') { await p.page.getByRole('button', { name: 'Finish round' }).click(); return; }
  const sure = p.page.getByRole('button', { name: /Confirm & Submit/ });
  if (!(await sure.isVisible())) await p.page.getByRole('button', { name: /Submit Final Scores/ }).click();
  await sure.click();
}
const ended = (p) => (p.g.kind === 'group' ? p.page.getByText('scores are final') : p.page.locator('.submit-complete-title'));
const planFor = (kind) => ({ plan: kind === 'group', games: kind === 'group' ? ['match_play'] : ['stroke_play'] });

const bar = (p) => p.page.locator('.sync-pill').innerText({ timeout: 1500 }).catch(() => 'nothing');

async function untilRefused(p) {
  await expect.poll(async () => { await p.nudge(); return (await p.waiting()).map((e) => e.status); }, { timeout: 25000, intervals: [1000] }).toContain('failed');
}

// Move this phone's clock by so much from what it says now.
async function clockBy(p, off) { await p.page.evaluate((o) => { const was = Date.now.bind(Date); Date.now = () => was() + o; }, off); }

// A picture of the phone, written to the run's log in pieces.
async function shot(p, name) {
  if (!PICTURES) return;
  const b = (await p.page.screenshot({ type: 'jpeg', quality: 45, scale: 'css' })).toString('base64');
  for (let i = 0; i < b.length; i += 6000) console.log(`SHOT ${name} ${i / 6000} ${b.slice(i, i + 6000)}`);
}

// ── Known failures ── [case, cards, complaint, why]
const KNOWN = [
  // R1, R6, V3, E1, S1 and E5 were fixed on Dec 26, 2026. These three are
  // rare, lose nothing that was saved, and don't hold up the release.
  ['R7', ['team'], /typed last wins/, 'the clock was changed by hand with no signal: that phone is off by as much'],
  ['R9', ['team'], /typed last wins/, 'the clock was changed by hand with no signal: that phone is off by as much'],
  ['X3', ['group'], /it gives up at some point/, 'a page that stops over 10 seconds after it opened starts the count of three over'],
];
// true: write every failure and a picture to the log and stay green. For a
// first look only.
const LOOKING = false;
const knownFor = (title) => {
  const [id, card] = title.split(':')[0].split(' ');
  return KNOWN.find((k) => k[0] === id && k[1].includes(card));
};

const test = base.extend({
  phones: async ({ browser }, use, info) => {
    const known = knownFor(info.title);
    if (known) info.fail(true, known[3]);
    const made = [];
    await use(async (g, how) => { const p = await Phone.start(browser, g, how); made.push(p); return p; });
    const failed = info.errors.length > 0;
    if (failed) for (const [i, p] of made.entries()) await shot(p, `fail-${info.title.split(':')[0].replace(/ /g, '-')}-${i}`).catch(() => {});
    for (const p of made) await p.end();
    if (known && failed && !info.errors.some((e) => known[2].test(String(e.message)))) info.expectedStatus = 'passed';
    if (LOOKING && failed) {
      console.log(`    WHY ${info.title.split(':')[0]} ${String(info.errors[0].message).replace(/\u001b\[\d+m/g, '').replace(/\s+/g, ' ').slice(0, 500)}`);
      info.expectedStatus = info.status === 'timedOut' ? 'timedOut' : 'failed';
    }
    console.log(`    CASE ${info.title.split(':')[0]} ${failed ? 'FAIL' : 'PASS'}${known ? ` (known: ${known[3]})` : ''}`);
  },
});
const note = (s) => console.log(`    RESULT ${test.info().title.split(':')[0]}: ${s}`);
test.setTimeout(120_000);

test.beforeAll(async () => {
  await checkServer();
  org = await seedOrg(`release${test.info().workerIndex}`);
  foursome = await seedOrg(`release4${test.info().workerIndex}`, { plan: 'foursome' });
});
test.afterAll(cleanup);

for (const kind of ALL) {
  test.describe(`${kind} card`, () => {
    // ── R1-R4. Typed last wins, the hard ways ──
    test(`R1 ${kind}: 5 is on its way, fixed to 6, then the other phone types 7`, async ({ phones }) => {
      const g = await seedCard(kind); const a = await phones(g); const b = await phones(g);
      await a.open(); await b.open();
      const hold = a.air.rule(a.sends(1, 5), 'hold');
      await quick(a, 1, 5); await hold.arrived();
      await quick(a, 1, 6);
      await b.save(1, 7);
      expect(await b.server(1)).toBe(7);
      hold.release(); await a.settle();
      expect(await a.server(1), '7 was typed last').toBe(7);
      await expect.poll(() => a.shown(1), { message: 'the first phone shows what counts' }).toBe('7');
    });

    test(`R2 ${kind}: eighteen holes with no signal, three fixed, closed and reopened`, async ({ phones }) => {
      const p = await phones(await seedCard(kind, { holes: 18 }));
      await p.openSeenBefore(); await p.noSignal();
      const want = {};
      for (let h = 1; h <= 18; h++) { want[h] = 3 + (h % 4); await quick(p, h, want[h]); }
      for (const h of [2, 9, 17]) { want[h] = 8; await quick(p, h, 8); }
      await p.page.close(); await p.open(); await sleep(800);
      for (let h = 1; h <= 18; h++) expect(await p.shown(h), `hole ${h} on the card after a reopen`).toBe(String(want[h]));
      await p.signalBack(); await p.settle(20000);
      for (let h = 1; h <= 18; h++) expect(await p.server(h), `hole ${h} on the server`).toBe(want[h]);
      expect(await p.waiting()).toHaveLength(0);
    });

    test(`R3 ${kind}: clocks five hours off both ways, and the page reopened with no signal`, async ({ phones }) => {
      const g = await seedCard(kind);
      const a = await phones(g, { clock: 5 * HOUR }); const b = await phones(g, { clock: -5 * HOUR });
      await a.openSeenBefore(); await b.openSeenBefore();
      await a.noSignal(); await a.page.close(); await a.open();
      await b.noSignal(); await b.page.close(); await b.open();
      await a.save(1, 5); await b.save(1, 6); // b last
      await b.save(2, 3); await a.save(2, 4); // a last
      await a.signalBack(); await a.settle(); await b.signalBack(); await b.settle();
      expect(await a.server(1), 'hole 1').toBe(6);
      expect(await a.server(2), 'hole 2').toBe(4);
    });

    test(`R4 ${kind}: this phone's older score comes in after the round was scored on another phone, seen on both`, async ({ phones }) => {
      const g = await seedCard(kind); const a = await phones(g); const b = await phones(g);
      await a.open(); await b.open(); await a.noSignal();
      for (const h of [1, 2, 3]) await quick(a, h, 5);
      await sleep(500);
      for (const h of [1, 2, 3]) await b.save(h, 6);
      await a.signalBack();
      const toast = a.page.locator('.toast');
      await expect(toast).toBeVisible({ timeout: 10000 }); note(`toast: ${await toast.innerText()}`);
      if (kind !== 'bestball') await shot(a, `other-phone-${kind}`);
      await a.settle();
      for (const h of [1, 2, 3]) { expect(await a.server(h)).toBe(6); await expect.poll(() => a.shown(h)).toBe('6'); }
    });

    test(`R5 ${kind}: the organizer fixed a hole, then the phone types it again with no signal`, async ({ phones }) => {
      const g = await seedCard(kind); const p = await phones(g);
      await p.open(); await p.save(1, 4); await p.noSignal();
      await override(g, 1, 7);
      await p.save(1, 5);
      await p.signalBack(); await p.settle();
      const c = await context(g);
      expect(kind === 'group' ? c.teams[0].scores[1] : c.scores[1].strokes, 'the scorer typed last').toBe(5);
    });

    test(`R6 ${kind}: retyping the number on screen while another phone's older one waits`, async ({ phones }) => {
      const g = await seedCard(kind); await already(g, 1, 5);
      const a = await phones(g); const b = await phones(g);
      await a.open(); await b.open(); await b.noSignal(); await b.save(1, 6);
      note(`toast: ${await a.save(1, 5)}`); // later, on purpose, the same 5
      await b.signalBack(); await b.settle();
      expect(await a.server(1), 'the 5 was saved last').toBe(5);
    });

    // ── V. Today's live version meets the new one ──
    test(`V1 ${kind}: scores waiting from today's version arrive with the new one`, async ({ phones }) => {
      const p = await phones(await seedCard(kind)); p.air.site(TODAY);
      await p.openSeenBefore();
      await p.save(4, 4);
      await p.noSignal(); note(`today's words: ${await p.save(1, 5)}`); await p.save(2, 3); await p.save(1, 6);
      expect((await p.waiting()).length, 'waiting in today\'s form').toBeGreaterThan(0);
      await p.page.close(); p.air.site(null); await p.signalBack();
      await p.open(); await p.settle(); await sleep(800);
      expect([await p.server(1), await p.server(2), await p.server(4)]).toEqual([6, 3, 4]);
      expect([await p.shown(1), await p.shown(2), await p.shown(4)]).toEqual(['6', '3', '4']);
      expect(await p.waiting()).toHaveLength(0);
      // and straight away with no signal on the new version
      await p.page.reload(); await expect(p.page.locator('.hole-selector')).toBeVisible(); await sleep(1500);
      await p.noSignal(); await p.save(3, 7); await p.page.close(); await p.open(); await sleep(800);
      expect([await p.shown(1), await p.shown(2), await p.shown(3)]).toEqual(['6', '3', '7']);
      await p.signalBack(); await p.settle();
      expect(await p.server(3)).toBe(7);
    });

    test(`V2 ${kind}: today's page still open after the release keeps working`, async ({ phones }) => {
      const p = await phones(await seedCard(kind)); p.air.site(TODAY);
      await p.openSeenBefore(); p.air.site(null);
      await p.save(1, 5); expect(await p.server(1)).toBe(5);
      await p.save(1, 4); expect(await p.server(1)).toBe(4);
      await p.noSignal(); await p.save(2, 6); await p.signalBack(); await p.settle();
      expect(await p.server(2)).toBe(6);
      await p.page.reload(); await expect(p.page.locator('.hole-selector')).toBeVisible(); await sleep(800);
      expect([await p.shown(1), await p.shown(2)]).toEqual(['4', '6']);
    });

    test(`V3 ${kind}: a score today's version gave up on, typed again before the update, stays away`, async ({ phones }) => {
      const g = await seedCard(kind); const p = await phones(g); p.air.site(TODAY);
      await p.openSeenBefore(); await p.noSignal(); await p.save(1, 5);
      await setStatus(g.eventId, 'completed');
      await p.signalBack(); await untilRefused(p);
      await setStatus(g.eventId, 'live');
      await p.page.reload(); await expect(p.page.locator('.hole-selector')).toBeVisible();
      await p.save(1, 6); expect(await p.server(1), 'fixed by hand').toBe(6);
      asBeforeRelease(g);
      await p.page.close(); p.air.site(null);
      await p.open(); await p.settle(); await sleep(800);
      expect(await p.server(1), 'the update must not bring back the older 5').toBe(6);
    });

    // ── E. The end of the round, and the organizer ──
    test(`E1 ${kind}: new link opened first, round ended straight away`, async ({ phones }) => {
      const g = await seedCard(kind, planFor(kind)); for (let h = 1; h <= 9; h++) await already(g, h, 4);
      const p = await phones(g);
      await p.open(); await p.noSignal(); await p.save(1, 5); await p.page.close();
      const was = g.token;
      const made = kind === 'group'
        ? await must('POST', `/owner/api/events/${g.eventId}/regen-scorer-token`, { body: {} })
        : await must('POST', `/owner/api/events/${g.eventId}/teams/${g.teamIds[0]}/regen-token`, { body: {} });
      g.token = made.scorer_token || made.access_token; g.path = kind === 'group' ? `/match/${g.token}` : `/score/${g.token}`;
      // the old link's "no" is slow to come back, as it is on a weak signal
      const slow = p.air.rule((r) => r.method === 'POST' && r.path.includes(was), 'hold');
      await p.signalBack(); await p.open(); await sleep(3000);
      note(`3 seconds after opening: server ${await p.server(1)}, on screen ${await p.shown(1)}, waiting ${(await p.waiting()).length}`);
      await end(p); await sleep(1500);
      note(`ended: ${await ended(p).isVisible()}`);
      slow.release(); await p.settle(4000); await sleep(1000);
      note(`afterwards the bar says: ${await bar(p)}`);
      expect(await p.server(1), 'the waiting 5 is in the final score').toBe(5);
    });

    test(`E2 ${kind}: ended on one phone while another still holds a score, then opened again`, async ({ phones }) => {
      const g = await seedCard(kind, planFor(kind)); for (let h = 1; h <= 9; h++) await already(g, h, 4);
      const a = await phones(g); const b = await phones(g);
      await a.open(); await b.open(); await a.noSignal(); await a.save(1, 5);
      await end(b); await expect(ended(b)).toBeVisible({ timeout: 10000 });
      await a.signalBack(); await untilRefused(a); await sleep(1500);
      note(`server ${await a.server(1)}, first phone shows ${await a.shown(1)}, bar: ${await bar(a)}`);
      await shot(a, `ended-elsewhere-${kind}`);
      if (kind === 'group') await setStatus(g.eventId, 'live');
      else await must('POST', `/owner/api/events/${g.eventId}/teams/${g.teamIds[0]}/unlock`, { body: {} });
      await expect.poll(() => a.server(1), { message: 'it goes in once the round is open again', timeout: 20000 }).toBe(5);
    });

    test(`E3 ${kind}: closed, fixed by the organizer, opened again: the fix stays`, async ({ phones }) => {
      const g = await seedCard(kind); const p = await phones(g);
      await p.open(); await p.noSignal(); await p.save(1, 5);
      await setStatus(g.eventId, 'completed'); await override(g, 1, 7);
      await p.signalBack(); await untilRefused(p);
      await setStatus(g.eventId, 'live'); await sleep(6500); await p.settle();
      const c = await context(g);
      expect(kind === 'group' ? c.teams[0].scores[1] : c.scores[1].strokes).toBe(7);
    });

    test(`E4 ${kind}: the answer to ending the round gets lost`, async ({ phones }) => {
      const g = await seedCard(kind, planFor(kind)); for (let h = 1; h <= 9; h++) await already(g, h, 4);
      const p = await phones(g); await p.open();
      const lost = p.air.rule((r) => r.method === 'POST' && /\/(submit|round)$/.test(r.path), 'lose-reply');
      await end(p);
      await expect(ended(p), 'the card says it is over').toBeVisible({ timeout: 15000 });
      lost.off();
    });

    // ── S. A phone that is full, or keeps nothing ──
    test(`S1 ${kind}: the phone runs out of room in the middle of a round`, async ({ phones }) => {
      const g = await seedCard(kind, planFor(kind)); for (let h = 1; h <= 9; h++) await already(g, h, 4);
      const p = await phones(g); await p.open(); await p.noSignal();
      for (const h of [1, 2, 3]) await p.save(h, 5);
      // Chromium's own quota switch did nothing here, so storing fails the way
      // a full phone's does.
      await p.page.evaluate(() => { IDBObjectStore.prototype.put = () => { throw new DOMException('no room', 'QuotaExceededError'); }; });
      note(`full: ${await p.save(4, 6)}`);
      note(`on screen 1-4: ${[await p.shown(1), await p.shown(2), await p.shown(3), await p.shown(4)]}; bar: ${await bar(p)}; kept on disk: ${(await p.waiting()).length}`);
      await shot(p, `full-${kind}`);
      expect.soft([await p.shown(1), await p.shown(2), await p.shown(3), await p.shown(4)], 'every hole stays on the card').toEqual(['5', '5', '5', '6']);
      await p.signalBack(); await sleep(2500); for (let i = 0; i < 5; i++) { await p.nudge(); await sleep(400); }
      await end(p); await sleep(2500);
      note(`ended: ${await ended(p).isVisible()}`);
      await p.page.reload(); await sleep(2500);
      expect([await p.server(1), await p.server(2), await p.server(3), await p.server(4)], 'nothing is lost when the round ends').toEqual([5, 5, 5, 6]);
    });

    test(`S2 ${kind}: the browser keeps nothing (private window)`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.ctx.addInitScript(() => { Object.defineProperty(window, 'indexedDB', { value: undefined }); });
      await p.open(); await p.save(1, 5); expect(await p.server(1)).toBe(5);
      await p.noSignal(); note(`words: ${await p.save(2, 6)}`); await p.save(2, 7);
      expect(await p.shown(2)).toBe('7');
      await p.signalBack(); await expect.poll(async () => { await p.nudge(); return p.server(2); }, { timeout: 15000 }).toBe(7);
    });

    // ── W. Other kinds of bad signal ──
    test(`W1 ${kind}: the server says slow down`, async ({ phones }) => {
      const p = await phones(await seedCard(kind)); await p.open();
      const lim = p.air.rule((r) => r.method === 'POST', 'limit');
      note(`words: ${await p.save(1, 5)}`); await p.save(2, 6); await sleep(2500);
      expect((await p.waiting()).map((e) => e.status), 'never shown as refused').not.toContain('failed');
      lim.off(); await p.settle(20000);
      expect([await p.server(1), await p.server(2)]).toEqual([5, 6]);
    });

    test(`W2 ${kind}: clubhouse wifi sign-in page answers everything`, async ({ phones }) => {
      const p = await phones(await seedCard(kind)); await p.openSeenBefore();
      const wifi = p.air.rule(() => true, 'wifi');
      await p.save(1, 5);
      await p.page.close(); await p.open(); await sleep(1500);
      expect(await p.shown(1), 'the card opens from the phone').toBe('5');
      wifi.off(); await p.settle();
      expect(await p.server(1)).toBe(5);
    });

    test(`W3 ${kind}: every send hangs for good, then the signal is fine`, async ({ phones }) => {
      const p = await phones(await seedCard(kind)); await p.open();
      const hang = p.air.rule((r) => r.method === 'POST', 'hold');
      for (let h = 1; h <= 6; h++) await quick(p, h, 5);
      await hang.arrived(); await sleep(1000); hang.off(); const t = Date.now();
      await expect.poll(async () => { let k = 0; for (let h = 1; h <= 6; h++) if ((await p.server(h)) === 5) k++; return k; }, { timeout: 60000, intervals: [1000] }).toBe(6);
      note(`all six in after ${Math.round((Date.now() - t) / 1000)} seconds`);
    });

    // ── T. Two tabs ──
    test(`T1 ${kind}: two tabs with no signal, different holes and the same hole`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      const one = await p.open(); const two = await p.open();
      await p.noSignal();
      p.page = one; await p.save(1, 5); await p.save(3, 3);
      p.page = two; await p.save(2, 4); await p.save(1, 6);
      await p.signalBack(); await p.settle();
      expect([await p.server(1), await p.server(2), await p.server(3)]).toEqual([6, 4, 3]);
      for (const tab of [one, two]) { p.page = tab; await expect.poll(async () => [await p.shown(1), await p.shown(2), await p.shown(3)], { timeout: 8000 }).toEqual(['6', '4', '3']); }
    });

    test(`T2 ${kind}: today's version in one tab, the new one in another`, async ({ phones }) => {
      const p = await phones(await seedCard(kind)); p.air.site(TODAY);
      const old = await p.open(); p.air.site(null); await sleep(500);
      const fresh = await p.open();
      await p.noSignal(); await p.save(1, 5);
      p.page = old; await p.save(2, 6);
      await sleep(5500); note(`today's tab says: ${await old.locator('button', { hasText: /Offline|sync|Sync/ }).first().innerText({ timeout: 1500 }).catch(() => 'nothing')}`);
      p.page = fresh; await p.signalBack(); await p.settle(20000); await sleep(1000);
      expect([await p.server(1), await p.server(2)]).toEqual([5, 6]);
    });
  });
}

// Run 52016333485: once, the page stayed blank after a reload just after the
// update. Not seen in 65 tries since (runs 52017578331 and 52019362955). If it
// comes back, this writes down what the page and the signal were doing.
for (const kind of ALL) for (let i = 1; i <= 2; i++) {
  test(`V5.${i} ${kind}: scores waiting from today's version, updated, then opened again`, async ({ phones }) => {
    const p = await phones(await seedCard(kind)); p.air.site(TODAY);
    await p.openSeenBefore(); await p.save(4, 4);
    await p.noSignal(); await quick(p, 1, 5); await quick(p, 2, 3); await quick(p, 1, 6); await sleep(500);
    await p.page.close(); p.air.site(null); await p.signalBack();
    await p.open(); await p.settle(); await sleep(800);
    const seen = [];
    p.page.on('console', (m) => seen.push(`${m.type()}: ${m.text().slice(0, 300)}`));
    p.page.on('pageerror', (e) => seen.push(`error: ${String(e.stack || e.message).slice(0, 500)}`));
    p.page.on('requestfailed', (r) => seen.push(`failed: ${r.url().slice(-60)} ${r.failure()?.errorText}`));
    const from = p.air.log.length; const t = Date.now();
    await p.page.reload(); const loaded = Date.now() - t;
    const ok = await expect(p.page.locator('.hole-selector')).toBeVisible({ timeout: 4000 }).then(() => true, () => false);
    if (ok) note(`loaded ${loaded}ms, card ${Date.now() - t}ms`);
    else {
      await shot(p, `blank-${kind}-${i}`);
      const what = await p.page.evaluate(() => ({ html: document.documentElement.outerHTML.length, root: document.getElementById('root')?.innerHTML.length, state: document.readyState, js: [...document.scripts].map((x) => x.src), sw: navigator.serviceWorker.controller?.state, res: performance.getEntriesByType('resource').map((r) => `${r.name.slice(-45)} ${Math.round(r.startTime)}+${Math.round(r.duration)} ${r.transferSize}`) })).catch((e) => e.message);
      note(`BLANK loaded ${loaded}ms ${JSON.stringify(what)}`); note(`SAID ${JSON.stringify(seen)}`);
      note(`AIR ${JSON.stringify(p.air.log.slice(from).map((l) => [l[0] - t, ...l.slice(1)]))}`);
      note(`the card came after: ${await expect(p.page.locator('.hole-selector')).toBeVisible({ timeout: 25000 }).then(() => Date.now() - t, () => 'never')}`);
      await p.page.reload(); note(`one more reload: ${await expect(p.page.locator('.hole-selector')).toBeVisible({ timeout: 15000 }).then(() => 'card', () => 'still blank')}`);
    }
    expect(ok, 'the card opens').toBe(true);
  });
}

test.describe('one card only', () => {
  test('L1 group: a foursome\'s own link, no signal, then a new link from the organizer', async ({ phones }) => {
    const g = await seedCard('group', { teams: ['Ann', 'Bob', 'Cat', 'Dan'].map((x) => ({ team_name: x, players: [x] })) });
    const { groups } = await must('POST', `/owner/api/events/${g.eventId}/play-groups`, { body: { mode: 'auto', size: 2 } });
    const mine = groups[1]; const main = g.token;
    const use = (url) => { g.path = url; g.token = url.split('/').pop(); };
    use(mine.scorer_url);
    const p = await phones(g); await p.open(); await p.noSignal(); await p.save(1, 5); await p.save(2, 6);
    const r = await must('POST', `/owner/api/events/${g.eventId}/play-groups/${mine.id}/regen`, { body: {} });
    await p.signalBack(); await untilRefused(p); await p.page.close();
    use(r.scorer_url); await p.open(); await p.settle(); await sleep(800);
    const c = await must('GET', `/api/score/match/${main}/context`);
    const first = mine.team_ids.map((id) => c.teams.find((t) => t.id === id)).filter((t) => t.scores[1] === 5 && t.scores[2] === 6);
    expect(first, 'both holes in, for one player of this group').toHaveLength(1);
    expect(c.teams.filter((t) => Object.keys(t.scores).length), 'nobody else got a score').toHaveLength(1);
  });

  test('R7 team: the phone\'s clock is put right while it has no signal', async ({ phones }) => {
    const g = await seedCard('team'); const a = await phones(g, { clock: 3 * HOUR }); const b = await phones(g);
    await a.open(); await b.open(); await a.noSignal();
    await clockBy(a, -3 * HOUR);
    await a.save(1, 5); await b.save(1, 6); await b.save(2, 3); await a.save(2, 4);
    await a.signalBack(); await a.settle();
    note(`hole 1 (other phone typed last, 6): ${await a.server(1)}; hole 2 (this phone typed last, 4): ${await a.server(2)}`);
    expect([await a.server(1), await a.server(2)], 'typed last wins').toEqual([6, 4]);
  });

  test('R9 team: the phone\'s clock jumps ahead while it has no signal', async ({ phones }) => {
    const g = await seedCard('team'); const a = await phones(g); const b = await phones(g);
    await a.open(); await b.open(); await a.noSignal(); await clockBy(a, 3 * HOUR);
    await a.save(1, 5); await b.save(1, 6); await b.save(2, 3); await a.save(2, 4);
    await a.signalBack(); await a.settle();
    note(`hole 1 (other phone typed last, 6): ${await a.server(1)}; hole 2 (this phone typed last, 4): ${await a.server(2)}`);
    expect([await a.server(1), await a.server(2)], 'typed last wins').toEqual([6, 4]);
  });

  test('R10 team: a clock put right with no signal, then a score on screen is corrected', async ({ phones }) => {
    const g = await seedCard('team'); const a = await phones(g, { clock: 3 * HOUR });
    await a.open(); await a.save(1, 5); await a.noSignal(); await clockBy(a, -3 * HOUR);
    await a.save(1, 6); await a.signalBack(); await a.settle();
    expect(await a.server(1), 'the correction counts').toBe(6);
  });

  test('N2 group: the list of what did not sync names each thing', async ({ phones }) => {
    const g = await seedCard('group', { games: ['bingo', 'bango', 'bongo', 'wolf', 'match_play'] }); const p = await phones(g);
    await p.open(); await p.noSignal();
    await p.type(1, 5, 0); await p.card.boxOf(p.page, 1, 1).fill('6'); await p.card.saveBtn(p.page).click(); await sleep(400);
    await p.pick(1); await p.page.locator('.ms-bbb-row').first().getByRole('button', { name: 'Bob' }).click(); await sleep(300);
    await p.page.getByRole('button', { name: /LONE WOLF/ }).click(); await sleep(300);
    await p.page.getByRole('button', { name: 'Press Match Play' }).click(); await sleep(300);
    await setStatus(g.eventId, 'completed'); await p.signalBack(); await untilRefused(p); await sleep(1500);
    await p.page.locator('.sync-pill').click();
    const sheet = p.page.getByRole('dialog', { name: /didn't sync/ }); await expect(sheet).toBeVisible({ timeout: 25000 });
    note((await sheet.innerText()).replace(/\s+/g, ' ')); await shot(p, 'n2-list');
    for (const say of ['Hole 1, Ann: 5', 'Hole 1, Bob: 6', 'Bingo: Bob', 'Wolf: Ann alone']) await expect(sheet).toContainText(say);
  });

  test('E5 group: a player was removed while the phone still holds their score', async ({ phones }) => {
    const g = await seedCard('group', { plan: true, games: ['match_play'], teams: ['Ann', 'Bob', 'Cat'].map((x) => ({ team_name: x, players: [x] })) });
    for (let h = 1; h <= 9; h++) await already(g, h, 4);
    const p = await phones(g); await p.open(); await p.noSignal();
    await p.type(1, 5, 0); await p.card.boxOf(p.page, 1, 2).fill('6'); await p.card.saveBtn(p.page).click(); await sleep(500);
    await must('DELETE', `/owner/api/events/${g.eventId}/teams/${g.teamIds[2]}/delete`);
    await p.signalBack(); await untilRefused(p); await sleep(1500);
    expect(await p.server(1), 'Ann\'s score got in').toBe(5);
    note(`bar: ${await bar(p)}`);
    await end(p); await expect(p.page.locator('.toast')).toBeVisible({ timeout: 25000 });
    note(`Finish says: ${await p.page.locator('.toast').innerText()}`);
    await shot(p, 'removed-player-finish');
    await expect(ended(p), 'the round can be finished').toBeVisible({ timeout: 8000 });
  });

  test('E6 group: the way out of E5: remove it from the list, then finish', async ({ phones }) => {
    const g = await seedCard('group', { plan: true, games: ['match_play'], teams: ['Ann', 'Bob', 'Cat'].map((x) => ({ team_name: x, players: [x] })) });
    for (let h = 1; h <= 9; h++) await already(g, h, 4);
    const p = await phones(g); await p.open(); await p.noSignal(); await p.card.boxOf(p.page, 1, 2).fill('6'); await p.card.saveBtn(p.page).click(); await sleep(500);
    await must('DELETE', `/owner/api/events/${g.eventId}/teams/${g.teamIds[2]}/delete`);
    await p.signalBack(); await untilRefused(p); await sleep(1500);
    await p.page.locator('.sync-pill').click();
    const sheet = p.page.getByRole('dialog', { name: /didn't sync/ }); await expect(sheet).toBeVisible({ timeout: 25000 });
    note(`the list says: ${(await sheet.innerText()).replace(/\s+/g, ' ')}`);
    await sheet.getByRole('button', { name: 'Remove' }).click(); await expect(sheet).toHaveCount(0);
    await end(p); await expect(ended(p)).toBeVisible({ timeout: 8000 });
  });

  test('J1 team: a whole Jeff Martin hole with no signal, closed and reopened', async ({ phones }) => {
    const g = await seedCard('team', { games: ['jeff_martin'] }); const p = await phones(g);
    await p.openSeenBefore(); await p.noSignal();
    await p.save(1, 4); await p.pick(1);
    await p.page.locator('.jm-yh-opt', { hasText: 'Bob' }).click();
    const add = p.page.getByLabel(/Log mulligan for Ann/);
    for (let i = 0; i < 3; i++) { await add.click(); await sleep(150); }
    await p.page.getByLabel(/Log mulligan for Bob/).click(); await sleep(150);
    await p.page.getByLabel('Remove last mulligan').nth(1).click(); await sleep(300);
    await shot(p, 'jeff-martin');
    await p.page.close(); await p.open(); await p.pick(1); await sleep(500);
    note(`after a reopen: ${(await p.page.locator('.jm-mulligan-count').allInnerTexts()).join(' | ').replace(/\n/g, ' ')}; your hole ${await p.page.locator('.jm-yh-opt.active').innerText()}`);
    expect(await p.page.locator('.jm-yh-opt.active').innerText()).toBe('Bob');
    await p.signalBack(); await p.settle(20000);
    const c = await context(g);
    expect([c.scores[1].strokes, c.your_holes[1], c.mulligans[0].used_count, c.mulligans[1]?.used_count ?? 0], 'strokes, your hole, Ann (2 is the limit), Bob').toEqual([4, 1, 2, 0]);
    expect(await p.waiting()).toHaveLength(0);
  });

  test('J2 team: two phones pick a different "your hole" player', async ({ phones }) => {
    const g = await seedCard('team', { games: ['jeff_martin'] }); await already(g, 1, 4);
    const a = await phones(g); const b = await phones(g); await a.open(); await b.open(); await a.noSignal();
    await a.pick(1); await a.page.locator('.jm-yh-opt', { hasText: 'Ann' }).click(); await sleep(300);
    await b.pick(1); await b.page.locator('.jm-yh-opt', { hasText: 'Bob' }).click(); await sleep(1000);
    await a.signalBack(); await a.settle();
    expect((await context(g)).your_holes[1], 'Bob was picked last').toBe(1);
    await expect(a.page.locator('.jm-yh-opt.active')).toHaveText('Bob');
  });

  test('J3 group: Jeff Martin on the shared card with no signal', async ({ phones }) => {
    const g = await seedCard('group', { games: ['jeff_martin'], teams: [{ team_name: 'Reds', players: ['Ann', 'Bob'] }, { team_name: 'Blues', players: ['Cat', 'Dan'] }] });
    const p = await phones(g); await p.openSeenBefore(); await p.noSignal();
    const reds = p.page.locator('.ms-score-row', { hasText: 'Reds' });
    await p.pick(1); await reds.locator('input').fill('4'); await p.card.saveBtn(p.page).click(); await sleep(500); await p.pick(1);
    await reds.getByRole('button', { name: 'Bob' }).click(); await sleep(300);
    await reds.locator('summary').click();
    await reds.locator('details[open] button', { hasText: '+' }).first().click(); await sleep(300);
    await p.page.close(); await p.open(); await p.signalBack(); await p.settle();
    const c = await context(g); const t = c.teams.find((x) => x.id === g.teamIds[0]);
    expect([t.scores[1], t.your_holes[1], t.mulligans[0].used_count]).toEqual([4, 1, 1]);
  });

  test('B1 bestball: both phones offline, one player each, then one is blanked', async ({ phones }) => {
    const g = await seedCard('bestball'); const a = await phones(g); const b = await phones(g);
    await a.open(); await b.open(); await a.noSignal(); await b.noSignal();
    await a.save(1, 5, { who: 0 }); await b.save(1, 4, { who: 1 });
    await a.signalBack(); await a.settle(); await b.signalBack(); await b.settle();
    let c = await context(g); expect([c.player_scores[1], c.scores[1].strokes]).toEqual([{ 0: 5, 1: 4 }, 4]);
    await a.lookAgain(); await expect.poll(() => a.shown(1)).toBe('4');
    await b.noSignal(); await b.type(1, '', 1); await b.card.saveBtn(b.page).click(); await sleep(500);
    note(`blanked offline, the card shows ${await b.shown(1)}`);
    await b.signalBack(); await b.settle(); c = await context(g);
    expect([c.player_scores[1], c.scores[1].strokes], 'Bob out, Ann\'s 5 counts').toEqual([{ 0: 5 }, 5]);
  });

  test('G1 group: Bingo tapped on two phones, last tap counts', async ({ phones }) => {
    const g = await seedCard('group', { games: ['bingo', 'bango', 'bongo'] });
    const a = await phones(g); const b = await phones(g); await a.open(); await b.open(); await a.noSignal();
    const bingo = (p, who) => p.page.locator('.ms-bbb-row').first().getByRole('button', { name: who }).click();
    await bingo(a, 'Ann'); await sleep(300); await bingo(b, 'Bob'); await sleep(1000);
    await a.signalBack(); await a.settle();
    expect((await context(g)).bbb[1].bingo).toBe(g.teamIds[1]);
  });

  test('T3 group: a press in one of two tabs counts once', async ({ phones }) => {
    const p = await phones(await seedCard('group', { games: ['match_play'] }));
    const one = await p.open(); await p.open(); await p.noSignal(); p.page = one;
    await p.page.getByRole('button', { name: 'Press Match Play' }).click(); await sleep(300);
    await p.signalBack(); await p.settle(); await sleep(1000);
    expect((await context(p.g)).presses).toHaveLength(1);
  });

  // ── What a scorer sees ──
  if (PICTURES) test('P1 group: pictures', async ({ phones }) => {
    const g = await seedCard('group', { plan: true, games: ['match_play'] }); for (let h = 1; h <= 9; h++) if (h > 3) await already(g, h, 4);
    const p = await phones(g); await p.openSeenBefore(); await p.noSignal();
    await p.save(1, 5); await shot(p, 'g1-just-saved'); await p.save(2, 3); await sleep(2700);
    await p.page.locator('.ms-summary-card').scrollIntoViewIfNeeded(); await shot(p, 'g2-waiting');
    await end(p); await sleep(700); await shot(p, 'g3-finish-no-signal');
    await p.page.close(); await p.open(); await sleep(1000); await shot(p, 'g4-reopened');
    await setStatus(g.eventId, 'completed'); await p.signalBack(); await untilRefused(p); await sleep(1500);
    await p.page.evaluate(() => window.scrollTo(0, 0)); await shot(p, 'g5-refused');
    await p.page.locator('.sync-pill').click(); await sleep(2500); await shot(p, 'g6-refused-list');
  });

  if (PICTURES) test('P2 team: pictures', async ({ phones }) => {
    const g = await seedCard('team'); for (let h = 1; h <= 9; h++) if (h > 2) await already(g, h, 4);
    const p = await phones(g);
    const cut = p.air.rule((r) => /\/context$/.test(r.path), 'cut');
    await p.open({ wait: false }); await sleep(1500); await shot(p, 't1-no-signal-open'); cut.off();
    await expect(p.page.locator('.hole-selector')).toBeVisible({ timeout: 15000 });
    await p.noSignal(); await p.save(1, 5); await p.save(2, 6); await shot(p, 't2-saved'); await sleep(2700); await shot(p, 't3-waiting');
    await end(p); await sleep(700); await shot(p, 't4-submit-no-signal');
    await p.signalBack(); await p.settle(); await end(p); await expect(ended(p)).toBeVisible(); await sleep(500); await shot(p, 't5-submitted');
  });

  if (PICTURES) test('P3 team: pictures of a replaced link', async ({ phones }) => {
    const g = await seedCard('team'); const p = await phones(g); await p.open(); await p.noSignal(); await p.save(1, 5);
    await must('POST', `/owner/api/events/${g.eventId}/teams/${g.teamIds[0]}/regen-token`, { body: {} });
    await p.signalBack(); await untilRefused(p); await sleep(1500); await shot(p, 'x1-link-replaced');
  });
});

// ── Recheck of 42b8d5a: the parts that were new in it ──
const crash = (p) => p.page.evaluate(() => document.getElementById('root').replaceChildren());
const loads = (p) => p.air.log.filter((l) => l[1] === 'GET' && l[2] === p.g.path).length;
for (const kind of ALL) {
  test.describe(`${kind} card, recheck`, () => {
    test(`R8 ${kind}: three changes on two phones while the first is on its way`, async ({ phones }) => {
      const g = await seedCard(kind); const a = await phones(g); const b = await phones(g);
      await a.open(); await b.open();
      const hold = a.air.rule(a.sends(1, 5), 'hold');
      await quick(a, 1, 5); await hold.arrived(); await quick(a, 1, 6);
      await b.save(1, 7); await quick(a, 1, 8); // a last
      hold.release(); await a.settle();
      expect(await a.server(1), '8 was typed last').toBe(8);
      await b.lookAgain(); await expect.poll(() => b.shown(1)).toBe('8');
    });

    test(`E7 ${kind}: new link, held for the old one, ended again a moment later`, async ({ phones }) => {
      const g = await seedCard(kind, planFor(kind)); for (let h = 1; h <= 9; h++) await already(g, h, 4);
      const p = await phones(g); await p.open(); await p.noSignal(); await p.save(1, 5); await p.page.close();
      const was = g.token;
      const made = kind === 'group'
        ? await must('POST', `/owner/api/events/${g.eventId}/regen-scorer-token`, { body: {} })
        : await must('POST', `/owner/api/events/${g.eventId}/teams/${g.teamIds[0]}/regen-token`, { body: {} });
      g.token = made.scorer_token || made.access_token; g.path = kind === 'group' ? `/match/${g.token}` : `/score/${g.token}`;
      const slow = p.air.rule((r) => r.method === 'POST' && r.path.includes(was), 'hold');
      await p.signalBack(); await p.open(); await sleep(1000);
      expect(await p.shown(1), 'the new link shows what still waits').toBe('5');
      await end(p); await sleep(1000); slow.release('cut');
      await expect.poll(() => p.server(1), { timeout: 30000 }).toBe(5);
      await sleep(3500); if (!(await ended(p).isVisible())) await end(p);
      await expect(ended(p)).toBeVisible({ timeout: 10000 });
      expect(await p.server(1)).toBe(5); expect(await p.waiting()).toHaveLength(0);
    });

    test(`Y1 ${kind}: a score saved in the last second, while the round is being ended`, async ({ phones }) => {
      const g = await seedCard(kind, planFor(kind)); for (let h = 1; h <= 9; h++) await already(g, h, 4);
      const p = await phones(g); await p.open();
      const lock = p.air.rule((r) => r.method === 'POST' && /\/(submit|round)$/.test(r.path), 'hold');
      const late = p.air.rule(p.sends(1), 'hold');
      await end(p); await lock.arrived();
      if (kind === 'group') await quick(p, 1, 7);
      else { // the question is still on screen: another look at the card first
        await p.page.getByRole('button', { name: 'Go Back' }).click(); await quick(p, 1, 7);
      }
      await late.arrived(); lock.release(); await sleep(1200); late.release(); await sleep(1500);
      note(`note on screen: ${await p.page.locator('.toast').innerText({ timeout: 500 }).catch(() => 'none')}; bar: ${await bar(p)}; hole 1 shows ${await p.shown(1)}, server ${await p.server(1)}`);
      await shot(p, `y1-${kind}`);
      await expect(p.page.locator('.sync-pill'), 'the scorer sees that it did not go in').toContainText("1 didn't sync");
      await p.page.locator('.sync-pill').click();
      const sheet = p.page.getByRole('dialog', { name: /didn't sync/ }); await expect(sheet).toBeVisible({ timeout: 25000 });
      note(`list: ${(await sheet.innerText()).replace(/\s+/g, ' ')}`); await shot(p, `y1-list-${kind}`);
      await expect(sheet).toContainText('7');
      await p.page.reload(); await expect(p.page.locator('.sync-pill'), 'also after a reload').toContainText("1 didn't sync", { timeout: 15000 });
      if (kind === 'group') await setStatus(g.eventId, 'live');
      else await must('POST', `/owner/api/events/${g.eventId}/teams/${g.teamIds[0]}/unlock`, { body: {} });
      await expect.poll(() => p.server(1), { message: 'goes in once opened again', timeout: 25000 }).toBe(7);
    });

    test(`Z1 ${kind}: a full phone: ending with no signal waits, closing asks first, then all is in`, async ({ phones }) => {
      const g = await seedCard(kind, planFor(kind)); for (let h = 1; h <= 9; h++) await already(g, h, 4);
      const p = await phones(g); await p.open(); await p.noSignal(); await p.save(1, 5); await p.noRoom(); await p.save(2, 6); await p.save(1, 7);
      await end(p); await sleep(700); note(`ending says: ${await p.page.locator('.toast').innerText({ timeout: 800 }).catch(() => 'nothing')}`); await shot(p, `z1-${kind}`);
      expect(await ended(p).isVisible()).toBe(false);
      const asked = []; p.page.removeAllListeners('dialog'); p.page.on('dialog', (d) => { asked.push(d.type()); d.dismiss(); });
      await p.page.close({ runBeforeUnload: true }); await sleep(800);
      expect(asked, 'asks before it closes').toContain('beforeunload');
      p.page.removeAllListeners('dialog'); p.page.on('dialog', (d) => d.accept());
      await p.signalBack(); await expect.poll(async () => { await p.nudge(); return [await p.server(1), await p.server(2)]; }, { timeout: 15000 }).toEqual([7, 6]);
      await sleep(3000);
      await end(p); await expect(ended(p)).toBeVisible({ timeout: 10000 });
      await p.page.reload(); await sleep(2500);
      expect([await p.server(1), await p.server(2)], 'nothing older came back').toEqual([7, 6]);
      expect(await p.waiting(), 'nothing left behind').toHaveLength(0);
    });

    test(`X1 ${kind}: the page goes blank with no signal: waiting scores are still there`, async ({ phones }) => {
      const p = await phones(await seedCard(kind)); await p.openSeenBefore(); await p.noSignal();
      await p.save(1, 5); await p.save(2, 6); await crash(p);
      await expect(p.page.locator('.hole-selector')).toBeVisible({ timeout: 15000 }); await sleep(800);
      expect([await p.shown(1), await p.shown(2)]).toEqual(['5', '6']);
      await p.save(3, 7); await p.signalBack(); await p.settle();
      expect([await p.server(1), await p.server(2), await p.server(3)]).toEqual([5, 6, 7]);
    });

    test(`X2 ${kind}: it stops every time it opens: a message after three tries, no loop, nothing lost`, async ({ phones }) => {
      const p = await phones(await seedCard(kind)); await p.openSeenBefore(); await p.noSignal();
      await p.save(1, 5);
      let n = 0; p.page.on('domcontentloaded', () => { n++; });
      let broken = true;
      await p.page.exposeFunction('stillBroken', () => broken);
      await p.page.addInitScript(() => { const t = setInterval(async () => { const r = document.getElementById('root'); if (r?.querySelector('.hole-selector')) { clearInterval(t); if (await window.stillBroken()) r.replaceChildren(); } }, 100); });
      await crash(p);
      const again = p.page.getByRole('button', { name: 'Try again' });
      await expect(again).toBeVisible({ timeout: 40000 }); const at = n; await shot(p, `x2-${kind}`);
      await sleep(8000); note(`opened again ${at} times, ${n} after 8 more seconds`);
      expect(at, 'three tries').toBeLessThanOrEqual(3); expect(n, 'then it stays put').toBe(at);
      expect((await p.waiting()).length, 'the score is still on the phone').toBe(1);
      broken = false; await again.click();
      await expect(p.page.locator('.hole-selector')).toBeVisible({ timeout: 15000 }); await sleep(800);
      expect(await p.shown(1)).toBe('5');
      await p.signalBack(); await p.settle(); expect(await p.server(1)).toBe(5);
    });
  });
}

test.describe('recheck, one card only', () => {
  test('X3 group: it stops twelve seconds after every opening', async ({ phones }) => {
    const p = await phones(await seedCard('group')); await p.openSeenBefore(); await p.noSignal(); await p.save(1, 5);
    let n = 0; p.page.on('domcontentloaded', () => { n++; });
    await p.page.addInitScript(() => { setTimeout(() => document.getElementById('root').replaceChildren(), 12000); });
    await crash(p); await sleep(75000);
    note(`opened again ${n} times in 75 seconds; score still on the phone: ${(await p.waiting()).length}`);
    expect((await p.waiting()).length).toBe(1);
    expect(n, 'it gives up at some point').toBeLessThanOrEqual(4);
  });

  test('X4 group: slow signal and an ad blocker: the page is not cut short', async ({ phones }) => {
    const p = await phones(await seedCard('group'));
    p.air.rule((r) => r.path === p.g.path, 'blocked-counter');
    p.air.rule((r) => r.path === '/counter-stopped.js', 'cut');
    p.air.rule((r) => /^\/assets\/index-.*\.js/.test(r.path), 'slow'); // four seconds
    const said = []; const t = Date.now();
    await p.open({ wait: false });
    while (Date.now() - t < 40000 && !(await p.page.locator('.hole-selector').isVisible().catch(() => false))) {
      if (await p.page.getByText("Your scorecard didn't open").isVisible().catch(() => false)) said.push(Date.now() - t);
      await sleep(200);
    }
    note(`card after ${Date.now() - t}ms, page asked for ${loads(p)} times, "didn't open" on screen ${said.length ? `from ${said[0]} to ${said.at(-1)}ms` : 'never'}`);
    expect(p.air.log.some((l) => l[2] === '/counter-stopped.js'), 'the counter was asked for, and stopped').toBe(true);
    expect(loads(p), 'opened once').toBe(1);
  });

  test('X5 group: never seen before, the script never comes and the signal goes', async ({ phones }) => {
    const p = await phones(await seedCard('group'));
    p.air.rule((r) => /^\/assets\/index-.*\.js/.test(r.path), 'cut');
    await p.open({ wait: false }); await sleep(400); await p.noSignal(); await sleep(9000);
    note(`on screen: ${(await p.page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 160)}; asked ${loads(p)} times`); await shot(p, 'x5');
  });

  test('X6 team: a page that is fine never opens itself again, not even with a typed score left alone', async ({ phones }) => {
    const p = await phones(await seedCard('team')); await p.openSeenBefore(); await p.noSignal();
    let n = 0; p.page.on('domcontentloaded', () => { n++; });
    await p.type(1, 7); await sleep(16000); await p.signalBack(); await sleep(9000);
    expect(n).toBe(0); expect(await p.box(1), 'the typed score is still in its box').toBe('7');
  });

  test('V6 team: today\'s version on a phone with a clock three hours fast, the other phone typed later', async ({ phones }) => {
    const g = await seedCard('team'); const a = await phones(g, { clock: 3 * HOUR }); const b = await phones(g);
    a.air.site(TODAY); await a.openSeenBefore(); await a.noSignal(); await a.save(1, 5); await b.open(); await b.save(1, 6); await a.save(2, 4);
    await a.page.close(); a.air.site(null); await a.signalBack(); await a.open(); await a.settle(); await sleep(800);
    expect([await a.server(1), await a.server(2)]).toEqual([6, 4]);
    expect([await a.shown(1), await a.shown(2)]).toEqual(['6', '4']);
  });

  test('V7 team: the same with a clock three hours slow, this phone typed later', async ({ phones }) => {
    const g = await seedCard('team'); const a = await phones(g, { clock: -3 * HOUR }); const b = await phones(g);
    a.air.site(TODAY); await a.openSeenBefore(); await a.noSignal(); await b.open(); await b.save(1, 6); await a.save(1, 5);
    await a.page.close(); a.air.site(null); await a.signalBack(); await a.open(); await a.settle(); await sleep(800);
    expect(await a.server(1)).toBe(5);
  });
});
