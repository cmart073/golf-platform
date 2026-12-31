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
for (const kind of ['team', 'group', 'bestball']) for (const how of ['atOnce', 'after300', 'whenSaid']) for (let k = 0; k < 6; k++) {
  test(`M-${kind}-${how}-${k}: undo, page closed ${how}`, async ({ phones }) => {
    const p = await phones(await seedCard(kind));
    await p.openSeenBefore(); await p.noSignal(); await p.save(1, 5);
    // On the page's own clock: from the tap on Undo to the number gone, and to the phone's word that it has it.
    const t = p.page.evaluate(() => new Promise((ok) => { let at = 0; let gone = null; const cell = () => document.querySelector('.sc-card tr[data-row="0"] td[data-hole="1"]').innerText.trim();
      document.addEventListener('click', () => { at = performance.now(); }, { capture: true, once: true });
      const f = () => { if (at) { const n = performance.now() - at; if (gone == null && cell() !== '5') gone = n; const s = document.querySelector('.sc-note')?.dataset.state; if (gone != null && s && s !== 'going') { ok([Math.round(gone), Math.round(n)]); return; } if (n > 8000) { ok([gone, 'never']); return; } } setTimeout(f, 2); }; f(); })).catch(() => ['closed']);
    await p.undo(); await expect.poll(() => p.shown(1)).toBe('\u2014');
    if (how === 'after300') await sleep(300);
    if (how === 'whenSaid') await expect(p.page.locator('.sc-note')).not.toHaveAttribute('data-state', 'going', { timeout: 15000 });
    await p.page.close(); const ms = await t; await p.open(); const now = await p.shown(1);
    console.log(`    RESULT M ${kind} ${how} gone/kept ms ${JSON.stringify(ms)} reopened ${now}`);
    expect(now).toBe('\u2014');
  });
}
