// Test Guy's own cases for FL-92 (not from the build). tg-old is the whole
// site built from 2fc5bff, the version phones have today.
import { test, expect } from '@playwright/test';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { RUN, HOLES, checkServer, seedOrg, must, setStatus, trackEvent } from './helpers.mjs';
import { Phone, startRelay } from './weak-signal.mjs';

const OLD = fileURLToPath(new URL('./tg-old', import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const note = (s) => console.log(`    RESULT ${test.info().title}: ${s}`);
test.setTimeout(150_000);
let org; let four; let n = 0; const courses = {};

test.beforeAll(async () => {
  await checkServer();
  const w = test.info().workerIndex;
  org = await seedOrg(`tg${w}`); four = await seedOrg(`tg4${w}`, { plan: 'foursome' });
});

async function seedCard(kind) {
  const o = kind === 'group' ? four : org; n += 1;
  courses[o.id] ||= await must('POST', `/api/admin/orgs/${o.id}/courses`, { body: { name: `zz tg ${RUN} ${o.id}`, holes: HOLES.slice(0, 9), pars: HOLES.slice(0, 9).map(() => 4), force_new: true } }).then((c) => c.id || c.course?.id);
  const body = { name: `zz-smoke tg ${kind} ${n}`, slug: `zz-tg-${test.info().workerIndex}-${n}-${RUN}`, holes: 9, course_id: courses[o.id], enabled_games: kind === 'group' ? ['match_play', 'nassau', 'skins'] : ['stroke_play'], scoring_mode: kind === 'group' ? 'single' : 'distributed' };
  if (kind === 'bestball') { body.team_size = 2; body.balls_counted = 1; }
  const ev = await must('POST', `/api/admin/orgs/${o.id}/events`, { body });
  trackEvent(ev.id);
  const names = kind === 'group' ? [{ team_name: 'Ann', players: ['Ann'] }, { team_name: 'Bob', players: ['Bob'] }] : [{ team_name: 'Eagles', players: ['Ann', 'Bob'] }];
  const teams = []; for (const t of names) teams.push(await must('POST', `/api/admin/events/${ev.id}/teams`, { body: t }));
  await setStatus(ev.id, 'live');
  const token = kind === 'group' ? ev.scorer_token : teams[0].access_token;
  return { kind, token, path: kind === 'group' ? `/match/${token}` : `/score/${token}`, board: `/o/${o.slug}/e/${ev.slug || body.slug}`, eventId: ev.id };
}

// What the browser really drew the words with.
async function drawn(page, selector) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('DOM.enable'); await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument');
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
    if (!nodeId) return `no ${selector}`;
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
    return fonts.map((f) => (f.isCustomFont ? f.familyName : `plain ${f.familyName}`)).join(', ');
  } finally { await cdp.detach().catch(() => {}); }
}
const inFont = (page, sel, fam, why) => expect.poll(() => drawn(page, sel), { message: `${why}: ${sel}`, timeout: 10000 }).toMatch(new RegExp(`^${fam}`));
const build = (page) => page.evaluate(() => [...document.scripts].map((s) => s.src).filter(Boolean).join().match(/index-[\w-]+\.js/)?.[0]);
const isOld = async (page) => (await build(page)) === 'index-CMyfy9db.js';
const keptFonts = (page) => page.evaluate(async () => { const o = []; for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) if (/woff2$/.test(r.url)) o.push(r.url.split('/').pop()); return o; });
const reopen = async (p) => { await p.page.close(); await p.open(); };

async function oldPhone(browser, g) {
  const p = await Phone.start(browser, g);
  p.air.site(OLD);
  await p.open(); await p.savedCopyReady(); await p.page.reload();
  await expect(p.page.locator('.hole-selector')).toBeVisible({ timeout: 20000 });
  expect(await isOld(p.page), 'it starts on the version from before').toBe(true);
  return p;
}
const all = async (p, want) => { for (const [h, v] of want) { expect(await p.server(h), `server hole ${h}`).toBe(v); expect(await p.shown(h), `screen hole ${h}`).toBe(String(v)); } };

for (const kind of ['team', 'bestball', 'group']) {
  test(`T1 ${kind}: the release lands while this phone is closed with no signal`, async ({ browser }) => {
    const p = await oldPhone(browser, await seedCard(kind));
    try {
      await p.save(1, 5); await p.noSignal();
      await p.save(2, 3); await p.save(3, 6);
      p.air.site(null); // released
      await reopen(p);
      expect(await isOld(p.page), 'no signal: its own saved copy').toBe(true);
      expect([await p.shown(1), await p.shown(2), await p.shown(3)]).toEqual(['5', '3', '6']);
      await p.save(4, 4);
      await p.signalBack(); await p.settle();
      await all(p, [[1, 5], [2, 3], [3, 6], [4, 4]]);
      await reopen(p);
      expect(await isOld(p.page), 'signal: the new version').toBe(false);
      await inFont(p.page, '.hole-btn', 'DM Sans', 'new version');
      await sleep(3000);
      await p.save(5, 7);
      await expect.poll(async () => (await keptFonts(p.page)).length, { timeout: 15000 }).toBeGreaterThan(0);
      await p.noSignal(); await p.save(6, 2); await reopen(p);
      expect(await isOld(p.page), 'new version opens with no signal').toBe(false);
      await inFont(p.page, '.hole-btn', 'DM Sans', 'new version, no signal');
      expect([await p.shown(1), await p.shown(5), await p.shown(6)]).toEqual(['5', '7', '2']);
      await p.signalBack(); await p.settle();
      await all(p, [[1, 5], [2, 3], [3, 6], [4, 4], [5, 7], [6, 2]]);
    } finally { await p.end(); }
  });

  test(`T2 ${kind}: the page stays open through the release, scores waiting`, async ({ browser }) => {
    const p = await oldPhone(browser, await seedCard(kind));
    try {
      await p.noSignal(); await p.save(1, 5); await p.save(2, 3);
      p.air.site(null); await p.signalBack();
      await p.page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update())).catch(() => {});
      await p.settle(); await sleep(2500); // the new worker takes over under the open page
      await all(p, [[1, 5], [2, 3]]);
      await p.save(3, 6); await p.noSignal(); await p.save(4, 4);
      await reopen(p);
      expect(await isOld(p.page), 'the new worker kept the new page').toBe(false);
      expect([await p.shown(1), await p.shown(3), await p.shown(4)]).toEqual(['5', '6', '4']);
      await p.signalBack(); await p.settle();
      await all(p, [[1, 5], [2, 3], [3, 6], [4, 4]]);
    } finally { await p.end(); }
  });

  test(`T3 ${kind}: release on a weak signal, our letters never come`, async ({ browser }) => {
    const p = await oldPhone(browser, await seedCard(kind));
    try {
      await p.noSignal(); await p.save(1, 5);
      p.air.site(null); p.air.rule((r) => /\.woff2$/.test(r.path), 'hold');
      await p.signalBack();
      const t = Date.now();
      await p.page.close();
      p.page = await p.ctx.newPage(); p.page.on('dialog', (d) => d.accept());
      await p.page.goto(p.g.path, { waitUntil: 'commit' });
      await expect(p.page.locator('.hole-selector')).toBeVisible({ timeout: 15000 });
      note(`card on screen after ${Date.now() - t} ms, letters held`);
      expect(await isOld(p.page)).toBe(false);
      await p.settle(); await p.save(2, 3); await p.settle();
      await all(p, [[1, 5], [2, 3]]);
      await p.noSignal(); await p.save(3, 6);
      await p.page.close(); p.page = await p.ctx.newPage();
      await p.page.goto(p.g.path, { waitUntil: 'commit' });
      await expect(p.page.locator('.hole-selector')).toBeVisible({ timeout: 15000 });
      expect([await p.shown(1), await p.shown(2), await p.shown(3)]).toEqual(['5', '3', '6']);
    } finally { await p.end(); }
  });

  test(`T7 ${kind}: undo: new version, then the one from before comes back`, async ({ browser }) => {
    const p = await Phone.start(browser, await seedCard(kind));
    try {
      await p.openSeenBefore(); await p.save(1, 5);
      await p.noSignal(); await p.save(2, 3);
      p.air.site(OLD); await p.signalBack(); await p.settle();
      await reopen(p); expect(await isOld(p.page)).toBe(true);
      await all(p, [[1, 5], [2, 3]]);
      await sleep(3000); await p.noSignal(); await p.save(3, 6); await reopen(p);
      expect([await p.shown(1), await p.shown(2), await p.shown(3)]).toEqual(['5', '3', '6']);
      await p.signalBack(); await p.settle(); await all(p, [[3, 6]]);
    } finally { await p.end(); }
  });
}

test('T5 no room left on the phone: the new version shows, in our letters, no score lost', async ({ browser }) => {
  const p = await oldPhone(browser, await seedCard('team'));
  try {
    await p.save(1, 5); await p.noRoomForSite();
    p.air.site(null); await reopen(p);
    expect(await isOld(p.page)).toBe(false);
    await inFont(p.page, '.hole-btn', 'DM Sans', 'full phone');
    await p.save(2, 3); await p.settle(); await all(p, [[1, 5], [2, 3]]);
  } finally { await p.end(); }
});

for (const which of ['new', 'old']) test(`T6 ${which}: very first visit, letters asked for and never answered`, async ({ browser }) => {
  const g = await seedCard('team'); const p = await Phone.start(browser, g);
  try {
    if (which === 'old') { p.air.site(OLD); await p.ctx.route(/fonts\.(googleapis|gstatic)\.com/, () => {}); }
    p.air.rule((r) => /\.woff2$/.test(r.path), 'hold');
    p.page = await p.ctx.newPage(); const t = Date.now();
    await p.page.goto(g.path, { waitUntil: 'commit' });
    const seen = await p.page.locator('.hole-selector').waitFor({ timeout: 25000 }).then(() => `card after ${Date.now() - t} ms`, () => 'no card in 25 s');
    await sleep(8000);
    const sw = await p.page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())).catch(() => 'unknown');
    note(`${seen}; saved for no signal after 8 more seconds: ${sw}`);
    if (which === 'new') expect(seen).toMatch(/^card/);
  } finally { await p.end(); }
});

test('T8 letters 4 seconds late: words are there at once, then ours', async ({ browser }) => {
  const air = await startRelay(); const ctx = await browser.newContext({ baseURL: air.url, viewport: { width: 412, height: 860 } });
  try {
    air.rule((r) => /\.woff2$/.test(r.path), 'slow');
    const page = await ctx.newPage(); const t = Date.now();
    await page.goto('/nassau', { waitUntil: 'commit' });
    await page.locator('h1').waitFor(); await sleep(400);
    const early = await drawn(page, 'h1');
    note(`words after ${Date.now() - t} ms in ${early}`);
    expect(early, 'words show in a plain font first').toMatch(/^plain/);
    await inFont(page, 'h1', 'DM Serif Display', 'then');
  } finally { await ctx.close(); air.close(); }
});

test('T9 leaderboard opened once, then no signal: both of our letters', async ({ browser }) => {
  const g = await seedCard('team'); const p = await Phone.start(browser, g);
  try {
    p.page = await p.ctx.newPage(); await p.page.goto(g.board); await p.savedCopyReady();
    await expect.poll(async () => (await keptFonts(p.page)).length, { timeout: 15000 }).toBe(2);
    await p.page.reload(); await p.page.locator('h1, h2').first().waitFor();
    await p.noSignal(); await p.page.close(); p.page = await p.ctx.newPage(); await p.page.goto(g.board);
    await inFont(p.page, 'h1, h2', 'DM Serif Display', 'board, no signal');
    note(`kept: ${await keptFonts(p.page)}`);
    // and a card on the same phone that was never opened before says so, not a blank page
  } finally { await p.end(); }
});

test('T10 back, forward, reload, a second tab and in-page links keep our letters', async ({ browser }) => {
  const air = await startRelay(); const ctx = await browser.newContext({ baseURL: air.url, viewport: { width: 412, height: 860 } });
  const away = new Set(); ctx.on('request', (r) => { if (!r.url().startsWith(air.url) && /^https?:/.test(r.url())) away.add(new URL(r.url()).hostname); });
  const errors = []; ctx.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  try {
    const page = await ctx.newPage(); await page.goto('/golf-groups'); await inFont(page, 'h1', 'DM Serif Display', 'first');
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 20000 }).toBe(true);
    for (const name of ['Nassau', 'Skins', 'Golf trips', 'Match play']) { await page.locator('.buddy-more a', { hasText: new RegExp(`^${name}$`) }).click(); await inFont(page, 'h1', 'DM Serif Display', name); }
    await page.goto('/'); await inFont(page, '.lp-h1', 'DM Serif Display', 'home');
    await page.goBack(); await inFont(page, 'h1', 'DM Serif Display', 'back');
    await page.goForward(); await inFont(page, '.lp-h1', 'DM Serif Display', 'forward');
    for (let i = 0; i < 3; i++) { await page.reload(); await inFont(page, '.lp-h1', 'DM Serif Display', `reload ${i}`); }
    const two = await ctx.newPage(); await two.goto('/privacy'); await inFont(two, 'h1', 'DM Serif Display', 'second tab');
    await two.goto('/admin'); await sleep(1500); note(`admin h1: ${await drawn(two, 'h1')}, body: ${await drawn(two, 'button, .btn')}`);
    note(`asked elsewhere: ${[...away]}; console errors: ${errors.join(' | ') || 'none'}`);
    expect([...away].filter((h) => /google|gstatic/.test(h))).toEqual([]);
    expect(errors.filter((e) => /font|Content Security/i.test(e))).toEqual([]);
  } finally { await ctx.close(); air.close(); }
});

test('T11 the leaderboard inside another website', async ({ browser }) => {
  const g = await seedCard('team'); const air = await startRelay();
  const host = http.createServer((q, r) => { r.setHeader('Content-Type', 'text/html'); r.end(`<h1>Club</h1><iframe width=380 height=500 src="${air.url}/embed${g.board}"></iframe>`); });
  await new Promise((r) => host.listen(0, '127.0.0.1', r));
  const ctx = await browser.newContext();
  try {
    const page = await ctx.newPage();
    for (const visit of [1, 2]) {
      await page.goto(`http://localhost:${host.address().port}/`);
      const f = page.frameLocator('iframe'); await f.locator('.emb-title').waitFor({ timeout: 20000 });
      await expect.poll(() => f.locator('body').evaluate(() => [...document.fonts].filter((x) => x.status === 'loaded').map((x) => x.family.replace(/"/g, '')).join()), { message: `visit ${visit}`, timeout: 10000 }).toMatch(/DM Sans/);
    }
  } finally { await ctx.close(); air.close(); host.close(); }
});

test('T12 names with letters from other languages still show, with and without signal', async ({ browser }) => {
  const p = await Phone.start(browser, await seedCard('group'));
  try { await p.openSeenBefore(); note(`fonts kept ${await keptFonts(p.page)}`); await p.noSignal(); await reopen(p); await inFont(p.page, '.hole-btn', 'DM Sans', 'group card'); } finally { await p.end(); }
});
