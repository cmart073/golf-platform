// FL-93 (FAIR-93): tap a score and it's saved, with Undo. Written before the
// change, as a scorer uses the card, on all three scorecards. Results are
// what the server saved and what the screen shows.
import { test as base, expect } from '@playwright/test';
import { RUN, HOLES, checkServer, seedOrg, must, setStatus, trackEvent, cleanup } from './helpers.mjs';
import { Phone } from './weak-signal.mjs';

// true: every test must fail (the run that proved the tests, on the page from
// before the change).
const BEFORE = false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ALL = ['team', 'bestball', 'group'];
let org; let foursome; const courses = {}; let n = 0;

async function seedCard(kind, { games = ['stroke_play'], plan = false, holes = 9, start = null, players = null } = {}) {
  const o = plan ? foursome : org;
  n += 1;
  const key = `${o.id}:${holes}`;
  courses[key] ||= must('POST', `/owner/api/orgs/${o.id}/courses`, {
    body: { name: `zz-smoke tap ${RUN} ${key}`, holes: HOLES.slice(0, holes), pars: HOLES.slice(0, holes).map((h) => h.par), force_new: true },
  }).then((c) => c.id || c.course?.id);
  const body = {
    name: `zz-smoke tap ${kind} ${n}`, slug: `zz-smoke-tap-${test.info().workerIndex}-${n}-${RUN}`, holes,
    course_id: await courses[key], enabled_games: games, scoring_mode: kind === 'group' ? 'single' : 'distributed',
  };
  if (kind === 'bestball') { body.team_size = 2; body.balls_counted = 1; }
  if (start) body.shotgun_start = true;
  const ev = await must('POST', `/owner/api/orgs/${o.id}/events`, { body });
  trackEvent(ev.id);
  const teams = [];
  const names = players || ['Ann', 'Bob'];
  const list = kind === 'group' ? names.map((x) => ({ team_name: x, players: [x] })) : [{ team_name: 'Eagles', players: names, ...(start ? { starting_hole: start } : {}) }];
  for (const t of list) teams.push(await must('POST', `/owner/api/events/${ev.id}/teams`, { body: t }));
  await setStatus(ev.id, 'live');
  const token = kind === 'group' ? ev.scorer_token : teams[0].access_token;
  return { kind, token, path: kind === 'group' ? `/match/${token}` : `/score/${token}`, eventId: ev.id, teamIds: teams.map((t) => t.id) };
}
const context = (g) => must('GET', `/api/score/${g.kind === 'group' ? 'match/' : ''}${g.token}/context`);
// A whole hole on the server, every player.
async function already(g, h, v) {
  if (g.kind === 'team') return must('POST', `/api/score/${g.token}/hole`, { body: { hole_number: h, strokes: v } });
  if (g.kind === 'bestball') return must('POST', `/api/score/${g.token}/players-hole`, { body: { hole_number: h, strokes: [v, v] } });
  return must('POST', `/api/score/match/${g.token}/hole`, { body: { hole_number: h, scores: g.teamIds.map((id) => ({ team_id: id, strokes: v })) } });
}
const size = (kind) => (kind === 'team' ? 1 : 2); // taps that fill a hole
// Two taps of a thumb on the same spot of the glass, so many ms apart.
async function twice(p, thing, ms) {
  await thing.evaluate((e) => e.scrollIntoView({ block: 'center' })); // clear of the bar at the bottom
  const b = await thing.boundingBox(); const at = [b.x + b.width / 2, b.y + b.height / 2]; const from = Date.now();
  await p.page.touchscreen.tap(...at); await sleep(Math.max(0, ms - (Date.now() - from))); await p.page.touchscreen.tap(...at);
}
const FOUR = ['Ann', 'Bob', 'Cat', 'Dan'];
async function fill(p, v = 4) { for (let i = 0; i < size(p.g.kind); i++) await p.tapHere(v, i); }

const test = base.extend({
  phones: async ({ browser }, use, info) => {
    if (BEFORE) info.fail(true, 'the page from before the change');
    const made = [];
    await use(async (g, how) => {
      const p = await Phone.start(browser, g, how); made.push(p);
      if (BEFORE) p.ctx.setDefaultTimeout(4000);
      return p;
    });
    for (const p of made) await p.end();
    console.log(`    CASE ${info.title.split(':')[0]} ${info.errors.length ? 'FAIL' : 'PASS'}`);
  },
});
const note = (s) => console.log(`    RESULT ${test.info().title.split(':')[0]}: ${s}`);

test.beforeAll(async () => {
  await checkServer();
  org = await seedOrg(`tap${test.info().workerIndex}`);
  foursome = await seedOrg(`tap4${test.info().workerIndex}`, { plan: 'foursome' });
});
test.afterAll(cleanup);

for (const kind of ALL) {
  test.describe(`${kind} card`, () => {
    test(`T1 ${kind}: one tap is one saved score, and there is no Save button`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.open();
      expect(await p.page.getByRole('button', { name: /^(Save|Update)/ }).count(), 'no Save button').toBe(0);
      expect(await p.page.locator('input[type="number"]').count(), 'nothing to type in').toBe(0);
      await p.tapHere(5);
      await expect(p.pad().locator('[data-score="5"]'), 'it shows at once').toHaveAttribute('aria-pressed', 'true', { timeout: 500 });
      await expect.poll(() => p.server(1), { timeout: 5000 }).toBe(5);
      await expect.poll(() => p.says()).toMatch(/ole 1: 5, saved Undo \| Saved/);
    });

    test(`T2 ${kind}: reopened mid-round, it opens on the next hole to play`, async ({ phones }) => {
      const g = await seedCard(kind);
      for (const h of [1, 2, 3]) await already(g, h, 4);
      const p = await phones(g);
      await p.open();
      expect(await p.hole()).toBe(4);
      await p.tapHere(5); await p.settle(); // the last hole is half in, or done
      await p.page.reload();
      await expect(p.page.locator('.sc-hole')).toHaveAttribute('data-hole', kind === 'team' ? '5' : '4');
    });

    test(`T3 ${kind}: the tap that fills the hole brings up the next one that needs a score`, async ({ phones }) => {
      const g = await seedCard(kind); await already(g, 2, 4);
      const p = await phones(g);
      await p.open(); await p.pick(1);
      for (let i = 0; i < size(kind); i++) {
        expect(await p.hole(), 'not before every player is in').toBe(1);
        await p.tapHere(5, i); await sleep(i + 1 < size(kind) ? 1000 : 0);
      }
      await expect.poll(() => p.hole(), { timeout: 3000 }).toBe(3);
      await p.settle(); expect(await p.server(1)).toBe(5);
    });

    test(`T4 ${kind}: Undo goes back to blank, on the phone and on the server`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.open(); await p.save(1, 5); expect(await p.server(1)).toBe(5);
      await p.undo();
      expect(await p.hole(), 'back on the hole it was about').toBe(1);
      await expect.poll(() => p.shown(1)).toBe('—');
      await p.settle();
      expect(await p.server(1)).toBe(null);
      if (kind === 'bestball') expect((await context(p.g)).scores[1], 'no team score left either').toBeUndefined();
      await p.page.reload(); await expect(p.page.locator('.sc-hole')).toBeVisible();
      expect(await p.shown(1)).toBe('—');
      await expect(p.page.locator('.sc-note'), 'nothing to undo after that').toHaveCount(0);
    });

    test(`T5 ${kind}: Undo goes back to the number from before`, async ({ phones }) => {
      const g = await seedCard(kind); await already(g, 1, 4);
      const p = await phones(g);
      await p.open(); await p.save(1, 6);
      expect(await p.server(1)).toBe(6);
      await p.undo(); await p.settle();
      expect([await p.server(1), await p.shown(1)]).toEqual([4, '4']);
    });

    test(`T6 ${kind}: tapped and taken back with no signal`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.openSeenBefore(); await p.noSignal();
      await p.save(1, 5); await p.undo();
      await expect.poll(() => p.shown(1)).toBe('—');
      // The number goes at once, the phone has it within a tenth of a second.
      await expect(p.page.locator('.sc-note')).not.toHaveAttribute('data-state', 'going', { timeout: 15000 });
      await p.page.close(); await p.open();
      expect(await p.shown(1), 'also after a reopen').toBe('—');
      await p.signalBack(); await p.settle();
      expect([await p.server(1), await p.shown(1)]).toEqual([null, '—']);
      expect(await p.waiting()).toHaveLength(0);
    });

    test(`T7 ${kind}: 5 then 6 with no signal, Undo gives back the 5`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.open(); await p.noSignal();
      await p.save(1, 5); await p.save(1, 6); await p.undo();
      await expect.poll(() => p.shown(1)).toBe('5');
      await p.signalBack(); await p.settle();
      expect([await p.server(1), await p.shown(1)]).toEqual([5, '5']);
    });

    test(`T8 ${kind}: Undo while the tap is on its way`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.open();
      const air = p.air.rule(p.sends(1, 5), 'hold');
      await p.tapHere(5); await air.arrived();
      await p.undo(); await sleep(300);
      air.release(); await p.settle();
      expect([await p.server(1), await p.shown(1)]).toEqual([null, '—']);
    });

    test(`T9 ${kind}: the tap got there but the answer was lost, then Undo`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.open();
      const lost = p.air.rule(p.sends(1), 'lose-reply');
      await p.save(1, 5); expect(await p.server(1)).toBe(5);
      await p.undo(); await sleep(300);
      lost.off(); await p.settle();
      expect([await p.server(1), await p.shown(1)]).toEqual([null, '—']);
    });

    test(`T10 ${kind}: 8 then 5 with no signal, both gone out, Undo gives back the 8`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.open(); await p.noSignal();
      await p.save(1, 8); await p.save(1, 5);
      await p.signalBack(); await p.settle(); expect(await p.server(1)).toBe(5);
      await p.undo(); await p.settle();
      expect(await p.server(1)).toBe(8); await expect.poll(() => p.shown(1)).toBe('8');
    });

    test(`T11 ${kind}: the same number tapped twice is one score, and Undo takes it back`, async ({ phones }) => {
      const g = await seedCard(kind); await already(g, 1, 4);
      const p = await phones(g); await p.open(); await p.pick(1);
      await twice(p, p.pad().locator('[data-score="5"]'), 200); await sleep(400);
      await p.undo(); await p.settle();
      expect([await p.server(1), await p.shown(1)]).toEqual([4, '4']);
    });

    // ── Undo and the other phone ──
    test(`U1 ${kind}: the other phone had scored it, unseen: tap and Undo with no signal leave that alone`, async ({ phones }) => {
      const g = await seedCard(kind); const a = await phones(g); const b = await phones(g);
      await a.open(); await b.open(); await a.noSignal();
      await b.save(1, 6);
      await a.save(1, 5); await a.undo();
      await a.signalBack(); await a.settle();
      expect(await a.server(1), "the other phone's 6 is still there").toBe(6);
      await expect.poll(() => a.shown(1)).toBe('6');
    });

    test(`U2 ${kind}: the other phone had scored it, unseen: the tap lands on it, Undo gives it back`, async ({ phones }) => {
      const g = await seedCard(kind); const a = await phones(g); const b = await phones(g);
      await a.open(); await b.open();
      await b.save(1, 6);
      expect(await a.shown(1), 'not seen yet').toBe('—');
      await a.save(1, 5); expect(await a.server(1), 'typed last').toBe(5);
      await a.undo(); await a.settle();
      expect(await a.server(1), 'what was really there').toBe(6);
      await expect.poll(() => a.shown(1)).toBe('6');
    });

    test(`U3 ${kind}: the other phone scored after the tap: Undo can't take that away`, async ({ phones }) => {
      const g = await seedCard(kind); const a = await phones(g); const b = await phones(g);
      await a.open(); await b.open();
      const blind = a.air.rule((r) => /\/context$/.test(r.path), 'cut'); // it can't see the 7 yet
      await a.save(1, 5); await b.save(1, 7);
      await a.undo(); blind.off(); await a.settle();
      expect(await a.server(1)).toBe(7);
      await expect.poll(() => a.shown(1)).toBe('7');
    });

    test(`U4 ${kind}: once the other phone's later score is on screen, there is no Undo`, async ({ phones }) => {
      const g = await seedCard(kind); const a = await phones(g); const b = await phones(g);
      await a.open(); await b.open();
      await a.save(1, 5);
      await expect(a.page.getByRole('button', { name: 'Undo' }), 'there is one until then').toBeVisible();
      await b.save(1, 7); await a.lookAgain();
      await expect.poll(() => a.shown(1)).toBe('7');
      await expect(a.page.getByRole('button', { name: 'Undo' })).toHaveCount(0);
    });

    test(`U5 ${kind}: the other phone's 6 unseen, my tap got in but its answer was lost: Undo gives the 6 back`, async ({ phones }) => {
      const g = await seedCard(kind); const a = await phones(g); const b = await phones(g);
      await a.open(); await b.open(); await b.save(1, 6);
      const lost = a.air.rule(a.sends(1), 'lose-reply');
      await a.save(1, 5); expect(await a.server(1)).toBe(5);
      await a.undo(); await sleep(300); lost.off(); await a.settle();
      expect(await a.server(1)).toBe(6); await expect.poll(() => a.shown(1)).toBe('6');
    });

    for (const mine of ['with signal', 'without signal']) test(`U6 ${kind}: the other phone's 6 waits for signal, my slip and Undo ${mine} go first: the 6 still goes in`, async ({ phones }) => {
      const g = await seedCard(kind); const a = await phones(g); const b = await phones(g);
      await a.open(); await b.open(); await b.noSignal(); await b.save(1, 6);
      if (mine === 'without signal') await a.noSignal();
      await a.save(1, 5); await a.undo(); await a.signalBack(); await a.settle();
      expect(await a.server(1)).toBe(null);
      await b.signalBack(); await b.settle();
      expect(await b.server(1)).toBe(6); await expect.poll(() => b.shown(1)).toBe('6');
    });

    test(`U7 ${kind}: 5 with no signal, the other phone says 7, then 6 and Undo here: the 7 stays`, async ({ phones }) => {
      const g = await seedCard(kind); const a = await phones(g); const b = await phones(g);
      await a.open(); await b.open(); await a.noSignal();
      await a.save(1, 5); await b.save(1, 7); await a.save(1, 6); await a.undo();
      await a.signalBack(); await a.settle();
      expect(await a.server(1)).toBe(7); await expect.poll(() => a.shown(1)).toBe('7');
    });

    if (kind !== 'bestball') test(`U8 ${kind}: 5 with no signal, the organizer puts 7, then 6 and Undo here: the 7 stays`, async ({ phones }) => {
      const g = await seedCard(kind); const a = await phones(g); await a.open(); await a.noSignal();
      await a.save(1, 5); await must('POST', `/owner/api/events/${g.eventId}/teams/${g.teamIds[0]}/override`, { body: { hole_number: 1, strokes: 7 } });
      await a.save(1, 6); await a.undo(); await a.signalBack(); await a.settle();
      expect(await a.server(1)).toBe(7); await expect.poll(() => a.shown(1)).toBe('7');
    });

    // ── The page turning by itself ──
    test(`P1 ${kind}: a tap in the moment after the page turned doesn't land on the new hole`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.open(); await fill(p, 4);
      await p.page.waitForSelector('.sc-hole[data-hole="2"]', { state: 'visible' });
      await p.pad().locator('[data-score="5"]').dispatchEvent('click');
      await sleep(600); await p.settle();
      expect(await p.server(2), 'hole 2').toBe(null);
      await p.tapHere(3); await p.settle();
      expect(await p.server(2), 'and then it works').toBe(3);
    });

    test(`P5 ${kind}: another card opened right after the page turned (the next day of a trip) takes the first tap`, async ({ phones }) => {
      const p = await phones(await seedCard(kind)); const next = await seedCard(kind);
      await p.open(); await fill(p, 4);
      const ms = await p.page.evaluate(async (path) => {
        const frame = () => new Promise((ok) => requestAnimationFrame(ok));
        const hole = () => document.querySelector('.sc-hole')?.dataset.hole;
        while (hole() !== '2') await frame();
        const from = performance.now();
        window.history.pushState({}, '', path); window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
        while (hole() !== '1') await frame();
        document.querySelector('.sc-entry .sc-pad [data-score="5"]').click();
        return performance.now() - from;
      }, next.path);
      note(`first tap ${Math.round(ms)} ms after the page turned`);
      expect(ms, 'soon enough to prove something').toBeLessThan(380);
      await sleep(800);
      if (kind === 'bestball') expect((await context(next)).player_scores[1]).toEqual({ 0: 5 });
      else expect((await context(next))[kind === 'group' ? 'teams' : 'scores'][kind === 'group' ? 0 : 1]).toMatchObject(kind === 'group' ? { scores: { 1: 5 } } : { strokes: 5 });
    });

    test(`P2 ${kind}: a second thought on the last tap still turns the page, with the new number`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.open(); await fill(p, 4);
      await p.tapHere(5, size(kind) - 1);
      await expect.poll(() => p.hole(), { timeout: 3000 }).toBe(2);
      await p.settle();
      expect(await p.server(1, size(kind) - 1)).toBe(5);
    });

    test(`P3 ${kind}: fixing an old hole stays there, with a way on`, async ({ phones }) => {
      const g = await seedCard(kind); for (const h of [1, 2, 3]) await already(g, h, 4);
      const p = await phones(g); await p.open();
      await p.save(2, 6); await sleep(1200);
      expect(await p.hole()).toBe(2);
      await p.page.getByRole('button', { name: 'Go to hole 4' }).click();
      expect(await p.hole()).toBe(4);
    });

    test(`P4 ${kind}: Undo while the page is about to turn keeps it here`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.open(); await fill(p, 4); await p.undo(); await sleep(1200);
      expect(await p.hole()).toBe(1);
      await p.settle(); expect(await p.server(1, size(kind) - 1)).toBe(null);
    });

    if (kind !== 'team') for (const ms of [150, 300, 420]) test(`D1.${ms} ${kind}: a double tap under Other scores that player only, ${ms} ms apart`, async ({ phones }) => {
      const p = await phones(await seedCard(kind, { players: kind === 'group' ? FOUR : null })); await p.open();
      for (const [h, v] of [[1, 7], [2, 8], [3, 9], [4, 12]]) {
        await p.pick(h); await p.pad().locator('[data-score="other"]').click(); await sleep(550);
        await twice(p, p.page.locator(`.sc-sheet [data-score="${v}"]`), ms); await sleep(600);
        await p.page.keyboard.press('Escape');
      }
      await p.settle(); const c = await context(p.g);
      if (kind === 'group') expect(c.teams.map((t) => t.scores)).toEqual([{ 1: 7, 2: 8, 3: 9, 4: 12 }, {}, {}, {}]);
      else expect(c.player_scores).toEqual({ 1: { 0: 7 }, 2: { 0: 8 }, 3: { 0: 9 }, 4: { 0: 12 } });
    });

    if (kind === 'group') test('D3 group: a double click with a mouse under Other scores that player only, two single clicks both count', async ({ phones }) => {
      const p = await phones(await seedCard(kind, { players: FOUR })); await p.open(); await p.pad().locator('[data-score="other"]').click();
      const b = await p.page.locator('.sc-sheet [data-score="8"]').boundingBox(); await p.page.mouse.dblclick(b.x + b.width / 2, b.y + b.height / 2); await sleep(600);
      await p.settle(); expect((await context(p.g)).teams.map((t) => t.scores)).toEqual([{ 1: 8 }, {}, {}, {}]);
      await p.pad().locator('[data-score="other"]').click(); await p.page.locator('.sc-sheet [data-score="9"]').click(); await p.settle(); expect(await p.server(1)).toBe(9);
    });

    test(`D2 ${kind}: a double tap on a hole in the full card goes there and scores nothing`, async ({ phones }) => {
      const p = await phones(await seedCard(kind, { players: kind === 'group' ? FOUR : null })); await p.open();
      for (const h of [3, 5, 8]) {
        await twice(p, p.page.locator(`.sc-card td[data-hole="${h}"]`).first(), 200); await sleep(600);
        expect(await p.hole()).toBe(h);
        await twice(p, p.page.locator(`.sc-card th[data-hole="${h - 1}"]`).first(), 200); await sleep(600);
        expect(await p.hole()).toBe(h - 1);
      }
      await p.settle(); expect(await p.waiting()).toHaveLength(0);
      const c = await context(p.g); expect(kind === 'group' ? c.teams.map((t) => t.scores) : [c.scores]).toEqual(kind === 'group' ? [{}, {}, {}, {}] : [{}]);
      await p.tapHere(4); await p.settle(); expect(await p.server(7), 'and the next tap counts').toBe(4);
    });

    // ── The rest of the pad ──
    test(`S1 ${kind}: a big number, and clearing a score, under Other`, async ({ phones }) => {
      const p = await phones(await seedCard(kind));
      await p.open(); await p.save(1, 12); expect(await p.server(1)).toBe(12);
      await p.pick(1);
      await expect(p.pad().locator('[data-score="other"]')).toContainText('12');
      await p.save(1, null);
      expect([await p.server(1), await p.shown(1)]).toEqual([null, '—']);
      await p.undo(); await p.settle();
      expect(await p.server(1), 'and Undo brings it back').toBe(12);
    });

    test(`S2 ${kind}: everything a thumb hits is at least 48 pixels, and the page doesn't scroll sideways`, async ({ phones }) => {
      const p = await phones(await seedCard(kind)); await p.open(); await p.save(1, 5);
      const small = await p.page.evaluate(() => [...document.querySelectorAll('.sc-entry button, .sc-dock button')]
        .map((b) => [b.getAttribute('aria-label') || b.innerText, Math.round(b.getBoundingClientRect().width), Math.round(b.getBoundingClientRect().height)])
        .filter(([, w, h]) => w < 48 || h < 48));
      expect(await p.page.locator('.sc-entry .sc-pad button:visible').count(), 'numbers to tap').toBeGreaterThanOrEqual(5);
      expect(small).toEqual([]);
      const bar = await p.page.locator('.sc-top').evaluate((e) => [e.getBoundingClientRect().left, Math.round(innerWidth - e.getBoundingClientRect().right)]);
      expect(bar, 'the top bar goes edge to edge').toEqual([0, 0]);
      expect(await p.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    });

    test(`S3 ${kind}: ended a moment after the last tap: that score is in`, async ({ phones }) => {
      const g = await seedCard(kind, { plan: kind === 'group', games: kind === 'group' ? ['match_play'] : ['stroke_play'] });
      for (let h = 1; h <= 9; h++) await already(g, h, 4);
      const p = await phones(g); await p.open();
      await p.pick(9);
      await p.tapHere(6);
      if (kind === 'group') await p.page.getByRole('button', { name: 'Finish', exact: true }).click();
      else { await p.page.getByRole('button', { name: 'Check and send our card' }).click(); await p.page.getByRole('button', { name: /Confirm & Submit/ }).click(); }
      await expect(kind === 'group' ? p.page.getByText('scores are final') : p.page.locator('.submit-complete-title')).toBeVisible({ timeout: 15000 });
      expect(await p.server(9)).toBe(6);
      await expect(p.page.getByRole('button', { name: 'Undo' }), 'no Undo on a finished card').toHaveCount(0);
    });
  });
}

test.describe('one card only', () => {
  test('G1 group: four players tapped as fast as fingers go, all four are in', async ({ phones }) => {
    const g = await seedCard('group', { players: ['Ann', 'Bob', 'Cat', 'Dan'] });
    const p = await phones(g); await p.open();
    for (let h = 1; h <= 4; h++) {
      await expect(p.page.locator('.sc-hole')).toHaveAttribute('data-hole', String(h));
      await sleep(450);
      await p.page.evaluate((k) => { document.querySelectorAll('.sc-entry .sc-pad').forEach((pad, i) => pad.querySelectorAll('button')[(i + k) % 4].click()); }, h);
    }
    await p.settle(); const c = await context(g);
    // the pad runs 3, 4, 5, 6 on a par 4
    expect(c.teams.map((t) => t.scores)).toEqual([0, 1, 2, 3].map((i) => Object.fromEntries([1, 2, 3, 4].map((h) => [h, 3 + ((i + h) % 4)]))));
  });

  test('G2 group: a player who picked up: the hole stays until you go on, and it opens where you are', async ({ phones }) => {
    const g = await seedCard('group'); const p = await phones(g); await p.open();
    await p.tapHere(4, 0); await sleep(1200);
    expect(await p.hole()).toBe(1);
    await p.page.getByRole('button', { name: 'Next hole' }).click();
    await fill(p, 5); await expect.poll(() => p.hole(), { timeout: 3000 }).toBe(3);
    await p.settle(); await p.page.reload();
    await expect(p.page.locator('.sc-hole')).toHaveAttribute('data-hole', '3');
  });

  test('G3 group: a press asks who, and nothing is pressed before the confirm', async ({ phones }) => {
    const g = await seedCard('group', { games: ['match_play', 'skins'] }); const p = await phones(g); await p.open();
    await p.pick(3);
    await p.page.getByRole('button', { name: 'Press Skins' }).click();
    const sheet = p.page.getByRole('dialog', { name: "Who's pressing?" });
    await expect(sheet.getByRole('button', { name: 'Pick who pressed' })).toBeDisabled();
    await sheet.getByRole('button', { name: 'Bob' }).click();
    await expect(sheet).toContainText('A new Skins game starts on hole 3');
    await sheet.getByRole('button', { name: 'Not now' }).click(); await sleep(700);
    expect((await context(g)).presses).toHaveLength(0);
    await p.press('Skins', 'Bob');
    await expect(p.page.getByText('Bob pressed Skins from hole 3').first()).toBeVisible();
    await expect.poll(async () => (await context(g)).presses.map((x) => [x.team_id, x.game_type, x.hole_number])).toEqual([[g.teamIds[1], 'skins', 3]]);
  });

  test('G4 group: with Bingo Bango Bongo on, the hole waits for its picks', async ({ phones }) => {
    const g = await seedCard('group', { games: ['bingo', 'bango', 'bongo'] }); const p = await phones(g); await p.open();
    await fill(p, 4); await sleep(1200);
    expect(await p.hole()).toBe(1);
    await expect(p.page.getByRole('button', { name: 'Go to hole 2' })).toBeVisible();
    // In view and on top, without scrolling to it.
    expect(await p.page.getByRole('button', { name: 'Go to hole 2' }).evaluate((e) => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); })).toBe(true);
  });

  test("G5 group: the list of what didn't go in can be read", async ({ phones }) => {
    const g = await seedCard('group'); const p = await phones(g); await p.open(); await p.noSignal(); await p.save(1, 5);
    await setStatus(g.eventId, 'completed'); await p.signalBack();
    await expect(p.page.getByRole('button', { name: "1 didn't go in" })).toBeVisible({ timeout: 20000 });
    await p.page.getByRole('button', { name: "1 didn't go in" }).click();
    const sheet = p.page.getByRole('dialog', { name: "Scores that didn't go in" });
    await expect(sheet).toContainText('Hole 1, Ann: 5');
    // Text against its white panel: 4.5 to 1 is the least that reads well.
    const worst = await sheet.evaluate((box) => {
      const light = (c) => c.match(/[\d.]+/g).slice(0, 3).map((x) => x / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((n, x, i) => n + x * [0.2126, 0.7152, 0.0722][i], 0);
      const back = light(getComputedStyle(box).backgroundColor);
      return Math.min(...[...box.querySelectorAll('div')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim())).map((e) => { const t = light(getComputedStyle(e).color); return (Math.max(t, back) + 0.05) / (Math.min(t, back) + 0.05); }));
    });
    expect(worst).toBeGreaterThan(4.5);
  });

  test('M1 team: a shotgun start follows its own order, and says how far along it is', async ({ phones }) => {
    const g = await seedCard('team', { start: 7 }); const p = await phones(g); await p.open();
    expect(await p.hole()).toBe(7);
    await expect(p.page.locator('.sc-hole')).toContainText('hole 1 of 9 for you');
    for (const h of [7, 8, 9]) { await expect.poll(() => p.hole()).toBe(h); await sleep(450); await p.tapHere(4); }
    await expect.poll(() => p.hole(), { timeout: 3000 }).toBe(1);
    await p.settle(); await p.page.reload();
    await expect(p.page.locator('.sc-hole')).toHaveAttribute('data-hole', '1');
  });

  test('M2 team: the numbers offered on a par 4, by name', async ({ phones }) => {
    const p = await phones(await seedCard('team')); await p.open();
    expect((await p.pad().locator('button').allInnerTexts()).map((x) => x.replace(/\s+/g, ' '))).toEqual(['2 Eagle', '3 Birdie', '4 Par', '5 Bogey', '6 Double', '… Other']);
    note(await p.says());
  });

  test('B1 bestball: Undo of the lower score gives the team the other one back', async ({ phones }) => {
    const g = await seedCard('bestball'); const p = await phones(g); await p.open();
    await p.save(1, 5, { who: 0 }); await p.save(1, 3, { who: 1 });
    expect((await context(g)).scores[1].strokes).toBe(3);
    await p.undo(); await p.settle();
    const c = await context(g); expect([c.player_scores[1], c.scores[1].strokes, await p.shown(1)]).toEqual([{ 0: 5 }, 5, '5']);
  });
});
