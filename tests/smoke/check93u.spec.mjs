// How soon a tap and an Undo are safe on the phone, with no signal: the page
// is closed so many ms after the tap. A look, not a gate.
import { test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { RUN, HOLES, checkServer, seedOrg, must, setStatus, trackEvent, cleanup } from './helpers.mjs';
import { Phone } from './weak-signal.mjs';
const LIVE = fileURLToPath(new URL('./live-8172f94', import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let org, n = 0;
test.describe.configure({ mode: 'parallel' });
test.beforeAll(async () => { await checkServer(); org = await seedOrg(`c93u${test.info().workerIndex}`); });
test.afterAll(cleanup);
async function seed() {
  n += 1; const c = await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name: `zz u ${RUN} ${test.info().workerIndex} ${n}`, holes: HOLES.slice(0, 9), pars: HOLES.slice(0, 9).map((h) => h.par), force_new: true } });
  const ev = await must('POST', `/owner/api/orgs/${org.id}/events`, { body: { name: `zz-smoke u ${n}`, slug: `zz-smoke-u-${test.info().workerIndex}-${n}-${RUN}`, holes: 9, course_id: c.id || c.course?.id, enabled_games: ['stroke_play'], scoring_mode: 'distributed' } });
  trackEvent(ev.id); const t = await must('POST', `/owner/api/events/${ev.id}/teams`, { body: { team_name: 'Eagles', players: ['Ann'] } }); await setStatus(ev.id, 'live');
  return { kind: 'team', token: t.access_token, path: `/score/${t.access_token}`, eventId: ev.id, teamIds: [t.id], players: ['Ann'] };
}
for (const slow of [1, 6]) for (const what of ['undo', 'tap', 'old save']) test(`U ${what}, phone ${slow}x slower`, async ({ browser }) => {
  test.setTimeout(240000);
  const p = await Phone.start(browser, await seed()); if (what === 'old save') p.air.site(LIVE);
  await p.openSeenBefore(); await p.noSignal(); const out = {}; let h = 0;
  for (const ms of [0, 30, 60, 100, 200, 400]) for (let i = 0; i < 3; i++) {
    h = (h % 9) + 1; const cdp = await p.ctx.newCDPSession(p.page);
    const before = await p.shown(h);
    if (what === 'undo') await p.save(h, 5);
    else await p.pick(h);
    if (what === 'old save') await p.card.boxOf(p.page, h).fill('6');
    await sleep(700); if (what === 'tap') await p.pick(h);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: slow });
    const b = what === 'undo' ? p.page.locator('.sc-note').getByRole('button', { name: 'Undo' }) : what === 'tap' ? p.pad(0).locator('[data-score="6"]') : p.card.saveBtn(p.page);
    // Clicked from outside; the clock starts when the page has had the tap.
    await b.click(); await sleep(ms); await p.page.close(); await p.open(); await sleep(400);
    const now = await p.shown(h); const good = what === 'undo' ? (now === before) : /^6/.test(now);
    (out[ms] ||= []).push(good ? 'kept' : `LOST(${now})`);
  }
  console.log(`    RESULT U ${what} ${slow}x: ${Object.entries(out).map(([k, v]) => `${k} ms ${v.filter((x) => x === 'kept').length}/3 ${[...new Set(v.filter((x) => x !== 'kept'))].join()}`).join(' | ')}`);
  await p.end();
});
