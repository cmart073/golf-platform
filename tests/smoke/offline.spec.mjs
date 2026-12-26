// FL-84 (FAIR-84): every score saved with no signal has to arrive, and the
// scorer has to see it. Written by Test Guy as a scorer would use the page,
// with the signal really off. Results are what the server saved and what the
// screen shows, never what the source says.
//
// "team" is a team's own card, "bestball" the same link with a box per
// player, "group" the shared card for the whole group.
import { test as base, expect } from '@playwright/test';
import { RUN, checkServer, seedOrg, HOLES, must, setStatus, trackEvent, cleanup } from './helpers.mjs';
import { Phone } from './weak-signal.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ALL = ['team', 'bestball', 'group'];
let org; let foursome; let course; let foursomeCourse; let n = 0;

const mkCourse = (o) => must('POST', `/api/admin/orgs/${o.id}/courses`, {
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
  const ev = await must('POST', `/api/admin/orgs/${o.id}/events`, { body });
  trackEvent(ev.id);
  const teams = [];
  const list = kind === 'group'
    ? [{ team_name: 'Ann', players: ['Ann'] }, { team_name: 'Bob', players: ['Bob'] }]
    : [{ team_name: 'Eagles', players: ['Ann', 'Bob'] }];
  for (const t of list) teams.push(await must('POST', `/api/admin/events/${ev.id}/teams`, { body: t }));
  await setStatus(ev.id, 'live');
  const token = kind === 'group' ? ev.scorer_token : teams[0].access_token;
  expect(token).toBeTruthy();
  return { kind, token, path: kind === 'group' ? `/match/${token}` : `/score/${token}`, eventId: ev.id };
}

// Scores already on the server before the test starts.
async function already(g, h, v) {
  if (g.kind === 'team') return must('POST', `/api/score/${g.token}/hole`, { body: { hole_number: h, strokes: v } });
  if (g.kind === 'bestball') return must('POST', `/api/score/${g.token}/players-hole`, { body: { hole_number: h, strokes: [v, null] } });
  const c = await must('GET', `/api/score/match/${g.token}/context`);
  return must('POST', `/api/score/match/${g.token}/hole`, { body: { hole_number: h, scores: c.teams.map((t) => ({ team_id: t.id, strokes: v })) } });
}

// ── Known failures ──
// Confirmed in GitHub runs 52005955292 (code live on Dec 26, 2026) and still
// open. Each entry: case, cards, and the exact complaint the test must fail
// with. The run stays green while a case fails in this known way. It turns
// red when a listed case starts passing (remove its entry as the fix lands),
// when it fails any other way, or when an unlisted case fails.
const KNOWN = [
  ['2b', ['team', 'bestball'], /must not be undone by the older 5/, 'an older waiting score is sent after the newer one'],
  ['4a', ALL, /must not be undone by the slower 5/, 'a slow older send lands after the newer one'],
  ['4b', ['team', 'bestball'], /hole 2: the fix \(6\) must win/, 'an older waiting score is sent after the newer one'],
  ['4c', ALL, /typed 4, then 5, then 6/, 'two waiting copies of one hole go out in the wrong order'],
  ['4d', ALL, /after 45 seconds of good signal/, 'one stuck send blocks every other waiting hole'],
  ['4e', ALL, /the scorer typed is still in the box/, 'a number typed during Saving is thrown away'],
  ['4f', ALL, /hole 2 is still typed in/, 'the next hole typed during Saving is wiped'],
  ['5c', ['bestball'], /Bob's score from the other phone/, 'a phone sends every player box, empty ones too'],
  ['5d', ['bestball'], /Bob's fix must not go back to 4/, 'a phone resends player boxes it did not change'],
  ['6a', ALL, /what the scorer sees for hole 1/, 'waiting scores are not shown after a reopen'],
  ['6c', ALL, /what the scorer sees for hole 1/, 'the card is read before the waiting score is sent'],
  ['6d', ALL, /the card opens with no signal/, 'a link opened once does not open again with no signal'],
  ['6e', ['group'], /typed 5, reopened, typed 4/, 'after a reopen the card calls it no change'],
  ['6g', ALL, /the scorer tapped Save on/, 'a score is only kept on the phone after a send fails'],
  ['7a', ALL, /after "tap to retry"/, 'tap to retry deletes the scores'],
  ['7b', ALL, /tries again by itself/, 'a refused score is never tried again'],
  ['8', ALL, /final score for hole 1/, 'the round locks while a score is still waiting'],
  ['9', ALL, /after everything was sent/, 'waiting holes vanish from the card after another save'],
  ['10', ALL, /good link is called invalid/, 'no signal on open is shown as an invalid link'],
  ['12a', ['group'], /the card stays on screen/, 'a failed refresh replaces the card with Invalid Link'],
  ['12b', ['group'], /the hole just saved/, 'a failed refresh shows the card from before the save'],
  ['14', ['group'], /bingo on hole 1/, 'Bingo, Wolf and Press taps are not kept with no signal'],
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
    await use(async (g) => { const p = await Phone.start(browser, g); made.push(p); return p; });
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

    test(`4e ${kind}: number changed while the button says Saving`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.open();
      const air = p.air.rule(p.sends(1, 4), 'hold');
      await p.save(1, 4, { wait: false }); await air.arrived();
      await p.card.boxOf(p.page, 1).fill('5');
      air.release(); await sleep(2500);
      const box = await p.box(1);
      note(`server ${await p.server(1)}, box shows ${box}`);
      expect(box, 'the 5 the scorer typed is still in the box').toBe('5');
    });

    test(`4f ${kind}: next hole typed while the button says Saving`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.open();
      const air = p.air.rule(p.sends(1, 4), 'hold');
      await p.save(1, 4, { wait: false }); await air.arrived();
      await p.type(2, 3);
      air.release(); await sleep(2500);
      expect(await p.box(2), 'hole 2 is still typed in').toBe('3');
    });

    // ── 5. Two phones on one card ──
    test(`5a ${kind}: offline phone typed first, other phone corrected later`, async ({ phones }) => {
      const g = await seedCard(kind); const a = await phones(g); const b = await phones(g);
      await a.open(); await b.open(); await a.noSignal();
      await a.save(1, 5); await b.save(1, 6);
      await a.signalBack(); await a.settle();
      const s = await a.server(1);
      note(`first typed 5 (offline phone), later 6 (other phone). Server ${s}; offline phone shows ${await a.shown(1)}, other phone shows ${await b.shown(1)}`);
      expect(s === 5 || s === 6).toBe(true); // who should win is Chris's call
    });

    test(`5b ${kind}: offline phone typed last, it wins`, async ({ phones }) => {
      const g = await seedCard(kind); const a = await phones(g); const b = await phones(g);
      await a.open(); await b.open(); await a.noSignal();
      await b.save(1, 6); await a.save(1, 5);
      await a.signalBack(); await a.settle();
      note(`server ${await a.server(1)}; offline phone shows ${await a.shown(1)}, other phone shows ${await b.shown(1)}`);
      expect(await a.server(1)).toBe(5);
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
      const opened = await p.page.locator('.hole-selector').isVisible();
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

    // ── 7. The server says no for a while (round closed by mistake) ──
    test(`7a ${kind}: refused score, round reopened, scorer taps retry`, async ({ phones }) => {
      const g = await seedCard(kind); const p = await phones(g);
      await p.open(); await p.noSignal(); await p.save(1, 5);
      await setStatus(g.eventId, 'completed');
      await p.signalBack(); await p.settle();
      const pill = p.page.getByRole('button', { name: /didn't sync/ });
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

    test(`7c ${kind}: refused score typed again after the round reopened, old one stays away`, async ({ phones }) => {
      const g = await seedCard(kind); const p = await phones(g);
      await p.open(); await p.noSignal(); await p.save(1, 5);
      await setStatus(g.eventId, 'completed');
      await p.signalBack(); await p.settle();
      await setStatus(g.eventId, 'live');
      await p.save(1, 6); await p.settle();
      const pill = p.page.getByRole('button', { name: /didn't sync/ });
      if (await pill.isVisible()) await pill.click();
      await p.settle();
      expect(await p.server(1), 'the newer 6 stays').toBe(6);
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
});
