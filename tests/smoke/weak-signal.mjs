// FL-84: a phone with bad signal, for the offline scoring tests.
//
// Each phone is its own browser context and talks to the local test server
// through its own small relay on this machine. The relay is the phone's
// signal: it can pass requests, cut them off, hold one in the air, or lose
// the answer on the way back. "Signal off" also switches the browser itself
// offline (context.setOffline), so navigator.onLine and the page's
// offline/online events behave like a real phone's.
//
// Only ever relays to SMOKE_BASE, which refuses any host but this machine.
import http from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { devices, expect } from '@playwright/test';
import { SMOKE_BASE } from './base.mjs';
import { must, testIp } from './helpers.mjs';

const target = new URL(SMOKE_BASE);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function startRelay() {
  const rules = [];
  let realJs = ''; // the site's script, while a test gives it another name
  let mode = 'good'; // 'good' | 'bad' (every new request is cut off)
  // A network of its own, like a real phone: the site allows 30 round changes in
  // ten minutes from one, and all phones together get near that.
  const ip = testIp();
  const log = []; // [ms, method, path, what the phone got]
  let site = null; // a folder with another build of the site: the pages come from there

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('error', () => {});
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => handle(req, res, Buffer.concat(chunks)).catch(() => req.socket.destroy()));
  });

  async function handle(req, res, body) {
    let data = null;
    try { data = JSON.parse(body.toString('utf8')); } catch { /* not JSON */ }
    const seen = { method: req.method, path: req.url, body: data };
    const rule = rules.find((r) => r.match(seen));
    const line = [Date.now(), req.method, req.url.slice(0, 60), '...'];
    log.push(line);
    res.on('finish', () => { line[3] = `${res.statusCode} ${res.getHeader('content-type') || ''} ${Date.now() - line[0]}ms`; });
    res.on('close', () => { if (line[3] === '...') line[3] = `closed ${Date.now() - line[0]}ms`; });
    let act = rule ? rule.act : (mode === 'bad' ? 'cut' : 'pass');
    if (act === 'hold') {
      rule.hit();
      act = await rule.released; // 'pass' or 'cut'
    }
    // The page was closed while the request was in the air: it never arrived.
    if (req.socket.destroyed) return;
    if (act === 'cut') { req.socket.destroy(); return; }
    if (act === 'busy') {
      res.writeHead(503, { 'Content-Type': 'application/json', Connection: 'close' });
      res.end('{"error":"busy"}');
      return;
    }
    if (act === 'slow') { await sleep(4000); if (req.socket.destroyed) return; act = 'pass'; }
    if (act === 'limit') {
      res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '2', Connection: 'close' });
      res.end('{"error":"Too many changes at once. Please wait a minute and try again."}');
      return;
    }
    if (act === 'wifi') { // a clubhouse wifi sign-in page answers everything
      res.writeHead(200, { 'Content-Type': 'text/html', Connection: 'close' });
      res.end('<!doctype html><title>Wifi</title><h1>Welcome to the clubhouse wifi</h1>');
      return;
    }
    if (site && act === 'pass' && fromFolder(req, res, site)) return;
    const headers = { ...req.headers, host: target.host, 'cf-connecting-ip': ip };
    // The whole page, not "304, you have it": else the browser shows its own
    // copy of the version from before.
    if (act === 'new-version' || act === 'blocked-counter') for (const h of ['accept-encoding', 'if-none-match', 'if-modified-since']) delete headers[h];
    if (headers.origin) headers.origin = target.origin;
    const path = act === 'new-file' ? realJs : req.url;
    const up = http.request({ host: target.hostname, port: target.port, method: req.method, path, headers, agent: false }, (r) => {
      if (act === 'lose-reply') { r.resume(); r.on('end', () => req.socket.destroy()); return; }
      const h = { ...r.headers, connection: 'close' };
      delete h['keep-alive'];
      // The live site is https. This test server is plain http, where the
      // site's "always use https" rule breaks the /index.html redirect and so
      // the service worker's install. Drop only that rule, so the page can
      // keep its copy for no signal here as it does on the live site.
      if (h['content-security-policy']) {
        h['content-security-policy'] = String(h['content-security-policy']).replace(/;?\s*upgrade-insecure-requests/g, '');
      }
      // The page as it comes with a visit counter that an ad blocker stops:
      // its script fails at once, whatever the signal.
      if (act === 'blocked-counter') {
        const parts = [];
        r.on('data', (c) => parts.push(c));
        r.on('end', () => {
          delete h['content-length']; delete h.etag; delete h['content-encoding'];
          res.writeHead(r.statusCode, h);
          res.end(Buffer.concat(parts).toString('utf8').replace('</body>', '<script defer src="/counter-stopped.js"></script></body>'));
        });
        return;
      }
      // A new version of the site went live: the page asks for a file with
      // another name.
      if (act === 'new-version') {
        const parts = [];
        r.on('data', (c) => parts.push(c));
        r.on('end', () => {
          delete h['content-length']; delete h.etag; delete h['last-modified'];
          res.writeHead(r.statusCode, h);
          res.end(Buffer.concat(parts).toString('utf8').replace(/\/assets\/index-[^"]+\.js/g, (m) => { realJs = m; return '/assets/index-NEWVERSION.js'; }));
        });
        return;
      }
      res.writeHead(r.statusCode, h);
      r.pipe(res);
    });
    up.on('error', () => req.socket.destroy());
    up.end(body);
  }

  function fromFolder(req, res, dir) {
    if (req.method !== 'GET') return false;
    const path = req.url.split('?')[0];
    const page = path === '/' || /^\/(score|match)\//.test(path);
    if (!page && path !== '/sw.js' && !path.startsWith('/assets/')) return false;
    const file = join(dir, page ? 'index.html' : path);
    if (!existsSync(file)) return false;
    const type = page ? 'text/html' : /\.css$/.test(path) ? 'text/css' : 'text/javascript';
    // The security rule that build was served with, when the folder has it
    // ("always use https" is left out, as above).
    const csp = join(dir, 'csp.txt');
    const rule = existsSync(csp) ? { 'Content-Security-Policy': readFileSync(csp, 'utf8').trim().replace(/;?\s*upgrade-insecure-requests/g, '') } : {};
    res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-cache', Connection: 'close', ...rule });
    res.end(readFileSync(file));
    return true;
  }

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    log,
    good() { mode = 'good'; },
    bad() { mode = 'bad'; },
    site(dir) { site = dir; },
    rule(match, act) {
      const r = { match, act };
      r.arrived = new Promise((ok) => { r.hit = ok; });
      r.released = new Promise((ok) => { r.release = ok; });
      rules.push(r);
      return {
        // resolves once the held request has left the phone
        arrived: () => Promise.race([r.arrived, sleep(20000).then(() => { throw new Error('the phone never sent the request this test waits for'); })]),
        // let it through ('pass') or lose it ('cut'); later requests are not held
        release: (how = 'pass') => { rules.splice(rules.indexOf(r), 1); r.release(how); },
        off: () => { const i = rules.indexOf(r); if (i >= 0) rules.splice(i, 1); },
      };
    },
    close() { rules.length = 0; server.closeAllConnections(); server.close(); },
  };
}

// ── The three scorecards, driven only through what a scorer taps ──

const isPost = (r) => r.method === 'POST';

// A scorecard is on screen: today's (FL-93), or the one from before it, which
// release.spec.mjs still opens (live-31ceb92).
export const CARD = '.sc-hole, .hole-selector';

export const CARDS = {
  // One score per team, on the team's own link.
  team: {
    boxOf: (page, h) => page.getByLabel(`Strokes on hole ${h}`),
    saveBtn: (page) => page.locator('.save-row button'),
    sends: (h, v) => (r) => isPost(r) && /\/api\/score\/[^/]+\/hole$/.test(r.path) && r.body?.hole_number === h && (v === undefined || r.body.strokes === v),
    old: teamCell,
    server: async (g, h) => (await must('GET', `/api/score/${g.token}/context`)).scores[h]?.strokes ?? null,
  },
  // Best ball: the team's own link, a score per player, lowest counts.
  bestball: {
    boxOf: (page, h, who = 0) => page.locator('.bb-entry input').nth(who),
    saveBtn: (page) => page.locator('.save-row button'),
    sends: (h, v, who = 0) => (r) => isPost(r) && /\/players-hole$/.test(r.path) && r.body?.hole_number === h && (v === undefined || r.body.strokes?.[who] === v),
    old: teamCell,
    server: async (g, h, who = 0) => (await must('GET', `/api/score/${g.token}/context`)).player_scores[h]?.[who] ?? null,
  },
  // The shared card: one link, a score for every player in the group.
  group: {
    boxOf: (page, h, who = 0) => page.locator('.ms-score-grid input').nth(who),
    saveBtn: (page) => page.locator('.ms-score-card > button.btn-primary'),
    sends: (h, v) => (r) => isPost(r) && /\/api\/score\/match\/[^/]+\/hole$/.test(r.path) && r.body?.hole_number === h
      && (v === undefined || (r.body.scores || []).some((s) => s.strokes === v)),
    old: async (page, h, who = 0) => (await page.locator('.ms-scorecard-table tbody tr').nth(who).locator('td').nth(h).innerText()).trim(),
    server: async (g, h, who = 0) => {
      const c = await must('GET', `/api/score/match/${g.token}/context`);
      return c.teams[who].scores[h] ?? null;
    },
  },
};

async function teamCell(page, h) {
  const row = page.locator('.scores-summary tbody tr').nth(h - 1);
  if (!(await row.count())) return '—';
  return (await row.locator('td').nth(2).innerText()).trim();
}

export class Phone {
  // g: { kind, token, path } from seedCard
  // clock: how far off this phone's own clock is, in milliseconds.
  static async start(browser, g, { clock = 0 } = {}) {
    const p = new Phone();
    p.g = g;
    p.card = CARDS[g.kind];
    p.air = await startRelay();
    p.ctx = await browser.newContext({ ...devices['Pixel 7'], baseURL: p.air.url });
    if (clock) await p.ctx.addInitScript((off) => { const real = Date.now.bind(Date); Date.now = () => real() + off; }, clock);
    return p;
  }

  async open({ wait = true } = {}) {
    this.page = await this.ctx.newPage();
    this.page.on('dialog', (d) => d.accept());
    await this.page.goto(this.g.path).catch((e) => { this.openError = e.message; });
    if (wait) await expect(this.page.locator(CARD)).toBeVisible({ timeout: 20000 });
    return this.page;
  }

  // A second visit: the phone has had the page open before with signal, so
  // the site had its chance to keep a copy for opening with no signal.
  async openSeenBefore() {
    await this.open();
    await this.savedCopyReady();
    await this.page.reload();
    await expect(this.page.locator(CARD)).toBeVisible({ timeout: 20000 });
    await sleep(500);
  }

  // The site's service worker is in charge of this page (polled from here,
  // because the site's own rules block code that polls inside the page).
  async savedCopyReady() {
    let last = '';
    for (let i = 0; i < 40; i++) {
      last = await this.page.evaluate(async () => {
        const c = navigator.serviceWorker?.controller;
        if (c) return 'ready';
        const r = await navigator.serviceWorker?.getRegistration();
        return `installing=${r?.installing?.state} waiting=${r?.waiting?.state} active=${r?.active?.state}`;
      });
      if (last === 'ready') return;
      await sleep(500);
    }
    throw new Error(`the site never got ready to open with no signal: ${last}`);
  }

  async noSignal() { this.air.bad(); await this.ctx.setOffline(true); }
  async signalBack() { this.air.good(); await this.ctx.setOffline(false); }
  // Bars on the phone, but nothing gets through. The browser does not know.
  weak() { this.air.bad(); }
  weakOver() { this.air.good(); }

  // Is the page the one from before FL-93, with boxes and a Save button?
  async isOld() { return (await this.page.locator('.hole-selector').count()) > 0; }

  async pick(h) {
    if (await this.isOld()) {
      await this.page.locator('.hole-selector .hole-btn').nth(h - 1).click();
      await sleep(150); // the box fills in just after the hole changes
      return;
    }
    await this.page.locator(`.sc-card th[data-hole="${h}"] button`).click();
    await expect(this.page.locator('.sc-hole')).toHaveAttribute('data-hole', String(h));
  }
  // Which hole is on screen.
  async hole() { return Number(await this.page.locator('.sc-hole').getAttribute('data-hole')); }
  pad(who = 0) { return this.page.locator('.sc-entry .sc-pad').nth(who); }

  // Tap a score on the hole that is on screen, as a scorer does.
  async tapHere(v, who = 0) {
    const n = this.pad(who).locator(`button[data-score="${v}"]`);
    if (await n.count()) { await n.click(); return; }
    await this.pad(who).locator('button[data-score="other"]').click();
    const sheet = this.page.locator('.sc-sheet');
    if (v == null) await sheet.getByRole('button', { name: 'Clear this score' }).click();
    else await sheet.locator(`button[data-score="${v}"]`).click();
  }
  // Go to a hole and give it a score, without waiting for anything.
  async tap(h, v, who = 0) {
    if (await this.isOld()) {
      await this.pick(h);
      await this.card.boxOf(this.page, h, who).fill(v == null ? '' : String(v));
      await this.card.saveBtn(this.page).click();
      return;
    }
    await this.pick(h);
    await this.tapHere(v, who);
  }
  async undo() { await this.page.locator('.sc-note').getByRole('button', { name: 'Undo' }).click(); }
  // Press asks who, then confirms.
  async press(game, who) {
    await this.page.getByRole('button', { name: `Press ${game}` }).click();
    const sheet = this.page.getByRole('dialog', { name: "Who's pressing?" });
    await sheet.getByRole('button', { name: who }).click();
    await sheet.getByRole('button', { name: /^Press from hole/ }).click();
    await expect(sheet).toHaveCount(0);
  }
  // The line about the last tap, and the signal line at the top.
  async says() {
    const [note, bar] = await Promise.all(['.sc-note', '.sync-pill'].map((x) => this.page.locator(x).first().innerText({ timeout: 1500 }).catch(() => '')));
    return `${note} | ${bar}`.replace(/\s+/g, ' ');
  }

  // Give a hole a score. Waits for the page's answer unless told not to.
  async save(h, v, { who = 0, wait = true } = {}) {
    if (await this.isOld()) {
      const toast = this.page.locator('.toast');
      await expect(toast).toHaveCount(0, { timeout: 8000 });
      await this.tap(h, v, who);
      if (!wait) return null;
      await expect(toast).toBeVisible({ timeout: 15000 });
      const text = await toast.innerText();
      await expect(this.card.saveBtn(this.page)).not.toHaveText('Saving...', { timeout: 15000 });
      return text;
    }
    await this.tap(h, v, who);
    if (!wait) return null;
    await expect(this.page.locator('.sc-note')).toContainText(`ole ${h}: ${v ?? 'cleared'}`);
    await expect(this.page.locator('.sc-note')).not.toHaveAttribute('data-state', 'going', { timeout: 15000 });
    return this.says();
  }

  // What waits on this phone. Used to time a test, never as the result.
  async waiting() {
    return this.page.evaluate(() => new Promise((ok) => {
      const r = indexedDB.open('golf-platform-offline');
      r.onerror = () => ok([]);
      r.onsuccess = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains('submissions')) { db.close(); ok([]); return; }
        const q = db.transaction('submissions').objectStore('submissions').getAll();
        q.onsuccess = () => { db.close(); ok(q.result.map((e) => ({ id: e.id, status: e.status, payload: e.payload }))); };
        q.onerror = () => { db.close(); ok([]); };
      };
    }));
  }

  // No room left on this phone: it can't store another score.
  async noRoom(on = true) {
    await this.page.evaluate((full) => {
      const real = IDBObjectStore.prototype.realPut || IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.realPut = real;
      IDBObjectStore.prototype.put = full ? () => { throw new DOMException('no room', 'QuotaExceededError'); } : real;
    }, on);
  }

  // No room left for the site's own files either. Chromium's own switch for
  // this does nothing here, so storing fails the way a full phone's does.
  async noRoomForSite() {
    for (const w of this.ctx.serviceWorkers()) {
      await w.evaluate(() => { Cache.prototype.put = async () => { throw new DOMException('no room', 'QuotaExceededError'); }; });
    }
  }
  // Is a file kept on this phone for opening with no signal?
  async kept(path) { return this.page.evaluate(async (p) => !!(await caches.match(p)), path); }

  // The scorer looks at another app and comes back.
  async lookAgain() { await this.page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); }); }

  // The page retries by itself after a while; this brings that forward.
  async nudge() { await this.page.evaluate(() => { window.dispatchEvent(new Event('online')); }); }

  // Give the phone every chance to finish sending.
  async settle(ms = 12000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (!(await this.waiting()).some((e) => e.status !== 'failed')) break;
      await this.nudge();
      await sleep(400);
    }
    await sleep(700);
  }

  server(h, who = 0) { return this.card.server(this.g, h, who); }
  // What the scorer sees for a hole on the whole card.
  async shown(h, who = 0) {
    if (!(await this.page.locator(CARD).isVisible().catch(() => false)) && !(await this.page.locator('.sc-card, .score-header').first().isVisible().catch(() => false))) return 'no card on screen';
    if (!(await this.page.locator('.sc-card').count())) return this.card.old(this.page, h, who);
    // A team's card has one line, also in best ball.
    const line = this.g.kind === 'group' ? who : 0;
    return (await this.page.locator(`.sc-card tr[data-row="${line}"] td[data-hole="${h}"]`).innerText()).trim() || '—';
  }
  sends(h, v, who) { return this.card.sends(h, v, who); }

  async end() { this.air.close(); await this.ctx.close().catch(() => {}); }
}
