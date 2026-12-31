// FL-84 (FAIR-84): every score saved with no signal has to arrive, and the
// scorer has to see it. Written by Test Guy as a scorer would use the page,
// with the signal really off. Results are what the server saved and what the
// screen shows, never what the source says.
//
// "team" is a team's own card, "bestball" the same link with a box per
// player, "group" the shared card for the whole group.
import { test as base, expect } from '@playwright/test';
import { RUN, checkServer, seedOrg, HOLES, must, setStatus, trackEvent, cleanup } from './helpers.mjs';
import { Phone, CARD } from './weak-signal.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ALL = ['team', 'bestball', 'group'];
let org; let foursome; let course; let foursomeCourse; let n = 0;

const mkCourse = (o) => must('POST', `/owner/api/orgs/${o.id}/courses`, {
  body: { name: `zz-smoke offline ${RUN} ${o.id}`, holes: HOLES.slice(0, 9), pars: HOLES.slice(0, 9).map((h) => h.par), force_new: true },
}).then((c) => c.id || c.course?.id);

// A fresh, live nine-hole round for each test.
async function seedCard(kind, { games = ['stroke_play'], plan = false } = {}) {
  const o = plan ? foursome : org;
  n += 1;
  const body = {
    name: `zz-smoke offline ${kind} ${n}`, slug: `zz-smoke-off-${n}-${RUN}`, holes: 9,
    course_id: plan ? foursomeCourse : course, enabled_games: games,
    scoring_mode: kind === 'group' ? 'single' : 'distributed',
  };
  if (kind === 'bestball') { body.team_size = 2; body.balls_counted = 1; }
  const ev = await must('POST', `/owner/api/orgs/${o.id}/events`, { body });
  trackEvent(ev.id);
  const teams = [];
  const list = kind === 'group'
    ? [{ team_name: 'Ann', players: ['Ann'] }, { team_name: 'Bob', players: ['Bob'] }]
    : [{ team_name: 'Eagles', players: ['Ann', 'Bob'] }];
  for (const t of list) teams.push(await must('POST', `/owner/api/events/${ev.id}/teams`, { body: t }));
  await setStatus(ev.id, 'live');
  const token = kind === 'group' ? ev.scorer_token : teams[0].access_token;
  expect(token).toBeTruthy();
  return { kind, token, path: kind === 'group' ? `/match/${token}` : `/score/${token}`, eventId: ev.id, teamIds: teams.map((t) => t.id) };
}

// Scores already on the server before the test starts.
async function already(g, h, v) {
  if (g.kind === 'team') return must('POST', `/api/score/${g.token}/hole`, { body: { hole_number: h, strokes: v } });
  if (g.kind === 'bestball') return must('POST', `/api/score/${g.token}/players-hole`, { body: { hole_number: h, strokes: [v, null] } });
  const c = await must('GET', `/api/score/match/${g.token}/context`);
  return must('POST', `/api/score/match/${g.token}/hole`, { body: { hole_number: h, scores: c.teams.map((t) => ({ team_id: t.id, strokes: v })) } });
}

// ── Known failures ──
// Cases that fail today and wait for a fix. Each entry: case, cards, and the exact complaint the test must fail
// with. The run stays green while a case fails in this known way. It turns
// red when a listed case starts passing (remove its entry as the fix lands),
// when it fails any other way, or when an unlisted case fails.
const KNOWN = [
  // FL-84: none left.
];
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
    for (const p of made) await p.end();
    const failed = info.errors.length > 0;
    if (known && failed && !info.errors.some((e) => known[2].test(String(e.message)))) {
      info.expectedStatus = 'passed'; // failed, but not in the known way: red
    }
    console.log(`    CASE ${info.title.split(':')[0]} ${failed ? 'FAIL' : 'PASS'}${known ? ` (known: ${known[3]})` : ''}`);
  },
});

const note = (s) => console.log(`    RESULT ${test.info().title}: ${s}`);

test.beforeAll(async () => {
  await checkServer();
  org = await seedOrg('offline');
  course = await mkCourse(org);
  foursome = await seedOrg('offline4', { plan: 'foursome' });
  foursomeCourse = await mkCourse(foursome);
});
test.afterAll(cleanup);

for (const kind of ALL) {
  test.describe(`${kind} card`, () => {
    // ── 1. Save with no signal, then signal comes back ──
    test(`1a ${kind}: one hole saved with no signal arrives`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.open(); await p.noSignal();
      expect(await p.save(1, 5)).toMatch(/locally|No signal/);
      expect(await p.server(1), 'nothing can reach the server yet').toBe(null);
      expect(await p.shown(1), 'scorer sees it straight away').toBe('5');
      await p.signalBack(); await p.settle();
      expect(await p.server(1), 'server').toBe(5);
      expect(await p.shown(1), 'scorer still sees it').toBe('5');
    });

    test(`1b ${kind}: four holes saved with no signal all arrive`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.open(); await p.noSignal();
      for (const [h, v] of [[1, 5], [2, 3], [3, 6], [4, 4]]) await p.save(h, v);
      await p.signalBack(); await p.settle();
      expect([await p.server(1), await p.server(2), await p.server(3), await p.server(4)]).toEqual([5, 3, 6, 4]);
    });

    test(`1c ${kind}: bars but nothing gets through, then it does`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.open(); p.weak();
      await p.save(1, 5);
      for (let i = 0; i < 10; i++) { await p.nudge(); await sleep(150); }
      const busy = p.air.rule((r) => r.method === 'POST', 'busy');
      p.weakOver();
      for (let i = 0; i < 10; i++) { await p.nudge(); await sleep(150); }
      busy.off(); await p.settle();
      expect(await p.server(1), 'after 20 failed tries').toBe(5);
    });

    test(`1d ${kind}: score got there but the answer was lost`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.open();
      const lost = p.air.rule(p.sends(1), 'lose-reply');
      await p.save(1, 5);
      lost.off(); await p.settle();
      expect(await p.server(1)).toBe(5);
      expect(await p.shown(1)).toBe('5');
    });

    // ── 2. Same hole twice with no signal ──
    test(`2a ${kind}: same hole saved twice with no signal, last one counts`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.open(); await p.noSignal();
      await p.save(1, 5); await p.save(1, 6);
      await p.signalBack(); await p.settle();
      expect(await p.server(1)).toBe(6);
      expect(await p.shown(1)).toBe('6');
    });

    test(`2b ${kind}: saved with weak signal, fixed once signal is good`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.open(); p.weak();
      await p.save(1, 5);
      p.weakOver();
      await p.save(1, 6);
      await p.settle();
      expect(await p.server(1), 'the fix (6) must not be undone by the older 5').toBe(6);
    });

    // ── 3. Back to the old number ──
    test(`3 ${kind}: changed back to its old number with no signal`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.open();
      await p.save(1, 4); expect(await p.server(1)).toBe(4);
      await p.noSignal();
      await p.save(1, 5); await p.save(1, 4);
      await p.signalBack(); await p.settle();
      expect(await p.server(1)).toBe(4);
      expect(await p.shown(1)).toBe('4');
    });

    // ── 4. Changing a score while the phone is sending ──
    test(`4a ${kind}: fix the hole that is being sent right now`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.open(); await p.noSignal();
      await p.save(1, 5);
      const air = p.air.rule(p.sends(1, 5), 'hold');
      await p.signalBack(); await air.arrived();
      await p.save(1, 6, { wait: false }); await sleep(1500);
      air.release(); await p.settle();
      expect(await p.server(1), 'the fix (6) must not be undone by the slower 5').toBe(6);
    });

    test(`4b ${kind}: fix a waiting hole while an earlier hole is being sent`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.open(); await p.noSignal();
      await p.save(1, 5); await p.save(2, 5);
      const air = p.air.rule(p.sends(1, 5), 'hold');
      await p.signalBack(); await air.arrived();
      await p.save(2, 6, { wait: false }); await sleep(1500);
      air.release(); await p.settle();
      expect(await p.server(1), 'hole 1').toBe(5);
      expect(await p.server(2), 'hole 2: the fix (6) must win').toBe(6);
    });

    test(`4c ${kind}: signal comes and goes while fixing the same hole twice`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.open(); await p.noSignal();
      await p.save(1, 4);
      const air = p.air.rule(p.sends(1, 4), 'hold');
      await p.signalBack(); await air.arrived();
      p.weak();
      await p.save(1, 5);
      air.release('cut');
      await expect.poll(async () => (await p.waiting()).some((e) => e.status === 'syncing')).toBe(false);
      await p.save(1, 6);
      p.weakOver(); await p.settle();
      expect(await p.server(1), 'typed 4, then 5, then 6').toBe(6);
    });

    test(`4d ${kind}: one stuck hole does not hold up the others`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.open(); await p.noSignal();
      await p.save(1, 5); await p.save(2, 6);
      const air = p.air.rule(p.sends(1), 'hold');
      await p.signalBack(); await air.arrived();
      for (let i = 0; i < 45 && (await p.server(2)) !== 6; i++) { await p.nudge(); await sleep(1000); }
      const got = await p.server(2);
      air.release(); await p.settle();
      note(`after release: hole 1 ${await p.server(1)}, hole 2 ${await p.server(2)}`);
      expect(got, 'hole 2 after 45 seconds of good signal').toBe(6);
    });

    test(`4e ${kind}: number changed while the first one is on its way`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.open();
      const air = p.air.rule(p.sends(1, 4), 'hold');
      await p.tapHere(4); await air.arrived();
      await p.tap(1, 5);
      expect(await p.shown(1), 'the 5 shows at once').toBe('5');
      air.release(); await p.settle();
      expect([await p.server(1), await p.shown(1)]).toEqual([5, '5']);
    });

    test(`4f ${kind}: next hole scored while the one before is on its way`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.open();
      const air = p.air.rule(p.sends(1, 4), 'hold');
      await p.tapHere(4); await air.arrived();
      await p.tap(2, 3);
      air.release(); await p.settle();
      expect([await p.shown(1), await p.shown(2)]).toEqual(['4', '3']);
      expect([await p.server(1), await p.server(2)]).toEqual([4, 3]);
    });

    // ── 5. Two phones on one card ──
    test(`5a ${kind}: offline phone typed first, other phone corrected later`, async ({ phones }) => {
      const g = await seedCard(kind); const a = await phones(g); const b = await phones(g);
      await a.open(); await b.open(); await a.noSignal();
      await a.save(1, 5); await b.save(1, 6);
      await a.signalBack(); await a.settle();
      // Chris, Dec 26, 2026: typed last wins.
      expect(await a.server(1), 'typed last wins, even when the older one arrives later').toBe(6);
      await expect.poll(() => a.shown(1), { message: 'the offline phone shows what counts' }).toBe('6');
      expect(await b.shown(1), 'and so does the other phone').toBe('6');
    });

    test(`5b ${kind}: offline phone typed last, it wins`, async ({ phones }) => {
      const g = await seedCard(kind); const a = await phones(g); const b = await phones(g);
      await a.open(); await b.open(); await a.noSignal();
      await b.save(1, 6); await a.save(1, 5);
      await a.signalBack(); await a.settle();
      expect(await a.server(1)).toBe(5);
      expect(await a.shown(1)).toBe('5');
      await b.lookAgain();
      await expect.poll(() => b.shown(1), { message: 'the other phone catches up' }).toBe('5');
    });

    test(`5e ${kind}: both phones have a wrong clock, typed last still wins`, async ({ phones }) => {
      const g = await seedCard(kind);
      const a = await phones(g, { clock: 600_000 }); const b = await phones(g, { clock: -600_000 });
      await a.open(); await b.open(); await a.noSignal();
      await a.save(1, 5); await b.save(1, 6); // b typed last
      await b.save(2, 3); await a.save(2, 4); // a typed last
      await a.signalBack(); await a.settle();
      expect(await a.server(1), 'hole 1').toBe(6);
      expect(await a.server(2), 'hole 2').toBe(4);
    });

    test(`5f ${kind}: a resend after a lost answer does not undo the other phone's fix`, async ({ phones }) => {
      const g = await seedCard(kind); const a = await phones(g); const b = await phones(g);
      await a.open(); await b.open();
      const lost = a.air.rule(a.sends(1), 'lose-reply');
      await a.save(1, 5);
      expect(await a.server(1), 'it did get there').toBe(5);
      await b.save(1, 6);
      lost.off(); await a.settle();
      expect(await a.server(1)).toBe(6);
      await expect.poll(() => a.shown(1)).toBe('6');
    });

    test(`5g ${kind}: the organizer fixed the hole while the phone was offline`, async ({ phones }) => {
      const g = await seedCard(kind); const p = await phones(g);
      await p.open(); await p.noSignal(); await p.save(1, 5);
      await must('POST', `/owner/api/events/${g.eventId}/teams/${g.teamIds[0]}/override`, { body: { hole_number: 1, strokes: 7 } });
      await p.signalBack(); await p.settle();
      const c = await must('GET', `/api/score/${kind === 'group' ? 'match/' : ''}${g.token}/context`);
      expect(kind === 'group' ? c.teams[0].scores[1] : c.scores[1].strokes, 'the later fix stays').toBe(7);
    });

    if (kind !== 'team') {
      test(`5c ${kind}: each phone enters a different player on the same hole`, async ({ phones }) => {
        const g = await seedCard(kind); const a = await phones(g); const b = await phones(g);
        await a.open(); await b.open(); await a.noSignal();
        await a.save(1, 5, { who: 0 }); await b.save(1, 3, { who: 1 });
        expect(await b.server(1, 1)).toBe(3);
        await a.signalBack(); await a.settle();
        expect(await a.server(1, 0), "Ann's score from the offline phone").toBe(5);
        expect(await a.server(1, 1), "Bob's score from the other phone").toBe(3);
      });

      test(`5d ${kind}: offline phone fixes Ann, other phone fixes Bob`, async ({ phones }) => {
        const g = await seedCard(kind);
        const a = await phones(g); await a.open();
        await a.save(1, 4, { who: 0 }); await a.save(1, 4, { who: 1 });
        const b = await phones(g); await b.open();
        await a.noSignal();
        await b.save(1, 3, { who: 1 }); await a.save(1, 5, { who: 0 });
        await a.signalBack(); await a.settle();
        expect(await a.server(1, 0), "Ann's fix").toBe(5);
        expect(await a.server(1, 1), "Bob's fix must not go back to 4").toBe(3);
      });
    }

    // ── 6. Close and reopen ──
    test(`6a ${kind}: closed and reopened with no signal, score is on the card`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.openSeenBefore(); await p.noSignal();
      await p.save(1, 5); await p.page.close();
      await p.open();
      await sleep(1000);
      expect(await p.shown(1), 'what the scorer sees for hole 1').toBe('5');
    });

    test(`6b ${kind}: closed, reopened with no signal, then signal: it arrives`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.openSeenBefore(); await p.noSignal();
      await p.save(1, 5); await p.page.close();
      await p.open(); await p.signalBack(); await p.settle();
      expect(await p.server(1)).toBe(5);
    });

    test(`6c ${kind}: closed, reopened once signal is back: arrives and shows`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.openSeenBefore(); await p.noSignal();
      await p.save(1, 5); await p.page.close();
      await p.signalBack(); await p.open(); await p.settle(); await sleep(1500);
      expect(await p.server(1), 'server').toBe(5);
      expect(await p.shown(1), 'what the scorer sees for hole 1').toBe('5');
    });

    test(`6d ${kind}: first time on this link, then closed and reopened with no signal`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.open();
      await p.savedCopyReady(); await sleep(1000);
      await p.noSignal(); await p.save(1, 5); await p.page.close();
      await p.open({ wait: false }); await sleep(3000);
      const text = (await p.page.locator('body').innerText().catch(() => '')).trim().slice(0, 120);
      const opened = await p.page.locator(CARD).isVisible();
      note(`screen text with no signal: "${text}"${p.openError ? ` (${p.openError.split('\n')[0]})` : ''}`);
      await p.page.close(); await p.signalBack(); await p.open(); await p.settle();
      expect.soft(await p.server(1), 'the score arrives once the page opens with signal').toBe(5);
      expect(opened, 'the card opens with no signal').toBe(true);
    });

    test(`6e ${kind}: reopened with no signal, then changed back to the old number`, async ({ phones }) => {
      const g = await seedCard(kind); await already(g, 1, 4);
      const p = await phones(g);
      await p.openSeenBefore(); await p.noSignal();
      await p.save(1, 5); await p.page.close();
      await p.open(); await p.save(1, 4);
      await p.signalBack(); await p.settle();
      expect(await p.server(1), 'typed 5, reopened, typed 4').toBe(4);
    });

    test(`6f ${kind}: page closed while a waiting score is being sent`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.openSeenBefore(); await p.noSignal(); await p.save(1, 5);
      const air = p.air.rule(p.sends(1), 'hold');
      await p.signalBack(); await air.arrived();
      await p.page.close(); air.release('cut');
      await p.open(); await p.settle();
      expect(await p.server(1)).toBe(5);
    });

    test(`6g ${kind}: page closed while the button says Saving`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.openSeenBefore();
      const air = p.air.rule(p.sends(1), 'hold');
      await p.save(1, 5, { wait: false }); await air.arrived();
      await p.page.close(); air.release('cut');
      await p.open(); await p.settle();
      note(`waiting on the phone: ${(await p.waiting()).length}, card shows ${await p.shown(1)}`);
      expect(await p.server(1), 'the score the scorer tapped Save on').toBe(5);
    });

    test(`6h ${kind}: saved with signal, then closed and reopened with no signal`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.openSeenBefore();
      await p.save(1, 5); await sleep(800);
      await p.noSignal(); await p.page.close();
      await p.open(); await sleep(1000);
      expect(await p.shown(1), 'what the scorer sees for hole 1').toBe('5');
    });

    test(`6i ${kind}: a new version goes live mid-round and only half of it gets through`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.openSeenBefore(); await p.save(1, 5); await sleep(800); await p.page.close();
      p.air.rule((r) => r.path === p.g.path, 'new-version');
      p.air.rule((r) => /NEWVERSION/.test(r.path), 'cut');
      await p.open(); await sleep(500);
      expect(p.air.log.some((l) => /NEWVERSION/.test(l[2])), 'the phone did ask for the new version').toBe(true);
      expect(await p.shown(1), 'the card still opens').toBe('5');
      await p.save(2, 6); await p.settle();
      expect(await p.server(2)).toBe(6);
    });

    test(`6k ${kind}: no room left on the phone, a new version of the site still opens`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.openSeenBefore(); await p.save(1, 5); await sleep(800);
      await p.noRoomForSite();
      p.air.rule((r) => r.path === p.g.path, 'new-version');
      p.air.rule((r) => /NEWVERSION/.test(r.path), 'new-file');
      for (const visit of ['first', 'second']) {
        await p.open(); await sleep(500);
        expect(await p.page.locator('script[src*="NEWVERSION"]').count(), `${visit} visit shows the live version`).toBe(1);
        expect(await p.kept('/assets/index-NEWVERSION.js'), 'there was no room to keep it').toBe(false);
        expect(await p.shown(1)).toBe('5');
      }
    });

    test(`15 ${kind}: no room left on the phone: says to keep the page open, and the score arrives`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.open(); await p.noSignal(); await p.save(1, 5);
      await p.noRoom();
      expect(await p.save(2, 6)).toContain('Keep this page open');
      await expect(p.page.getByRole('button', { name: /1 not sent. Keep this page open/ })).toBeVisible();
      expect([await p.shown(1), await p.shown(2)]).toEqual(['5', '6']);
      await p.signalBack();
      await expect.poll(async () => [await p.server(1), await p.server(2)], { timeout: 15000 }).toEqual([5, 6]);
      await expect(p.page.getByRole('button', { name: /not sent/ })).toHaveCount(0);
    });

    test(`15b ${kind}: room again: the score is stored after all, and survives a close`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.openSeenBefore(); await p.noSignal(); await p.noRoom();
      await p.save(1, 5);
      await p.noRoom(false); await p.save(2, 6);
      await p.page.close(); await p.open(); await sleep(1000);
      expect([await p.shown(1), await p.shown(2)]).toEqual(['5', '6']);
      await p.signalBack(); await p.settle();
      expect([await p.server(1), await p.server(2)]).toEqual([5, 6]);
    });

    test(`6j ${kind}: scores left on the phone by the page from before this`, async ({ phones }) => {
      const g = await seedCard(kind); const p = await phones(g);
      await p.open();
      const c = await must('GET', `/api/score/${kind === 'group' ? 'match/' : ''}${g.token}/context`);
      const old = {
        team: { type: 'team_hole', payload: { accessToken: g.token, hole_number: 1, strokes: 5 } },
        bestball: { type: 'players_hole', payload: { accessToken: g.token, hole_number: 1, strokes: [5, null] } },
        group: { type: 'match_hole', payload: { scorerToken: g.token, hole_number: 1, scores: [{ team_id: c.teams?.[0].id, strokes: 5 }] } },
      }[kind];
      await p.page.evaluate((row) => new Promise((ok, no) => {
        const r = indexedDB.open('golf-platform-offline');
        r.onerror = () => no(r.error);
        r.onsuccess = () => {
          const tx = r.result.transaction('submissions', 'readwrite');
          tx.objectStore('submissions').add({ ...row, dedup_key: 'old', status: 'failed', attempts: 1, last_error: 'x', created_at: Date.now(), updated_at: Date.now() });
          tx.oncomplete = () => { r.result.close(); ok(); };
        };
      }), old);
      await p.page.reload(); await p.settle(); await sleep(800);
      expect(await p.server(1)).toBe(5);
      expect(await p.shown(1)).toBe('5');
    });

    // ── 7. The server says no for a while (round closed by mistake) ──
    test(`7a ${kind}: refused score, round reopened, scorer taps retry`, async ({ phones }) => {
      const g = await seedCard(kind); const p = await phones(g);
      await p.open(); await p.noSignal(); await p.save(1, 5);
      await setStatus(g.eventId, 'completed');
      await p.signalBack(); await p.settle();
      const pill = p.page.getByRole('button', { name: /didn't go in/ });
      await expect(pill).toBeVisible({ timeout: 10000 });
      await setStatus(g.eventId, 'live');
      await pill.click(); await sleep(1500);
      const says = await p.page.locator('button[title="Tap for details"]').innerText().catch(() => 'nothing');
      await p.settle();
      note(`after the tap the phone says "${says}", waiting on the phone: ${(await p.waiting()).length}`);
      expect(await p.server(1), 'after "tap to retry"').toBe(5);
    });

    test(`7b ${kind}: refused score, round reopened, scorer does nothing`, async ({ phones }) => {
      const g = await seedCard(kind); const p = await phones(g);
      await p.open(); await p.noSignal(); await p.save(1, 5);
      await setStatus(g.eventId, 'completed');
      await p.signalBack(); await p.settle();
      await setStatus(g.eventId, 'live');
      for (let i = 0; i < 5; i++) { await p.nudge(); await sleep(400); }
      await p.page.reload(); await p.settle();
      note(`waiting on the phone: ${(await p.waiting()).map((e) => e.status).join() || 'nothing'}`);
      expect(await p.server(1), 'the phone tries again by itself').toBe(5);
    });

    test(`7f ${kind}: refused score, round reopened, page just left open`, async ({ phones }) => {
      const g = await seedCard(kind); const p = await phones(g);
      await p.open(); await p.noSignal(); await p.save(1, 5);
      await setStatus(g.eventId, 'completed');
      await p.signalBack(); await p.settle();
      await expect(p.page.locator('.sc-pad'), 'the card says the round is over').toHaveCount(0, { timeout: 10000 });
      await setStatus(g.eventId, 'live');
      await expect.poll(() => p.server(1), { message: 'it goes in by itself', timeout: 25000 }).toBe(5);
      await p.save(2, 4);
      expect(await p.server(2), 'and scoring goes on').toBe(4);
    });

    test(`7c ${kind}: refused score typed again after the round reopened, old one stays away`, async ({ phones }) => {
      const g = await seedCard(kind); const p = await phones(g);
      await p.open(); await p.noSignal(); await p.save(1, 5);
      await setStatus(g.eventId, 'completed');
      await p.signalBack(); await p.settle();
      await setStatus(g.eventId, 'live');
      await p.save(1, 6); await p.settle();
      const pill = p.page.getByRole('button', { name: /didn't go in/ });
      if (await pill.isVisible()) await pill.click();
      await p.settle();
      expect(await p.server(1), 'the newer 6 stays').toBe(6);
    });

    test(`7d ${kind}: organizer made a new link while the phone was offline`, async ({ phones }) => {
      const g = await seedCard(kind); const p = await phones(g);
      await p.open(); await p.noSignal(); await p.save(1, 5);
      const made = kind === 'group'
        ? await must('POST', `/owner/api/events/${g.eventId}/regen-scorer-token`, { body: {} })
        : await must('POST', `/owner/api/events/${g.eventId}/teams/${g.teamIds[0]}/regen-token`, { body: {} });
      await p.signalBack(); await p.settle();
      await expect(p.page.getByText('still on this phone')).toBeVisible({ timeout: 10000 });
      await p.page.close();
      g.token = made.scorer_token || made.access_token;
      g.path = kind === 'group' ? `/match/${g.token}` : `/score/${g.token}`;
      await p.open(); await p.settle(); await sleep(800);
      expect(await p.server(1), 'the score goes in on the new link').toBe(5);
      expect(await p.shown(1)).toBe('5');
    });

    test(`7e ${kind}: still refused after a retry: kept, with the reason, until removed`, async ({ phones }) => {
      const g = await seedCard(kind); const p = await phones(g);
      await p.open(); await p.noSignal(); await p.save(1, 5);
      await setStatus(g.eventId, 'completed');
      await p.signalBack(); await p.settle();
      await p.page.getByRole('button', { name: /didn't go in/ }).click();
      const sheet = p.page.getByRole('dialog', { name: /didn't go in/ });
      await expect(sheet).toContainText('locked');
      await expect(sheet, 'which score it is').toContainText(kind === 'team' ? 'Hole 1: 5' : 'Hole 1, Ann: 5');
      expect(await p.waiting(), 'nothing is thrown away').toHaveLength(1);
      await sheet.getByRole('button', { name: 'Remove' }).click();
      await expect(sheet).toHaveCount(0);
      expect(await p.waiting()).toHaveLength(0);
    });

    // ── 8. Ending the round while a change is still waiting ──
    test(`8 ${kind}: ${kind === 'group' ? 'Finish round' : 'Submit final'} while a change is still waiting`, async ({ phones }) => {
      const g = await seedCard(kind, { plan: kind === 'group', games: kind === 'group' ? ['match_play'] : ['stroke_play'] });
      for (let h = 1; h <= 9; h++) await already(g, h, 4);
      const p = await phones(g);
      await p.open(); p.weak(); await p.save(1, 5); p.weakOver();
      if (kind === 'group') {
        await p.page.getByRole('button', { name: 'Finish round' }).click();
        await expect(p.page.getByText('scores are final')).toBeVisible({ timeout: 10000 });
      } else {
        await p.page.getByRole('button', { name: /Submit Final Scores/ }).click();
        await p.page.getByRole('button', { name: /Confirm & Submit/ }).click();
        await expect(p.page.locator('.submit-complete-title')).toBeVisible({ timeout: 10000 });
      }
      await p.settle();
      note(`card shows ${await p.shown(1)}, waiting on the phone: ${(await p.waiting()).map((e) => e.status).join() || 'nothing'}`);
      expect(await p.server(1), 'final score for hole 1').toBe(5);
    });

    test(`8b ${kind}: ending the round with no signal leaves it open, then it ends right`, async ({ phones }) => {
      const g = await seedCard(kind, { plan: kind === 'group', games: kind === 'group' ? ['match_play'] : ['stroke_play'] });
      for (let h = 1; h <= 9; h++) await already(g, h, 4);
      const p = await phones(g);
      await p.open(); await p.noSignal(); await p.save(1, 5);
      const end = async () => {
        if (kind === 'group') { await p.page.getByRole('button', { name: 'Finish round' }).click(); return; }
        const sure = p.page.getByRole('button', { name: /Confirm & Submit/ });
        if (!(await sure.isVisible())) await p.page.getByRole('button', { name: /Submit Final Scores/ }).click();
        await sure.click();
      };
      await end();
      await expect(p.page.locator('.toast')).toContainText('still on this phone', { timeout: 10000 });
      expect(await p.shown(1)).toBe('5');
      await p.signalBack(); await p.settle(); await end();
      await expect(kind === 'group' ? p.page.getByText('scores are final') : p.page.locator('.submit-complete-title')).toBeVisible({ timeout: 10000 });
      expect(await p.server(1)).toBe(5);
    });

    // ── 16. A page that stays blank ──
    test(`16 ${kind}: the site's script didn't load: the card opens by itself`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      const lost = p.air.rule((r) => /^\/assets\/index-.*\.js/.test(r.path), 'cut');
      await p.open({ wait: false });
      await expect.poll(() => p.air.log.filter((l) => /\/assets\/index-.*\.js/.test(l[2])).length, { timeout: 10000 }).toBeGreaterThan(0);
      lost.off();
      await expect(p.page.locator(CARD)).toBeVisible({ timeout: 10000 });
      await p.save(1, 5); expect(await p.server(1)).toBe(5);
    });

    test(`16b ${kind}: still no script after three tries: says so, and opens when asked`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      const lost = p.air.rule((r) => /^\/assets\/index-.*\.js/.test(r.path), 'cut');
      await p.open({ wait: false });
      const again = p.page.getByRole('button', { name: 'Try again' });
      await expect(again).toBeVisible({ timeout: 25000 });
      lost.off(); await again.click();
      await expect(p.page.locator(CARD)).toBeVisible({ timeout: 10000 });
    });

    // ── 9. Waiting scores stay on screen ──
    test(`9 ${kind}: saving another hole does not blank the waiting ones`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.open(); p.weak();
      await p.save(1, 5); await p.save(2, 6);
      p.weakOver(); await p.save(3, 3);
      const now = [await p.shown(1), await p.shown(2), await p.shown(3)];
      await p.settle(); await sleep(1000);
      const later = [await p.shown(1), await p.shown(2), await p.shown(3)];
      note(`right after: ${now.join(' ')}; once everything was sent: ${later.join(' ')}; server ${[await p.server(1), await p.server(2), await p.server(3)].join(' ')}`);
      expect.soft(now, 'right after saving hole 3').toEqual(['5', '6', '3']);
      expect(later, 'after everything was sent').toEqual(['5', '6', '3']);
    });

    // ── 10. Opening the link with weak signal ──
    test(`10 ${kind}: weak signal on first open does not call the link invalid`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      p.air.rule((r) => /\/context$/.test(r.path), 'cut');
      await p.open({ wait: false }); await sleep(3000);
      expect(await p.page.locator('body').innerText(), 'a good link is called invalid').not.toMatch(/not valid|Invalid Link/);
    });

    test(`10b ${kind}: opened with weak signal, the card appears by itself`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      const cut = p.air.rule((r) => /\/context$/.test(r.path), 'cut');
      await p.open({ wait: false }); await expect(p.page.getByText('No signal yet')).toBeVisible({ timeout: 10000 });
      cut.off();
      await expect(p.page.locator(CARD)).toBeVisible({ timeout: 15000 });
    });

    // ── 11. The same card open twice on one phone ──
    test(`11 ${kind}: same card open in two tabs, last save counts`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.open(); const one = p.page; await p.open(); const two = p.page;
      await p.noSignal();
      p.page = one; await p.save(1, 5);
      p.page = two; await p.save(1, 6);
      await p.signalBack(); await p.settle();
      expect(await p.server(1)).toBe(6);
    });
  });
}

test.describe('group card only', () => {
  test('12a group: score saved, signal drops before the card refreshes (first visit)', async ({ phones }) => {
    const p = await phones(await seedCard('group'));
    await p.open();
    p.air.rule((r) => r.method === 'GET' && /\/context$/.test(r.path), 'cut');
    await p.save(1, 5, { wait: false }); await sleep(3000);
    expect.soft(await p.server(1)).toBe(5);
    const text = await p.page.locator('body').innerText();
    note(`screen: "${text.trim().replace(/\s+/g, ' ').slice(0, 80)}"`);
    expect(text, 'the card stays on screen').not.toMatch(/Invalid Link/);
  });

  test('12b group: score saved, signal drops before the card refreshes (seen before)', async ({ phones }) => {
    const p = await phones(await seedCard('group'));
    await p.openSeenBefore();
    p.air.rule((r) => r.method === 'GET' && /\/context$/.test(r.path), 'cut');
    await p.save(1, 5); await sleep(1500);
    expect.soft(await p.server(1)).toBe(5);
    expect(await p.shown(1), 'what the scorer sees for the hole just saved').toBe('5');
  });

  test('13 group: two players saved apart with no signal, both arrive', async ({ phones }) => {
    const p = await phones(await seedCard('group'));
    await p.open(); await p.noSignal();
    await p.save(1, 4, { who: 0 }); await p.save(1, 5, { who: 1 }); await p.save(1, 6, { who: 1 });
    await p.signalBack(); await p.settle();
    expect([await p.server(1, 0), await p.server(1, 1)]).toEqual([4, 6]);
  });

  test('14 group: Bingo tapped with no signal is kept', async ({ phones }) => {
    const g = await seedCard('group', { games: ['bingo', 'bango', 'bongo'] });
    const p = await phones(g);
    await p.open(); await p.noSignal();
    await p.page.locator('.ms-bbb-row').first().getByRole('button', { name: 'Ann' }).click();
    const toast = await p.page.locator('.toast').innerText().catch(() => 'nothing');
    await p.signalBack(); await p.settle(); await sleep(500);
    note(`the phone said "${toast}"`);
    const c = await must('GET', `/api/score/match/${g.token}/context`);
    expect(c.bbb?.[1]?.bingo ?? null, 'bingo on hole 1').toBeTruthy();
  });

  test('14b group: Wolf and Press tapped with no signal are kept, and pressed once', async ({ phones }) => {
    const g = await seedCard('group', { games: ['wolf', 'match_play'] });
    const p = await phones(g);
    await p.openSeenBefore(); await p.noSignal();
    await p.page.getByRole('button', { name: /LONE WOLF/ }).click();
    await p.press('Match Play', 'Bob');
    await expect(p.page.getByText('Active presses')).toBeVisible();
    await p.page.close(); await p.open();
    await expect(p.page.getByText('Active presses'), 'still there after a reopen').toBeVisible();
    const lost = p.air.rule((r) => r.method === 'POST' && /\/press$/.test(r.path), 'lose-reply');
    await p.signalBack(); await sleep(1500); lost.off();
    await p.settle();
    const c = await must('GET', `/api/score/match/${g.token}/context`);
    expect(c.wolf_picks).toHaveLength(1);
    expect(c.wolf_picks[0].partner_team_id).toBe(null);
    expect(c.presses, 'a press whose answer got lost counts once').toHaveLength(1);
    expect(c.presses[0].team_id, 'and it is Bob who pressed').toBe(g.teamIds[1]);
  });
});

test.describe('side games on the team card', () => {
  test('14c team: your hole and mulligans tapped with no signal are kept', async ({ phones }) => {
    const g = await seedCard('team', { games: ['jeff_martin'] });
    const p = await phones(g);
    await p.open(); await p.save(1, 4); await p.noSignal();
    await p.pick(1);
    await p.page.locator('.jm-yh-opt', { hasText: 'Bob' }).click();
    const add = p.page.getByLabel(/Log mulligan for Ann/);
    await add.click(); await add.click();
    await p.signalBack(); await p.settle();
    const c = await must('GET', `/api/score/${g.token}/context`);
    expect(c.your_holes[1]).toBe(1);
    expect(c.mulligans[0].used_count).toBe(2);
  });
});
