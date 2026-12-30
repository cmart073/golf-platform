// Review Guy, FL-92, throwaway: today's site and the new one on one phone,
// with scores waiting, both ways round (release and undo).
import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { RUN, HOLES, checkServer, seedOrg, must, setStatus, trackEvent, cleanup } from './helpers.mjs';
import { Phone } from './weak-signal.mjs';

const dir = (n) => fileURLToPath(new URL(`./rv-${n}`, import.meta.url));
const BUILD = { old: dir('old'), f90: dir('f90'), new: null };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let org; let course; let n = 0;
test.setTimeout(150_000);
test.beforeAll(async () => {
  await checkServer();
  org = await seedOrg('rv92', { plan: 'foursome' });
  const c = await must('POST', `/api/admin/orgs/${org.id}/courses`, { body: { name: `zz-smoke rv ${RUN}`, holes: HOLES.slice(0, 9), pars: HOLES.slice(0, 9).map((h) => h.par), force_new: true } });
  course = c.id || c.course?.id;
});
test.afterAll(cleanup);

async function seed(kind) {
  n += 1;
  const ev = await must('POST', `/api/admin/orgs/${org.id}/events`, { body: {
    name: `zz-smoke rv ${n}`, slug: `zz-smoke-rv-${n}-${RUN}`, holes: 9, course_id: course,
    enabled_games: kind === 'group' ? ['match_play'] : ['stroke_play'], scoring_mode: kind === 'group' ? 'single' : 'distributed',
    ...(kind === 'bestball' ? { team_size: 2, balls_counted: 1 } : {}) } });
  trackEvent(ev.id);
  const teams = [];
  for (const t of kind === 'group' ? [{ team_name: 'Ann', players: ['Ann'] }, { team_name: 'Bob', players: ['Bob'] }] : [{ team_name: 'Eagles', players: ['Ann', 'Bob'] }]) teams.push(await must('POST', `/api/admin/events/${ev.id}/teams`, { body: t }));
  await setStatus(ev.id, 'live');
  const token = kind === 'group' ? ev.scorer_token : teams[0].access_token;
  return { kind, token, path: kind === 'group' ? `/match/${token}` : `/score/${token}`, eventId: ev.id };
}
const which = (page) => page.evaluate(() => document.querySelector('script[src*="/assets/index-"]').src.split('/').pop());
async function font(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable'); await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument');
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '.hole-btn' });
  const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
  await cdp.detach();
  return fonts.map((f) => `${f.isCustomFont ? '' : 'plain '}${f.familyName}`).join();
}
async function again(p) {
  await p.page.close();
  await p.open();
}
for (const [from, to] of [['old', 'new'], ['f90', 'new'], ['new', 'f90'], ['new', 'old']]) {
  for (const kind of ['team', 'bestball', 'group']) {
    test(`${from} to ${to}, ${kind} card, scores waiting with no signal`, async ({ browser }) => {
      const g = await seed(kind);
      const p = await Phone.start(browser, g);
      const google = [];
      p.ctx.on('request', (r) => { if (/googleapis|gstatic/.test(r.url())) google.push(r.url()); });
      try {
        p.air.site(BUILD[from]);
        await p.openSeenBefore();
        const v1 = await which(p.page);
        await p.save(1, 4);
        await expect.poll(() => p.server(1)).toBe(4);
        await p.noSignal();
        await p.save(2, 5);
        await p.save(3, 6);
        p.air.site(BUILD[to]); // the other version goes live meanwhile
        await again(p); // reopened with no signal
        expect(await which(p.page)).toBe(v1);
        expect((await p.waiting()).length, 'still waiting').toBeGreaterThan(0);
        expect(await p.shown(2)).toMatch(/5/);
        if (from === 'new') await expect.poll(() => font(p.page)).toMatch(/^DM Sans/);
        await p.signalBack();
        await again(p); // now the other version
        const v2 = await which(p.page);
        expect(v2).not.toBe(v1);
        await p.settle();
        expect([await p.server(1), await p.server(2), await p.server(3)]).toEqual([4, 5, 6]);
        expect(await p.waiting()).toEqual([]);
        if (to === 'new') await expect.poll(() => font(p.page)).toMatch(/^DM Sans/);
        // the other version's own worker takes over, then no signal again
        await p.page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()));
        await sleep(2500);
        await p.noSignal();
        await again(p);
        expect(await which(p.page)).toBe(v2);
        if (to === 'new') await expect.poll(() => font(p.page)).toMatch(/^DM Sans/);
        await p.save(4, 3);
        await p.signalBack(); await p.settle();
        expect([await p.server(1), await p.server(2), await p.server(3), await p.server(4)]).toEqual([4, 5, 6, 3]);
        console.log(`    RV ${from}>${to} ${kind}: ok, font ${await font(p.page)}, google asks after new: ${google.length}`);
        if (from === 'f90' && to === 'new') google.length = 0;
      } finally { await p.end(); }
    });
  }
}

test('no page, signed in or not, asks another site for anything', async ({ page, baseURL }) => {
  const g = await seed('group'); const t = await seed('team');
  const ev = await must('GET', `/api/admin/events/${t.eventId}`); const e = ev.event || ev;
  const away = new Map(); let now = '';
  page.on('request', (r) => { if (/^https?:/.test(r.url()) && !r.url().startsWith(baseURL)) away.set(`${now} ${new URL(r.url()).hostname}`, 1); });
  const board = `/o/${org.slug}/e/${e.slug}`;
  const list = ['/', '/?plan=season#book', '/golf-groups', '/skins', '/match-play', '/nassau', '/golf-trips', '/login', '/privacy', '/terms', '/no-such', g.path, t.path, board, `${board}/tv`, `${board}/results`, `/embed${board}`, `/o/${org.slug}/season`, '/roster/none', '/admin', `/admin/org/${org.id}`, `/admin/event/${t.eventId}`, '/admin/audit'];
  for (const round of [1, 2]) for (now of list) { await page.goto('about:blank'); await page.goto(now); await sleep(400); }
  console.log(`    RV away: ${[...away.keys()].join(' | ') || 'nothing'}`);
  expect([...away.keys()].filter((h) => /google|gstatic/.test(h))).toEqual([]);
});
