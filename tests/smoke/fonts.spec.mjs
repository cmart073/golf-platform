// FL-92: our own letters (DM Serif Display and DM Sans) on every page, on
// every visit. They used to disappear from the second page on: the service
// worker asked Google for them and the site's own security rule stopped it.
// What counts here is the font the browser really drew the words with.
import { test, expect, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { RUN, checkServer, seedOrg, seedEvent, setStatus, cleanup } from './helpers.mjs';
import { startRelay } from './weak-signal.mjs';

const LIVE = fileURLToPath(new URL('./live-2fc5bff', import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PAGES = ['/', '/?plan=free#book', '/golf-groups', '/skins', '/match-play', '/nassau', '/golf-trips', '/login', '/privacy', '/terms', '/no-such-page'];

let ev; let org; let team;
test.beforeAll(async () => {
  await checkServer();
  org = await seedOrg('fonts');
  const made = await seedEvent(org, 'fonts', { holes: 9, teams: [{ team_name: `zz-smoke Eagles ${RUN}`, players: ['Ann', 'Bob'] }] });
  ev = made.ev; [team] = made.teams;
  await setStatus(ev.id, 'live');
});
test.afterAll(cleanup);

// The fonts a page's words are drawn with, e.g. ['DM Serif Display'], from
// the browser itself. "plain" marks a font that isn't ours.
async function drawnWith(page, selector) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('DOM.enable'); await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument');
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
    if (!nodeId) return [`no ${selector}`];
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
    return fonts.map((f) => (f.isCustomFont ? f.familyName : `plain ${f.familyName}`));
  } finally { await cdp.detach().catch(() => {}); }
}

async function ours(page, selector, family, why) {
  await page.locator(selector).first().waitFor({ timeout: 20000 });
  await expect.poll(async () => {
    const f = await drawnWith(page, selector);
    return f.length > 0 && f.every((x) => x.startsWith(family)) ? 'ours' : f.join(', ') || 'nothing drawn';
  }, { message: `${why}: ${selector} in ${family}`, timeout: 8000 }).toBe('ours');
}

class Visitor {
  static async start(browser) {
    const v = new Visitor();
    v.air = await startRelay();
    v.ctx = await browser.newContext({ ...devices['Pixel 7'], baseURL: v.air.url });
    v.away = []; // anything asked of another site
    v.ctx.on('request', (r) => { if (/^https?:/.test(r.url()) && !r.url().startsWith(v.air.url)) v.away.push(new URL(r.url()).hostname); });
    v.page = await v.ctx.newPage();
    return v;
  }
  async inCharge() {
    await expect.poll(() => this.page.evaluate(() => !!navigator.serviceWorker?.controller), { message: 'the service worker is in charge', timeout: 20000 }).toBe(true);
  }
  // What this phone has saved, by file name.
  saved() {
    return this.page.evaluate(async () => {
      const out = [];
      for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) out.push(r.url);
      return out;
    });
  }
  async end() { await this.ctx.close(); this.air.close(); }
}

const with_ = (browser, fn) => Visitor.start(browser).then(async (v) => { try { await fn(v); } finally { await v.end(); } });

async function headAndText(page, why) {
  await ours(page, 'h1', 'DM Serif Display', why);
  await ours(page, 'p:not(:has(a))', 'DM Sans', why); // an arrow in a link is not in the font
}

test('F1 every public page keeps our letters on the first visit and on the next ones', async ({ browser }) => {
  test.setTimeout(240000);
  await with_(browser, async (v) => {
    await v.page.goto('/nassau');
    await headAndText(v.page, 'first visit');
    await v.inCharge();
    for (const p of PAGES) {
      await v.page.goto('about:blank');
      await v.page.goto(p);
      await headAndText(v.page, `later visit to ${p}`);
    }
    expect(v.away.filter((h) => /google|gstatic/.test(h)), 'nothing asked of Google').toEqual([]);
  });
});

test('F2 a phone that still has the old version gets our letters back at once', async ({ browser }) => {
  await with_(browser, async (v) => {
    v.air.site(LIVE); // yesterday's service worker, under yesterday's rule
    await v.page.goto('/login'); await v.inCharge();
    // The new pages are live, the old worker still answers for them.
    for (const p of ['/', '/nassau', '/login']) {
      await v.page.goto(p);
      expect(await v.page.evaluate(() => fetch('/sw.js').then((r) => r.text()).then((t) => t.includes('fonts.gstatic.com'))), 'still the old worker').toBe(true);
      await headAndText(v.page, `old worker, ${p}`);
    }
    // And then the new worker takes over.
    v.air.site(null);
    await v.page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()));
    await sleep(2500);
    await v.page.goto('/nassau');
    await headAndText(v.page, 'new worker');
  });
});

test('F3 scorecard, leaderboard, TV and embed keep our letters', async ({ browser }) => {
  await with_(browser, async (v) => {
    const board = `/o/${org.slug}/e/${ev.slug}`;
    await v.page.goto(board); await v.inCharge();
    for (const [p, at, family] of [
      [`/score/${team.access_token}`, '.hole-btn', 'DM Sans'],
      [board, 'h1, h2', 'DM Serif Display'],
      [`${board}/tv`, '.tv-event-name', 'DM Serif Display'],
      [`/embed${board}`, '.emb-title', 'DM Sans'],
    ]) {
      await v.page.goto(p); await ours(v.page, at, family, p);
      await v.page.reload(); await ours(v.page, at, family, `${p} again`);
    }
  });
});

test('F4 a scorecard opened once has our letters with no signal too', async ({ browser }) => {
  await with_(browser, async (v) => {
    const card = `/score/${team.access_token}`;
    await v.page.goto(card); await v.inCharge();
    await expect.poll(async () => (await v.saved()).filter((u) => /\/dm-(sans|serif-display)-[\w-]{8}\.woff2$/.test(u)).length, { message: 'both fonts saved on the phone', timeout: 15000 }).toBe(2);
    v.air.bad(); await v.ctx.setOffline(true);
    await v.page.goto(card);
    await ours(v.page, '.hole-btn', 'DM Sans', 'no signal');
  });
});

test('F5 letters that never arrive never hold up a scorecard, with or without signal', async ({ browser }) => {
  await with_(browser, async (v) => {
    const card = `/score/${team.access_token}`;
    const lost = v.air.rule((r) => /\.woff2$/.test(r.path), 'cut'); // asked for, cut off
    await v.page.goto(card);
    await expect(v.page.locator('.hole-selector'), 'the card is there').toBeVisible({ timeout: 10000 });
    await v.inCharge();
    await expect.poll(async () => (await v.saved()).some((u) => u.endsWith('/index.html')), { message: 'the card is kept for no signal' }).toBe(true);
    lost.off();
    v.air.rule((r) => /\.woff2$/.test(r.path), 'hold'); // asked for, never answered
    await v.page.goto(card, { waitUntil: 'commit' });
    await expect(v.page.locator('.hole-selector'), 'the card does not wait for them').toBeVisible({ timeout: 10000 });
    v.air.bad(); await v.ctx.setOffline(true);
    await v.page.goto(card, { waitUntil: 'commit' });
    await expect(v.page.locator('.hole-selector'), 'and opens with no signal').toBeVisible({ timeout: 10000 });
  });
});
