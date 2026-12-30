// Test Guy's own walk through the public pages for FL-92, as a visitor.
import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { RUN, BASE, testIp, checkServer, call, siteHeader, watchErrors } from './helpers.mjs';
import { startRelay } from './weak-signal.mjs';

const OLD = fileURLToPath(new URL('./tg-old', import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const note = (s) => console.log(`    RESULT ${test.info().title}: ${s}`);
const PAGES = ['/', '/?plan=free#book', '/?plan=foursome#book', '/?plan=season#book', '/?plan=trip#book', '/golf-groups', '/skins', '/match-play', '/nassau', '/golf-trips', '/login', '/privacy', '/terms'];
test.beforeAll(checkServer);
test.setTimeout(180_000);

const PLANS = { free: 'Free', foursome: 'Foursome', crew: 'Crew', league: 'League', trip: 'Trip pass', outing: 'Outing', outing_onsite: 'Outing + On-site', season: 'Course Season' };
const LIST = { free: '$0', foursome: '$29', crew: '$79', league: '$149', trip: '$99', outing: '$299', outing_onsite: '$499', season: '$995' };
const picked = (page) => page.locator('input[name="plan"]:checked').evaluateAll((x) => x.map((e) => e.value).join());
const formInView = (page) => expect.poll(() => page.locator('.lp-plan-pick').evaluate((e) => { const r = e.getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; }), { timeout: 8000 }).toBe(true);

for (const width of [412, 1280]) test(`V1 ${width}: every button that names a plan opens it, really clicked`, async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width, height: 860 } }); const page = await ctx.newPage();
  const want = (label, href) => /trip/i.test(label) ? 'trip' : /free|Golf groups and buddies/i.test(label) ? 'free' : /On-site/.test(label) ? 'outing_onsite' : /Get Outing/.test(label) ? 'outing' : /Season/.test(label) ? 'season' : /(Foursome|Crew|League)/.exec(label)?.[1].toLowerCase();
  const seen = [];
  for (const path of ['/', '/golf-groups', '/skins', '/match-play', '/nassau', '/golf-trips']) {
    await page.goto(path); await page.locator('h1').first().waitFor();
    const sel = 'a[href*="plan="]'; const n = await page.locator(sel).count(); expect(n).toBeGreaterThan(0);
    for (let i = 0; i < n; i++) {
      await page.goto('about:blank'); await page.goto(path);
      const a = page.locator(sel).nth(i); await a.waitFor({ state: 'attached' });
      const label = (await a.innerText()).replace(/\s+/g, ' ').trim();
      if (!(await a.isVisible())) { seen.push(`${path} "${label}" hidden`); continue; }
      await a.click(); await formInView(page);
      const got = await picked(page); seen.push(`${path} "${label}" -> ${got}`);
      expect(got, `${path} "${label}"`).toBe(want(label));
    }
  }
  note(seen.join(' ; ')); await ctx.close();
});

test('V2 every link on every public page goes somewhere real', async ({ page }) => {
  const links = new Map();
  for (const p of PAGES) {
    await page.goto('about:blank'); await page.goto(p); await page.locator('h1').first().waitFor();
    for (const l of await page.locator('a[href]').evaluateAll((x) => x.map((a) => [a.href, a.innerText.replace(/\s+/g, ' ').trim()]))) links.set(l[0], [p, l[1]]);
  }
  const lines = [];
  for (const [href, [from, label]] of links) {
    if (href.startsWith('mailto:')) { expect(href).toBe('mailto:chris@fairwayslive.com'); continue; }
    const u = new URL(href); expect(u.origin, `${from} "${label}"`).toBe(new URL(BASE).origin);
    if (u.pathname.startsWith('/admin')) continue;
    await page.goto('about:blank'); await page.goto(href); await page.locator('h1').first().waitFor();
    expect(await page.locator('body').innerText(), href).not.toMatch(/page not found/i);
    if (u.hash) expect(await page.locator(u.hash).count(), `${from} "${label}" ${href}`).toBe(1);
    lines.push(`${from} "${label}" ${u.pathname}${u.search}${u.hash}`);
  }
  note(lines.join(' ; '));
});

test('V3 every paid plan: the request arrives with the plan and price the visitor saw', async ({ browser }) => {
  for (const [id, name] of Object.entries(PLANS)) {
    if (id === 'free') continue;
    const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 412, height: 860 } }); const page = await ctx.newPage();
    await siteHeader(page, 'CF-Connecting-IP', testIp());
    let sent; page.on('request', (r) => { if (r.url().endsWith('/api/public/lead')) sent = r.postDataJSON(); });
    if (id === 'foursome') { await page.goto('/nassau'); await page.locator('.buddy-cta .btn-primary').first().click(); }
    else if (id === 'trip') { await page.goto('/golf-trips'); await page.locator('.buddy-cta .btn-primary').last().click(); }
    else { await page.goto('/'); await page.locator('.lp-price a.lp-btn').filter({ hasText: new RegExp(`^Get ${name.replace('+', '\\+')}$`) }).click(); }
    const opt = page.locator('.lp-plan-opt', { has: page.locator(`input[value="${id}"]`) });
    await expect(opt.locator('input')).toBeChecked(); await expect(opt.locator('.lp-plan-opt-price')).toHaveText(LIST[id]);
    const card = page.locator('.lp-price', { has: page.getByRole('heading', { name, exact: true }) });
    if (id !== 'trip') await expect(card.locator('.lp-price-amt')).toContainText(LIST[id]);
    const email = `zz-tgv-${id.replace('_', '-')}-${RUN}@example.com`;
    const req = page.locator('form.lp-book-form input[required]');
    for (let i = 0; i < await req.count(); i++) await req.nth(i).fill((await req.nth(i).getAttribute('type')) === 'email' ? email : `zz tg ${id}`);
    await page.getByRole('button', { name: 'Get started' }).click();
    await expect(page.locator('.lp-book-done').first()).toBeVisible({ timeout: 15000 });
    const r = await call('GET', '/api/admin/leads'); const lead = (Array.isArray(r.data) ? r.data : r.data.leads).find((l) => l.email === email);
    note(`${id}: sent "${sent.package}", saved "${lead?.package}", founding ${lead?.founding}; screen: ${(await page.locator('.lp-book-done').first().innerText()).split('\n').slice(0, 2).join(' ')}`);
    expect(lead.package).toBe(['foursome', 'crew', 'league'].includes(id) ? `Group: ${name}` : name); expect(Number(lead.founding)).toBe(id === 'season' ? 1 : 0);
    await ctx.close();
  }
});

for (const [day, on] of [['2026-12-31T18:00:00Z', true], ['2027-03-02T05:50:00Z', true], ['2027-03-02T06:10:00Z', false], ['2027-06-10T18:00:00Z', false]]) test(`V4 ${day}: Course Season prices`, async ({ page }) => {
  await page.clock.setFixedTime(new Date(day));
  await page.goto('/?plan=season#book'); await page.locator('.lp-h1').waitFor();
  const card = page.locator('.lp-price', { has: page.getByRole('heading', { name: 'Course Season' }) }); const opt = page.locator('.lp-plan-opt', { has: page.locator('input[value="season"]') });
  note(`card: ${(await card.innerText()).replace(/\s+/g, ' ')} | form: ${(await opt.innerText()).replace(/\s+/g, ' ')} | details: ${(await page.locator('.lp-plan-step').nth(1).innerText()).replace(/\s+/g, ' ')}`);
  await expect(card.locator('.lp-price-amt')).toContainText(on ? '$995' : '$1,500'); await expect(opt.locator('.lp-plan-opt-price')).toHaveText(on ? '$995' : '$1,500');
  await expect(card).toContainText('$1,500'); await expect(opt).toContainText('$1,500');
  const all = await page.locator('body').innerText();
  if (!on) expect(all).not.toMatch(/\$995|founding/i);
  await page.getByText("We're a nonprofit or park district").click(); note((await page.locator('.lp-book-nonprofit').innerText()).replace(/\s+/g, ' '));
});

test('V5 what a visitor reads, whole', async ({ page }) => {
  for (const p of ['/', '/golf-groups', '/skins', '/match-play', '/nassau', '/golf-trips']) { await page.goto('about:blank'); await page.goto(p); await page.locator('h1').first().waitFor(); const t = (await page.locator('#root').innerText()).replace(/\s*\n\s*/g, ' / '); for (let i = 0; i < t.length; i += 3000) console.log(`TEXT ${p} ${t.slice(i, i + 3000)}`); }
});

test('V6 in-page: Free start keeps its three games; paid ready screen, clicked through to Rematch', async ({ page }) => {
  const errs = watchErrors(page); await siteHeader(page, 'CF-Connecting-IP', testIp());
  await page.goto('/nassau'); await page.getByRole('link', { name: 'Start a free match play round' }).click();
  const games = page.locator('label', { hasText: /^Game/ }); await games.waitFor();
  expect(await games.locator('option').allInnerTexts()).toEqual(['Match play', 'Stroke play']); await expect(games.locator('select')).toHaveValue('match_play'); await expect(page.getByLabel('Play skins too')).toBeVisible();
  await page.goto('/nassau'); await page.locator('.buddy-cta .btn-primary').last().click();
  const req = page.locator('form.lp-book-form input[required]'); await req.first().waitFor();
  for (let i = 0; i < await req.count(); i++) await req.nth(i).fill((await req.nth(i).getAttribute('type')) === 'email' ? `zz-tgr-${RUN}@example.com` : 'zz rematch');
  await page.getByRole('button', { name: 'Get started' }).click(); await expect(page.getByText('Your group can play now')).toBeVisible({ timeout: 15000 });
  await page.getByLabel('You *', { exact: true }).fill('zzA'); await page.getByLabel('Your buddy *', { exact: true }).fill('zzB'); await page.getByRole('button', { name: 'Start our round' }).click();
  await expect(page.getByText("You're on the tee.")).toBeVisible({ timeout: 15000 }); note((await page.locator('.lp-book-done').last().innerText()).replace(/\s+/g, ' '));
  page.on('dialog', (d) => d.accept()); await page.getByRole('link', { name: 'Open the scorecard' }).click(); await page.locator('.hole-selector').waitFor();
  const b = page.locator('.ms-score-grid input'); await b.nth(0).fill('4'); await b.nth(1).fill('5'); await page.locator('.ms-score-card > button.btn-primary').click(); await sleep(1500);
  await page.getByRole('button', { name: 'Finish round' }).click(); const was = page.url(); await page.getByRole('button', { name: 'Rematch', exact: true }).click({ timeout: 15000 });
  await expect.poll(() => page.url(), { timeout: 15000 }).not.toBe(was); await expect(page.locator('.hole-selector')).toBeVisible(); errs.check();
});

// Text that is cut off, runs off the screen or sits on other text.
const faults = () => {
  const out = []; const W = document.documentElement.clientWidth; const vis = (e) => { const s = getComputedStyle(e); return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0; };
  if (document.documentElement.scrollWidth > W + 1) out.push(`PAGE slides sideways by ${document.documentElement.scrollWidth - W}`);
  const boxes = [];
  const w = document.createTreeWalker(document.getElementById('root'), NodeFilter.SHOW_TEXT);
  for (let t = w.nextNode(); t; t = w.nextNode()) {
    const txt = t.textContent.trim(); if (!txt) continue; const el = t.parentElement; if (!vis(el) || el.closest('[aria-hidden="true"], option, .lp-hp, details:not([open]) > :not(summary)')) continue;
    const r = document.createRange(); r.selectNodeContents(t); let clip = W; let hidden = false; let scroller = false;
    for (let a = el; a && a !== document.body; a = a.parentElement) { const s = getComputedStyle(a); if (/auto|scroll/.test(s.overflowX)) { scroller = true; break; } if (/hidden|clip/.test(s.overflowX)) { const b = a.getBoundingClientRect(); if (b.width < 2 || b.height < 2) hidden = true; clip = Math.min(clip, b.right); } }
    if (hidden) continue;
    for (const q of r.getClientRects()) { if (q.width < 1) continue; if (!scroller && (q.right > clip + 1.5 || q.left < -1.5)) out.push(`CUT ${Math.round(q.right - clip)}px "${txt.slice(0, 50)}"`); if (!scroller) boxes.push([q, txt, el]); }
  }
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) { const [a, ta, ea] = boxes[i]; const [b, tb, eb] = boxes[j]; if (ea === eb || ea.contains(eb) || eb.contains(ea)) continue; if (getComputedStyle(ea).position === 'fixed' || ea.closest('.lp-nav') || eb.closest('.lp-nav') || ea.closest('.lp-hero-visual, .lp-games-visual')) continue; const x = Math.min(a.right, b.right) - Math.max(a.left, b.left); const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top); if (x > 3 && y > 5) out.push(`ON TOP "${ta.slice(0, 30)}" / "${tb.slice(0, 30)}" ${Math.round(y)}px`); }
  // two paragraphs in a row with no room between them
  for (const p of document.querySelectorAll('#root p')) { const nx = p.nextElementSibling; if (!nx || !vis(nx) || !/^(P|H[1-6]|UL|DIV)$/.test(nx.tagName) || !nx.textContent.trim() || !p.textContent.trim()) continue; const a = p.getBoundingClientRect(), b = nx.getBoundingClientRect(); if (a.height && b.height && b.top - a.bottom < 2 && b.left < a.right && b.top >= a.bottom - 1) out.push(`STUCK "${p.textContent.trim().slice(0, 30)}" / "${nx.textContent.trim().slice(0, 30)}"`); }
  for (const e of document.querySelectorAll('#root button, #root a.btn, #root a.lp-btn, #root select, .buddy-paid, .lp-paid-tag, .lp-price-amt')) if (vis(e) && e.scrollWidth > e.clientWidth + 1 && e.clientWidth) out.push(`TIGHT "${(e.innerText || '').slice(0, 40)}" ${e.scrollWidth - e.clientWidth}px`);
  return [...new Set(out)];
};

for (const width of [320, 360, 412, 768, 1024, 1280, 1440]) test(`L ${width}: nothing cut off or on top of other text`, async ({ browser }) => {
  const found = { new: [], old: [] };
  for (const which of ['new', 'old']) {
    const air = await startRelay(); if (which === 'old') air.site(OLD);
    const ctx = await browser.newContext({ baseURL: air.url, viewport: { width, height: 860 }, deviceScaleFactor: 1, isMobile: width < 700, hasTouch: width < 700 }); const page = await ctx.newPage();
    for (const p of PAGES) {
      await page.goto('about:blank'); await page.goto(p); await page.locator('h1').first().waitFor({ timeout: 20000 });
      await page.evaluate(() => document.fonts.ready.then(() => 1)); await sleep(500);
      for (const f of await page.evaluate(faults)) found[which].push(`${p}: ${f}`);
    }
    await ctx.close(); air.close();
  }
  const fresh = found.new.filter((x) => !found.old.includes(x));
  note(`NEW ONLY: ${fresh.join(' ; ') || 'none'}`); note(`also before: ${found.new.filter((x) => found.old.includes(x)).join(' ; ') || 'none'}`);
});

// The top bar's last button: how far past the edge, before and now, first and later visits.
test('N top bar by width', async ({ browser }) => {
  for (const width of [320, 360, 390, 412, 430, 500, 600, 768, 820, 900]) { const row = [];
    for (const which of ['old', 'new']) { const air = await startRelay(); if (which === 'old') air.site(OLD);
      const ctx = await browser.newContext({ baseURL: air.url, viewport: { width, height: 860 }, isMobile: width < 700, hasTouch: width < 700 }); const page = await ctx.newPage();
      for (const visit of ['first', 'later']) { await page.goto('about:blank'); await page.goto('/'); await page.locator('.lp-nav-cta').waitFor(); await page.evaluate(() => document.fonts.ready.then(() => 1)); await sleep(1500);
        row.push(`${which} ${visit} ${await page.evaluate(() => Math.round(document.querySelector('.lp-nav-cta').getBoundingClientRect().right - document.documentElement.clientWidth))}`); }
      await ctx.close(); air.close(); }
    note(`${width}: ${row.join(', ')}`); }
});
